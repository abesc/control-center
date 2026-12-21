import {
  type FlashSafeSettings,
  type LyricsLive,
  type LyricsSettings,
  type PixelCommand,
  type PixelEffect,
  type PixelLayout,
  type PixelLive,
  type PixelTest,
  type Song,
  type SoundFrame,
  type WledDevice,
  DEFAULT_LYRICS,
  pixelCount
} from '@shared/types'
import { renderTest } from './patterns'
import { type LyricLayout, drawLyric, layoutLyric } from './text'
import { EffectRenderer, SoundFollower, effectDevices, effectReacts, hexRgb, normalizeEffect } from './effects'

const FRAME_MS = 25 // 40 fps
/** Resend a still picture this often, well inside WLED's ~2.5 s realtime timeout. */
const KEEPALIVE_MS = 1000
const LYRIC_FADE_MS = 300

export type PixelFrames = Map<string, Uint8Array>

export type { PixelTest }

/**
 * What the Pixels and Lyrics panels need: the engine itself in the desktop
 * window, or a relay to it from the popped-out Lights window.
 */
export interface PixelControl {
  getLive(): PixelLive
  onLive(cb: (live: PixelLive) => void): () => void
  command(cmd: PixelCommand): void
  subscribe(cb: (frames: PixelFrames) => void): () => void
  /** Each frame set holds every lit device (true for the engine), not only the ones that changed. */
  readonly complete: boolean
}

interface Sink {
  send(frames: Record<string, Uint8Array>): void
  release(ids: string[]): void
  /** The show's audio analysis, while an effect follows the music. */
  sound?(cb: (frame: SoundFrame) => void): () => void
}

type PixelDevice = WledDevice & { pixels: PixelLayout }

/**
 * Draws pixel frames in the desktop window and sends them to main, which
 * streams them to WLED. Layers, top first: a test pattern (on the devices it
 * names, instead of everything else), then lyrics (on the walls chosen for
 * them), over an effect (dimmed to the lyrics backdrop behind the words).
 *
 * Frames go out only when they change, or once a second while they hold still.
 * When nothing is drawn, nothing is sent, and the devices are handed back.
 * Flash-safe mode limits how fast any pixel can change (like DmxOutput), and
 * fades to dark before handing a device back.
 */
export class PixelEngine implements PixelControl {
  readonly complete = true
  private devices: PixelDevice[] = []
  private safe: FlashSafeSettings = { enabled: false, rampMs: 1000 }
  private songs: Song[] = []
  private lyricsSettings: LyricsSettings = DEFAULT_LYRICS
  private test: PixelTest | null = null
  private testStarted = 0
  private effect: PixelEffect | null = null
  private effectStarted = 0
  private readonly effects = new EffectRenderer()
  private readonly sound = new SoundFollower()
  private soundOff: (() => void) | null = null
  private lyrics: LyricsLive | null = null
  /** When the wall last changed line, for scrolling and the fade. */
  private lyricStarted = 0
  /** The lyrics layer just before the line changed, per wall, to fade from. */
  private readonly lyricFrom = new Map<string, Uint8Array>()
  private readonly lyricNow = new Map<string, Uint8Array>()
  private readonly layouts = new Map<string, { key: string; layout: LyricLayout }>()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastTick = 0
  /** What's on each device now (after the brightness limit and flash-safe), 0-255 as floats. */
  private readonly shown = new Map<string, Float32Array>()
  private readonly sent = new Map<string, { bytes: Uint8Array; at: number }>()
  /** Devices fading out before they're handed back (flash-safe). */
  private readonly leaving = new Set<string>()
  private readonly listeners = new Set<(frames: PixelFrames) => void>()
  private readonly liveListeners = new Set<(live: PixelLive) => void>()

  constructor(private readonly sink: Sink) {}

