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
  type WallSettings,
  type WallShow,
  type WledDevice,
  DEFAULT_LYRICS,
  DEFAULT_WALL,
  formatCountdown,
  pixelCount
} from '@shared/types'
import { renderTest } from './patterns'
import { type LyricLayout, drawLyric, drawScoreboard, layoutLyric, scrollCycleMs } from './text'
import { EffectRenderer, SoundFollower, effectDevices, effectReacts, hexRgb, normalizeEffect } from './effects'

const FRAME_MS = 25 // 40 fps
/** Resend a still picture this often, well inside WLED's ~2.5 s realtime timeout. */
const KEEPALIVE_MS = 1000
const LYRIC_FADE_MS = 300
/** Clearing the wall (or taking a song down) always fades out, over this long. */
const CLEAR_FADE_MS = 700
/** Turning an effect off fades it out over this long. */
const EFFECT_FADE_MS = 700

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
  /** Effects running now, each on its own devices, with its start time and its own state (sparkles, peaks…). */
  private layers: { effect: PixelEffect; started: number; renderer: EffectRenderer }[] = []
  private readonly sound = new SoundFollower()
  private soundOff: (() => void) | null = null
  private lyrics: LyricsLive | null = null
  /** The wall extras, shown over lyrics until the next lyrics step. */
  private wall: WallShow | null = null
  /** The slide FreeShow has live, while following it ('' when its output is clear); null when not following. */
  private freeshow: string | null = null
  private wallSettings: WallSettings = DEFAULT_WALL
  private loopIndex = 0
  private loopShownAt = 0
  /** What the text layer shows, to fade when it changes (lyrics line, message, loop message). */
  private textId = ''
  /** When the text last changed, for scrolling and the fade. */
  private lyricStarted = 0
  /** How long the current change fades: 0 cuts. */
  private textFadeMs = 0
  /** After the last text is cleared, the walls keep drawing until it has faded out. */
  private textOutUntil = 0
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
  /** Devices whose effect was turned off: until then, they ease toward what's left (dark, or the text alone). */
  private readonly fadeOut = new Map<string, number>()
  private readonly listeners = new Set<(frames: PixelFrames) => void>()
  private readonly liveListeners = new Set<(live: PixelLive) => void>()

  constructor(private readonly sink: Sink) {}

  configure(devices: WledDevice[], safe: FlashSafeSettings, songs: Song[], lyrics: LyricsSettings, wall: WallSettings = DEFAULT_WALL): void {
    this.wallSettings = wall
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
    return { test: this.test, lyrics: this.lyrics, effects: this.layers.map((l) => l.effect), wall: this.wall }
  }

  onLive(cb: (live: PixelLive) => void): () => void {
    this.liveListeners.add(cb)
    return () => this.liveListeners.delete(cb)
  }

  command(cmd: PixelCommand): void {
    const before = this.targets()
    const hadText = this.textOn()
    switch (cmd.type) {
      case 'test':
        this.test = cmd.test
        this.testStarted = performance.now()
        break
      case 'handBack':
        this.test = null
        this.lyrics = null
        this.wall = null
        this.freeshow = null
        this.layers = []
        this.listen()
        this.emitLive()
        this.handBack(this.devices.map((d) => d.id))
        this.schedule()
        return
      case 'lyricsLoad': {
        const song = this.songs.find((s) => s.id === cmd.songId)
        if (!song) return
        this.test = null // the wall shows the words, not a pattern
        this.wall = null
        this.setLyrics({ songId: song.id, index: Math.max(-1, Math.min(song.lines.length, cmd.index ?? -1)), blank: false })
        break
      }
      case 'lyricsStep': {
        const song = this.lyrics && this.songs.find((s) => s.id === this.lyrics!.songId)
        if (!song || !this.lyrics) return
        // Stepping also ends a blank (and takes the wall back from a message): the next line is what the operator wants to see.
        this.wall = null
        this.setLyrics({ ...this.lyrics, index: Math.max(-1, Math.min(song.lines.length, this.lyrics.index + cmd.delta)), blank: false })
        break
      }
      case 'lyricsBlank':
        if (!this.lyrics) return
        this.wall = null
        this.setLyrics({ ...this.lyrics, blank: cmd.blank ?? !this.lyrics.blank })
        break
      case 'lyricsStop':
        this.lyrics = null
        break
      case 'freeshowText':
        if (cmd.text === this.freeshow) return
        this.freeshow = cmd.text === null ? null : String(cmd.text).replace(/\s+/g, ' ').trim().slice(0, 300)
        break
      case 'effect':
        this.test = null
        if (cmd.effect) this.startEffect(normalizeEffect(cmd.effect))
        else {
          const before = this.effectTargets().map((d) => d.id)
          this.stopEffects(cmd.deviceIds)
          const after = this.effectTargets().map((d) => d.id)
          const until = performance.now() + EFFECT_FADE_MS
          for (const id of before) if (!after.includes(id) && this.shown.has(id)) this.fadeOut.set(id, until)
        }
        break
      case 'wallMessage': {
        const text = String(cmd.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
        if (!text) return
        this.setWall({ kind: 'message', text })
        break
      }
      case 'wallShow':
        if (cmd.kind === 'loop') {
          this.loopIndex = 0
          this.loopShownAt = performance.now()
        }
        this.setWall({ kind: cmd.kind })
        break
      case 'wallCountdown': {
        const ms = Math.round(Math.min(24 * 3600, Math.max(1, Number(cmd.sec) || 0)) * 1000)
        this.setWall({ kind: 'countdown', endsAt: Date.now() + ms, leftMs: ms })
        break
      }
      case 'wallCountdownPause': {
        const w = this.wall
        if (w?.kind !== 'countdown') return
        this.wall = w.endsAt !== null ? { ...w, endsAt: null, leftMs: Math.max(0, w.endsAt - Date.now()) } : { ...w, endsAt: Date.now() + w.leftMs }
        break
      }
      case 'wallCountdownAdd': {
        const w = this.wall
        const add = (Number(cmd.sec) || 0) * 1000
        if (w?.kind !== 'countdown' || !add) return
        this.wall =
          w.endsAt !== null ? { ...w, endsAt: Math.max(Date.now(), w.endsAt + add) } : { ...w, leftMs: Math.max(0, w.leftMs + add) }
        break
      }
      case 'wallClear':
        if (!this.wall) return
        this.wall = null
        break
      case 'effectColors': {
        const ids = cmd.deviceIds?.length ? cmd.deviceIds : null
        const hit = this.layers.filter((l) => !ids || this.layerIds(l.effect).some((id) => ids.includes(id)))
        if (hit.length) for (const l of hit) l.effect = normalizeEffect({ ...l.effect, colors: cmd.colors })
        else if (cmd.fallback) this.startEffect(normalizeEffect({ ...cmd.fallback, colors: cmd.colors }))
        else return
        this.test = null
        break
      }
    }
    // Text cleared from the walls: let it fade out before they're let go.
    if (hadText && !this.textOn()) this.textOutUntil = performance.now() + CLEAR_FADE_MS
    else if (this.textOn()) this.textOutUntil = 0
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

  /** The devices an effect runs on, as ids. */
  private layerIds(e: PixelEffect): string[] {
    return effectDevices(e, this.devices).map((d) => d.id)
  }

  /** Take devices away from the running effects (all of them when ids is empty or missing); an effect left with none stops. */
  private stopEffects(ids?: string[]): void {
    if (!ids?.length) this.layers = []
    else {
      this.layers = this.layers.flatMap((l) => {
        const mine = this.layerIds(l.effect)
        const left = mine.filter((id) => !ids.includes(id))
        if (!left.length) return []
        return left.length === mine.length ? [l] : [{ ...l, effect: { ...l.effect, deviceIds: left } }]
      })
    }
    this.listen()
  }

  /**
   * Run an effect on its devices, taking them from any other effect. The same style
   * on the same devices (a recolor, a speed change) keeps its motion going.
   */
  private startEffect(effect: PixelEffect): void {
    const ids = this.layerIds(effect)
    const same = this.layers.find((l) => l.effect.style === effect.style && sameSet(this.layerIds(l.effect), ids))
    this.stopEffects(ids)
    this.layers.push(same ? { ...same, effect } : { effect, started: performance.now(), renderer: new EffectRenderer() })
    for (const id of ids) this.fadeOut.delete(id)
    this.listen()
  }

  /** The effect on a device, if any. */
  private effectOn(id: string): PixelEffect | undefined {
    return this.layers.find((l) => this.layerIds(l.effect).includes(id))?.effect
  }

  /** Take the show's audio analysis only while an effect follows it. */
  private listen(): void {
    const want = this.layers.some((l) => effectReacts(l.effect))
    if (want && !this.soundOff && this.sink.sound) this.soundOff = this.sink.sound((f) => this.sound.frame(f, this.safe.enabled))
    else if (!want && this.soundOff) {
      this.soundOff()
      this.soundOff = null
    }
  }

  private effectTargets(): PixelDevice[] {
    return this.layers.flatMap((l) => effectDevices(l.effect, this.devices))
  }

  /** The walls lyrics go to: the chosen ones, or every matrix. */
  lyricWalls(): PixelDevice[] {
    const walls = this.devices.filter((d) => d.pixels.kind === 'matrix')
    const chosen = walls.filter((d) => this.lyricsSettings.deviceIds.includes(d.id))
    return chosen.length ? chosen : walls
  }

  private setLyrics(next: LyricsLive): void {
    // The text layer fades from what's on the wall when its text changes (see textFrame).
    this.lyrics = next
  }

  private setWall(next: WallShow): void {
    this.test = null
    this.wall = next
  }

  /** Text goes on the walls: lyrics, or a wall extra over them. */
  private hasText(): boolean {
    return this.textOn() || this.textOutUntil > 0
  }

  /** Something is meant to be on the walls: lyrics, a wall extra, or FreeShow's slide. */
  private textOn(): boolean {
    return !!this.lyrics || !!this.wall || !!this.freeshow
  }

  /** The walk-in loop moves on after loopSec, or once a long message has scrolled through. */
  private advanceLoop(now: number): void {
    if (this.wall?.kind !== 'loop') return
    const list = this.wallSettings.loop.filter((m) => m.trim())
    if (list.length < 2) return
    const wall = this.lyricWalls()[0]
    const text = list[this.loopIndex % list.length]
    const scroll = wall ? scrollCycleMs(layoutLyric(text, this.lyricsSettings, 'auto', wall.pixels), wall.pixels, this.wallSettings.scrollSpeed) : 0
    if (now - this.loopShownAt >= Math.max(this.wallSettings.loopSec * 1000, scroll)) {
      this.loopIndex = (this.loopIndex + 1) % list.length
      this.loopShownAt = now
    }
  }

  /** What the text layer shows now: an id (a change fades), and its text, or the scoreboard. */
  private textItem(): { id: string; text: string; direction: 'auto' | 'rtl' | 'ltr' } | { id: 'scoreboard'; scoreboard: true } {
    const w = this.wall
    if (w) {
      switch (w.kind) {
        case 'message':
          return { id: `message:${w.text}`, text: w.text, direction: 'auto' }
        case 'clock': {
          const d = new Date()
          const h = this.wallSettings.clock24 ? String(d.getHours()).padStart(2, '0') : String(d.getHours() % 12 || 12)
          return { id: 'clock', text: `${h}:${String(d.getMinutes()).padStart(2, '0')}`, direction: 'ltr' }
        }
        case 'countdown':
          return { id: 'countdown', text: formatCountdown(w.endsAt !== null ? w.endsAt - Date.now() : w.leftMs), direction: 'ltr' }
        case 'scoreboard':
          return { id: 'scoreboard', scoreboard: true }
        case 'loop': {
          const list = this.wallSettings.loop.filter((m) => m.trim())
          const text = list.length ? list[this.loopIndex % list.length] : ''
          return { id: `loop:${this.loopIndex}:${text}`, text, direction: 'auto' }
        }
      }
    }
    const live = this.lyrics
    const song = live && this.songs.find((s) => s.id === live.songId)
    // Under a song: whatever FreeShow has live, while following it.
    if ((!live || !song) && this.freeshow) return { id: `freeshow:${this.freeshow}`, text: this.freeshow, direction: 'auto' }
    if (!live || !song) return { id: 'none', text: '', direction: 'auto' }
    return { id: `lyrics:${song.id}:${live.index}:${live.blank}`, text: live.blank ? '' : (song.lines[live.index] ?? ''), direction: song.direction }
  }

  private testTargets(): string[] {
    if (!this.test) return []
    return this.devices.filter((d) => this.test!.deviceId === null || d.id === this.test!.deviceId).map((d) => d.id)
  }

  private targets(): string[] {
    const ids = new Set(this.testTargets())
    if (this.hasText()) for (const d of this.lyricWalls()) ids.add(d.id)
    for (const d of this.effectTargets()) ids.add(d.id)
    return [...ids]
  }

  /** Devices that stopped being drawn fade out (flash-safe) or are handed back. */
  private retarget(before: string[]): void {
    const after = this.targets()
    for (const id of before) if (!after.includes(id)) this.leave(id)
    for (const id of after) this.leaving.delete(id)
    if (!this.hasText()) {
      this.lyricFrom.clear()
      this.lyricNow.clear()
      this.textId = ''
    }
    this.schedule()
  }

  private leave(id: string): void {
    if ((this.safe.enabled || this.fadeOut.has(id)) && this.shown.has(id)) this.leaving.add(id)
    else this.handBack([id])
  }

  private handBack(ids: string[]): void {
    for (const id of ids) {
      this.shown.delete(id)
      this.sent.delete(id)
      this.leaving.delete(id)
      this.fadeOut.delete(id)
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

  /** The text layer on one wall (lyrics, or a wall extra), with the fade from what was there before. */
  private lyricFrame(d: PixelDevice, now: number): Uint8Array {
    const n = pixelCount(d.pixels) * 3
    const out = new Uint8Array(n)
    const item = this.textItem()
    const opts = this.lyricsSettings
    if (item.id !== this.textId) {
      // Fade from what's on the walls now.
      for (const [id, shown] of this.lyricNow) this.lyricFrom.set(id, shown)
      this.textId = item.id
      this.lyricStarted = now
      // Going dark (cleared, taken down, a blank) always fades; other changes follow the transition setting.
      const dark = !('scoreboard' in item) && !item.text.trim()
      this.textFadeMs = dark ? CLEAR_FADE_MS : opts.transition === 'cut' ? 0 : LYRIC_FADE_MS
    }
    if ('scoreboard' in item) {
      drawScoreboard(out, d.pixels, this.wallSettings.teams, { big: opts.font, small: opts.smallFont }, hexRgb)
    } else if (item.text.trim()) {
      const key = JSON.stringify([item.text, item.direction, opts, d.pixels.width, d.pixels.height])
      let cached = this.layouts.get(d.id)
      if (cached?.key !== key) {
        cached = { key, layout: layoutLyric(item.text, opts, item.direction, d.pixels) }
        this.layouts.set(d.id, cached)
      }
      const speed = this.wall ? this.wallSettings.scrollSpeed : opts.scrollSpeed
      drawLyric(out, d.pixels, cached.layout, this.textColor(d.id), opts.align, speed, now - this.lyricStarted)
    }
    this.lyricNow.set(d.id, out)
    const from = this.lyricFrom.get(d.id)
    const k = this.textFadeMs ? (now - this.lyricStarted) / this.textFadeMs : 1
    if (!from || from.length !== n || k >= 1) {
      if (from && k >= 1) this.lyricFrom.delete(d.id)
      return out
    }
    const mixed = new Uint8Array(n)
    for (let i = 0; i < n; i++) mixed[i] = Math.round(from[i] * (1 - k) + out[i] * k)
    return mixed
  }

  /** The text's color on a wall: as set (for lyrics, or for the wall extras), or the first color of the effect on that wall (e.g. the team color). */
  private textColor(wallId: string): [number, number, number] {
    const from = this.wall ? this.wallSettings : this.lyricsSettings
    const effect = this.effectOn(wallId) ?? this.layers[0]?.effect
    const c = from.colorFrom === 'effect' && effect && effect.style !== 'rainbow' && effect.style !== 'fire' ? effect.colors[0] : from.color
    return hexRgb(c ?? '#ffffff')
  }

  /** The words over the effect, which dims to the backdrop level behind them. */
  private overEffect(text: Uint8Array, effect: Uint8Array, wallId: string): Uint8Array {
    const back = Math.min(100, Math.max(0, this.lyricsSettings.backdrop ?? 20)) / 100
    const [r, g, b] = this.wall?.kind === 'scoreboard' ? [255, 255, 255] : this.textColor(wallId)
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
    this.advanceLoop(now)
    const walls = this.hasText() ? this.lyricWalls().map((d) => d.id) : []
    if (this.soundOff) this.sound.quiet(dt)
    const effect = new Map<string, Uint8Array>()
    for (const l of this.layers)
      for (const [id, buf] of l.renderer.render(l.effect, effectDevices(l.effect, this.devices), now - l.started, dt, this.sound)) effect.set(id, buf)
    for (const d of this.devices) {
      const lit = effect.get(d.id)
      const drawing = testing.includes(d.id) || walls.includes(d.id) || !!lit
      if (!drawing && !this.leaving.has(d.id)) continue
      const n = pixelCount(d.pixels) * 3
      const target = testing.includes(d.id)
        ? renderTest(this.test!.pattern, d.pixels, now - this.testStarted)
        : walls.includes(d.id)
          ? lit
            ? this.overEffect(this.lyricFrame(d, now), lit, d.id)
            : this.lyricFrame(d, now)
          : (lit ?? new Uint8Array(n))
      const cap = Math.min(100, Math.max(10, d.pixels.maxBrightness || 100)) / 100
      let shown = this.shown.get(d.id)
      if (!shown) {
        shown = new Float32Array(n)
        this.shown.set(d.id, shown)
      }
      // An effect turned off: every channel eases the rest of the way by the fade's end.
      const until = this.fadeOut.get(d.id)
      if (until !== undefined && now >= until) this.fadeOut.delete(d.id)
      const ease = until !== undefined && until > now ? dt / (until - now + dt) : 1
      let on = false
      for (let i = 0; i < n; i++) {
        const want = target[i] * cap
        const diff = (want - shown[i]) * ease
        shown[i] = Math.abs(diff) <= step ? shown[i] + diff : shown[i] + Math.sign(diff) * step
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
    // The cleared text has faded out: let go of walls nothing else draws on.
    if (this.textOutUntil && now >= this.textOutUntil) {
      this.textOutUntil = 0
      this.retarget(this.lyricWalls().map((d) => d.id))
    }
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

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