  configure(devices: WledDevice[], safe: FlashSafeSettings, songs: Song[], lyrics: LyricsSettings): void {
    const before = this.targets()
    const next = devices.filter((d): d is PixelDevice => !!d.pixels)
    // A device whose layout changed size starts from dark.
    for (const d of next) {
      const s = this.shown.get(d.id)
      if (s && s.length !== pixelCount(d.pixels) * 3) {
        this.shown.delete(d.id)
        this.lyricFrom.delete(d.id)
        this.lyricNow.delete(d.id)
      }
    }
    const gone = this.devices.filter((d) => !next.some((x) => x.id === d.id)).map((d) => d.id)
    this.devices = next
    this.safe = safe
    this.songs = songs
    this.lyricsSettings = lyrics
    if (gone.length) this.handBack(gone)
    if (this.test?.deviceId && !next.some((d) => d.id === this.test!.deviceId)) this.test = null
    if (this.lyrics && !songs.some((s) => s.id === this.lyrics!.songId)) this.lyrics = null
    this.listen()
    this.retarget(before)
    this.emitLive()
  }

  getLive(): PixelLive {
    return { test: this.test, lyrics: this.lyrics, effect: this.effect }
  }

  onLive(cb: (live: PixelLive) => void): () => void {
    this.liveListeners.add(cb)
    return () => this.liveListeners.delete(cb)
  }

  command(cmd: PixelCommand): void {
    const before = this.targets()
    switch (cmd.type) {
      case 'test':
        this.test = cmd.test
        this.testStarted = performance.now()
        break
      case 'handBack':
        this.test = null
        this.lyrics = null
        this.setEffect(null)
        this.emitLive()
        this.handBack(this.devices.map((d) => d.id))
        this.schedule()
        return
      case 'lyricsLoad': {
        const song = this.songs.find((s) => s.id === cmd.songId)
        if (!song) return
        this.test = null // the wall shows the words, not a pattern
        this.setLyrics({ songId: song.id, index: Math.max(-1, Math.min(song.lines.length, cmd.index ?? -1)), blank: false })
        break
      }
      case 'lyricsStep': {
        const song = this.lyrics && this.songs.find((s) => s.id === this.lyrics!.songId)
        if (!song || !this.lyrics) return
        // Stepping also ends a blank: the next line is what the operator wants to see.
        this.setLyrics({ ...this.lyrics, index: Math.max(-1, Math.min(song.lines.length, this.lyrics.index + cmd.delta)), blank: false })
        break
      }
      case 'lyricsBlank':
        if (!this.lyrics) return
        this.setLyrics({ ...this.lyrics, blank: cmd.blank ?? !this.lyrics.blank })
        break
      case 'lyricsStop':
        this.lyrics = null
        break
      case 'effect':
        this.test = null
        this.setEffect(cmd.effect ? normalizeEffect(cmd.effect) : null)
        break
      case 'effectColors':
        if (this.effect) this.effect = normalizeEffect({ ...this.effect, colors: cmd.colors })
        else if (cmd.fallback) this.setEffect(normalizeEffect({ ...cmd.fallback, colors: cmd.colors }))
        else return
        this.test = null
        break
    }
    this.retarget(before)
    this.emitLive()
  }

  /** Every frame drawn (40 fps while anything is active), for the preview. */
  subscribe(cb: (frames: PixelFrames) => void): () => void {
    this.listeners.add(cb)
    cb(this.frames())
    return () => this.listeners.delete(cb)
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.soundOff?.()
    this.soundOff = null
  }

  private setEffect(effect: PixelEffect | null): void {
    // Same style again (a recolor, a speed change) keeps its motion going.
    if (!effect || effect.style !== this.effect?.style) {
      this.effectStarted = performance.now()
      this.effects.reset()
    }
    this.effect = effect
    this.listen()
  }

  /** Take the show's audio analysis only while an effect follows it. */
  private listen(): void {
    const want = !!this.effect && effectReacts(this.effect)
    if (want && !this.soundOff && this.sink.sound) this.soundOff = this.sink.sound((f) => this.sound.frame(f, this.safe.enabled))
    else if (!want && this.soundOff) {
      this.soundOff()
      this.soundOff = null
    }
  }

  private effectTargets(): PixelDevice[] {
    return this.effect ? effectDevices(this.effect, this.devices) : []
  }

  /** The walls lyrics go to: the chosen ones, or every matrix. */
  lyricWalls(): PixelDevice[] {
    const walls = this.devices.filter((d) => d.pixels.kind === 'matrix')
    const chosen = walls.filter((d) => this.lyricsSettings.deviceIds.includes(d.id))
    return chosen.length ? chosen : walls
  }

  private setLyrics(next: LyricsLive): void {
    // Fade from what's on the wall now.
    for (const [id, now] of this.lyricNow) this.lyricFrom.set(id, now)
    this.lyrics = next
    this.lyricStarted = performance.now()
  }

  private testTargets(): string[] {
    if (!this.test) return []
    return this.devices.filter((d) => this.test!.deviceId === null || d.id === this.test!.deviceId).map((d) => d.id)
  }

  private targets(): string[] {
    const ids = new Set(this.testTargets())
    if (this.lyrics) for (const d of this.lyricWalls()) ids.add(d.id)
    for (const d of this.effectTargets()) ids.add(d.id)
    return [...ids]
  }

  /** Devices that stopped being drawn fade out (flash-safe) or are handed back. */
  private retarget(before: string[]): void {
    const after = this.targets()
    for (const id of before) if (!after.includes(id)) this.leave(id)
    for (const id of after) this.leaving.delete(id)
    if (!this.lyrics) {
      this.lyricFrom.clear()
      this.lyricNow.clear()
    }
    this.schedule()
  }

  private leave(id: string): void {
    if (this.safe.enabled && this.shown.has(id)) this.leaving.add(id)
    else this.handBack([id])
  }

  private handBack(ids: string[]): void {
    for (const id of ids) {
      this.shown.delete(id)
      this.sent.delete(id)
      this.leaving.delete(id)
      this.lyricFrom.delete(id)
      this.lyricNow.delete(id)
    }
    this.sink.release(ids)
    this.emit()
  }

  private schedule(): void {
    const active = this.targets().length > 0 || this.leaving.size > 0
    if (active && !this.timer) {
      this.lastTick = performance.now()
      this.timer = setInterval(() => this.tick(), FRAME_MS)
      this.tick()
    } else if (!active && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** The current lyric on one wall, with the fade from the previous line. */
  private lyricFrame(d: PixelDevice, now: number): Uint8Array {
    const n = pixelCount(d.pixels) * 3
    const out = new Uint8Array(n)
    const live = this.lyrics!
    const song = this.songs.find((s) => s.id === live.songId)
    const text = !song || live.blank ? '' : (song.lines[live.index] ?? '')
    const opts = this.lyricsSettings
    if (text.trim()) {
      const key = JSON.stringify([text, song!.direction, opts, d.pixels.width, d.pixels.height])
      let cached = this.layouts.get(d.id)
      if (cached?.key !== key) {
        cached = { key, layout: layoutLyric(text, opts, song!.direction, d.pixels) }
        this.layouts.set(d.id, cached)
      }
      drawLyric(out, d.pixels, cached.layout, this.lyricColor(), opts.align, opts.scrollSpeed, now - this.lyricStarted)
    }
    this.lyricNow.set(d.id, out)
    const from = this.lyricFrom.get(d.id)
    const k = (now - this.lyricStarted) / LYRIC_FADE_MS
    if (!from || from.length !== n || opts.transition === 'cut' || k >= 1) {
      if (from && k >= 1) this.lyricFrom.delete(d.id)
      return out
    }
    const mixed = new Uint8Array(n)
    for (let i = 0; i < n; i++) mixed[i] = Math.round(from[i] * (1 - k) + out[i] * k)
    return mixed
  }

  /** The words' color: as set, or the running effect's first color (e.g. the team color). */
  private lyricColor(): [number, number, number] {
    const opts = this.lyricsSettings
    const c = opts.colorFrom === 'effect' && this.effect && this.effect.style !== 'rainbow' ? this.effect.colors[0] : opts.color
    return hexRgb(c)
  }

  /** The words over the effect, which dims to the backdrop level behind them. */
  private overEffect(text: Uint8Array, effect: Uint8Array): Uint8Array {
    const back = Math.min(100, Math.max(0, this.lyricsSettings.backdrop ?? 20)) / 100
    const [r, g, b] = this.lyricColor()
    const full = Math.max(1, r, g, b)
    const out = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i += 3) {
      const a = Math.min(1, Math.max(text[i], text[i + 1], text[i + 2]) / full)
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(effect[i + c] * back * (1 - a) + text[i + c])
    }
    return out
  }

  private tick(): void {
    const now = performance.now()
    const dt = Math.min(250, now - this.lastTick || FRAME_MS)
    this.lastTick = now
    // Flash-safe: a full swing takes at least rampMs, for every channel of every pixel.
    const step = this.safe.enabled ? (255 * dt) / Math.max(200, this.safe.rampMs) : 256
    const out: Record<string, Uint8Array> = {}
    const done: string[] = []
    const testing = this.testTargets()
    const walls = this.lyrics ? this.lyricWalls().map((d) => d.id) : []
    if (this.soundOff) this.sound.quiet(dt)
    const effect = this.effect ? this.effects.render(this.effect, this.effectTargets(), now - this.effectStarted, dt, this.sound) : null
    for (const d of this.devices) {
      const lit = effect?.get(d.id)
      const drawing = testing.includes(d.id) || walls.includes(d.id) || !!lit
      if (!drawing && !this.leaving.has(d.id)) continue
      const n = pixelCount(d.pixels) * 3
      const target = testing.includes(d.id)
        ? renderTest(this.test!.pattern, d.pixels, now - this.testStarted)
        : walls.includes(d.id)
          ? lit
            ? this.overEffect(this.lyricFrame(d, now), lit)
            : this.lyricFrame(d, now)
          : (lit ?? new Uint8Array(n))
      const cap = Math.min(100, Math.max(10, d.pixels.maxBrightness || 100)) / 100
      let shown = this.shown.get(d.id)
      if (!shown) {
        shown = new Float32Array(n)
        this.shown.set(d.id, shown)
      }
      let on = false
      for (let i = 0; i < n; i++) {
        const want = target[i] * cap
        const diff = want - shown[i]
        shown[i] = Math.abs(diff) <= step ? want : shown[i] + Math.sign(diff) * step
        if (shown[i] >= 0.5) on = true
      }
      const bytes = Uint8Array.from(shown, (v) => Math.round(v))
      const last = this.sent.get(d.id)
      if (!last || now - last.at >= KEEPALIVE_MS || !sameBytes(last.bytes, bytes)) {
        out[d.id] = bytes
        this.sent.set(d.id, { bytes, at: now })
      }
      if (!drawing && !on) done.push(d.id)
    }
    if (Object.keys(out).length) this.sink.send(out)
    if (done.length) this.handBack(done)
    this.emit()
    this.schedule()
  }

  private frames(): PixelFrames {
    const map: PixelFrames = new Map()
    for (const [id, shown] of this.shown) map.set(id, Uint8Array.from(shown, (v) => Math.round(v)))
    return map
  }

  private emit(): void {
    if (!this.listeners.size) return
    const frames = this.frames()
    this.listeners.forEach((f) => f(frames))
  }

  private emitLive(): void {
    const live = this.getLive()
    this.liveListeners.forEach((f) => f(live))
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
