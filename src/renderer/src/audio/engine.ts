import {
  type AudioAction,
  type ClickMode,
  type ClickSettings,
  type MusicLightsSettings,
  type PlaybackState,
  type SoundFrame,
  type Tile,
  type TimedCue,
  DEFAULT_SETTINGS,
  drivesLights,
  effectiveSecondClick,
  levelGainDb,
  trimOf
} from '@shared/types'
import { mediaUrl } from '@/lib/media'

export type Output = 'main' | 'cue'

/** Files up to this size are decoded into memory for instant, sample-accurate starts. */
const BUFFER_MAX_BYTES = 12 * 1024 * 1024
/** Short ramp so stops and restarts don't click. */
const DECLICK_MS = 12
/** Clock for timed cues and WLED sound sync (WLED itself sends every ~20 ms). */
const TICK_MS = 20
/** Band edges in Hz, matching WLED's 16 GEQ channels at 22 kHz (audio_reactive.cpp). */
const WLED_BANDS = [43, 86, 129, 216, 301, 430, 560, 818, 1120, 1421, 1895, 2412, 3015, 3704, 4479, 7106, 9259]

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

function audioAction(tile: Tile): AudioAction | undefined {
  return tile.actions.find((a): a is AudioAction => a.type === 'audio')
}

function ramp(param: AudioParam, ctx: AudioContext, to: number, ms: number): void {
  const now = ctx.currentTime
  param.cancelScheduledValues(now)
  param.setValueAtTime(param.value, now)
  param.linearRampToValueAtTime(to, now + Math.max(ms, 1) / 1000)
}

/** A whole file's waveform, readable at any zoom (the trim timeline). */
export interface WaveView {
  durationSec: number
  /** Lowest and highest sample in each of n equal slices of [from, to] seconds: min0, max0, min1, max1… (-1..1). */
  range(from: number, to: number, n: number): Float32Array
}

/** Samples per entry in the precomputed min/max table; closer zooms read the samples themselves. */
const WAVE_BLOCK = 64

function waveView(buf: AudioBuffer): WaveView {
  const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))
  const blocks = Math.ceil(buf.length / WAVE_BLOCK)
  const lows = new Float32Array(blocks)
  const highs = new Float32Array(blocks)
  for (const data of channels) {
    for (let b = 0, i = 0; b < blocks; b++) {
      let lo = lows[b]
      let hi = highs[b]
      for (const end = Math.min(data.length, i + WAVE_BLOCK); i < end; i++) {
        if (data[i] < lo) lo = data[i]
        if (data[i] > hi) hi = data[i]
      }
      lows[b] = lo
      highs[b] = hi
    }
  }
  return {
    durationSec: buf.duration,
    range(from, to, n) {
      const out = new Float32Array(n * 2)
      const step = ((to - from) * buf.sampleRate) / n
      const coarse = step >= WAVE_BLOCK * 2
      const per = coarse ? WAVE_BLOCK : 1
      const length = coarse ? blocks : buf.length
      for (let k = 0; k < n; k++) {
        const first = from * buf.sampleRate + k * step
        const a = Math.max(0, Math.floor(first / per))
        // One extra entry, so neighbouring slices meet and the line has no gaps.
        const z = Math.min(length, Math.floor((first + step) / per) + (coarse ? 1 : 2))
        if (a >= z) continue
        let lo = Infinity
        let hi = -Infinity
        for (const low of coarse ? [lows] : channels) {
          const high = coarse ? highs : low
          for (let i = a; i < z; i++) {
            if (low[i] < lo) lo = low[i]
            if (high[i] > hi) hi = high[i]
          }
        }
        out[k * 2] = lo
        out[k * 2 + 1] = hi
      }
      return out
    }
  }
}

interface Region {
  start: number
  /** null: the end of the file. */
  end: number | null
  endFadeMs: number
}

/**
 * One playing instance of a sound. A tile can have several when it overlaps.
 * Signal path: source -> env (fades, envelope) -> gain (tile level) -> destination.
 * Keeping them apart means volume changes never cancel a scheduled fade.
 */
class Voice {
  readonly gain: GainNode
  private readonly env: GainNode
  ending = false
  paused = false
  /** Position at the previous clock tick, for firing timed cues. */
  lastPos: number
  onEnded: () => void = () => {}

  private source: AudioBufferSourceNode | null = null
  private element: HTMLAudioElement | null = null
  /** File position and context time when the current segment started. */
  private segOffset = 0
  private segStart = 0
  private offset = 0

  constructor(
    readonly tileId: string,
    readonly output: Output,
    private readonly ctx: AudioContext,
    destination: AudioNode,
    volume: number,
    private readonly loop: boolean,
    private readonly buffer: AudioBuffer | null,
    url: string,
    private readonly region: Region
  ) {
    this.gain = ctx.createGain()
    this.gain.gain.value = volume
    this.gain.connect(destination)
    this.env = ctx.createGain()
    this.env.connect(this.gain)
    this.lastPos = region.start - 0.001 // so a cue right at the start fires
    if (!buffer) {
      const el = new Audio()
      el.crossOrigin = 'anonymous'
      el.preload = 'auto'
      el.src = url
      // Looping and the trimmed end are handled in check(), not by the element.
      el.onended = () => (this.loop ? this.play(this.regionStart, DECLICK_MS) : this.finish())
      ctx.createMediaElementSource(el).connect(this.env)
      this.element = el
    }
  }

  private get fileDuration(): number {
    if (this.buffer) return this.buffer.duration
    const d = this.element?.duration ?? NaN
    return Number.isFinite(d) ? d : Infinity
  }

  get regionStart(): number {
    return Math.min(this.region.start, Number.isFinite(this.fileDuration) ? this.fileDuration : this.region.start)
  }

  get regionEnd(): number {
    const d = this.fileDuration
    return this.region.end === null ? d : Math.min(this.region.end, d)
  }

  /** Length of the part being played; 0 while unknown. */
  get durationSec(): number {
    const len = this.regionEnd - this.regionStart
    return Number.isFinite(len) && len > 0 ? len : 0
  }

  /** Position in the file, in seconds. */
  get positionSec(): number {
    if (this.paused) return this.offset
    if (this.element) return this.element.currentTime
    let p = this.segOffset + (this.ctx.currentTime - this.segStart)
    const len = this.regionEnd - this.regionStart
    if (this.loop && len > 0 && p >= this.regionEnd) p = this.regionStart + ((p - this.regionStart) % len)
    return Math.min(p, this.regionEnd)
  }

  /** Also feed this voice (after its fades and volume) to the light analysis. */
  tap(node: AudioNode): void {
    this.gain.connect(node)
  }

  start(fadeInMs: number, fromSec?: number): void {
    this.play(fromSec ?? this.regionStart, fadeInMs)
  }

  private play(offset: number, fadeInMs: number): void {
    this.paused = false
    this.segOffset = offset
    this.segStart = this.ctx.currentTime
    this.scheduleEnvelope(offset, fadeInMs)
    if (this.element) {
      this.element.currentTime = offset
      void this.element.play().catch((err) => {
        console.error('Playback failed', err)
        this.finish()
      })
      return
    }
    const src = this.ctx.createBufferSource()
    src.buffer = this.buffer
    src.connect(this.env)
    src.onended = () => {
      if (this.source === src) this.finish()
    }
    if (this.loop) {
      src.loop = true
      src.loopStart = this.regionStart
      src.loopEnd = this.regionEnd
      src.start(0, offset)
    } else {
      src.start(0, offset, Math.max(0, this.regionEnd - offset))
    }
    this.source = src
  }

  /** Fade in, then (if trimmed with an end fade) fade out just before the end. */
  private scheduleEnvelope(offset: number, fadeInMs: number): void {
    const p = this.env.gain
    const now = this.ctx.currentTime
    p.cancelScheduledValues(now)
    if (fadeInMs > 0) {
      p.setValueAtTime(0, now)
      p.linearRampToValueAtTime(1, now + fadeInMs / 1000)
    } else {
      p.setValueAtTime(1, now)
    }
    const remaining = this.regionEnd - offset
    if (!this.loop && this.region.endFadeMs > 0 && Number.isFinite(remaining) && remaining > 0) {
      const tEnd = now + remaining
      const tFade = Math.max(now + fadeInMs / 1000, tEnd - this.region.endFadeMs / 1000)
      p.setValueAtTime(1, tFade)
      p.linearRampToValueAtTime(0, tEnd)
    }
  }

  /** Called every clock tick: media-element voices stop or loop at the trimmed end. */
  check(): void {
    if (!this.element || this.paused || this.ending) return
    if (this.element.currentTime >= this.regionEnd - 0.01) {
      if (this.loop) this.play(this.regionStart, DECLICK_MS)
      else this.finish()
    }
  }

  /** Jump to a point in the file (kept inside the trimmed part). Skipped cues don't fire. */
  seek(sec: number): void {
    if (this.ending) return
    const to = Math.max(this.regionStart, Math.min(sec, this.regionEnd - 0.02))
    if (!Number.isFinite(to)) return
    this.lastPos = to
    if (this.paused) {
      this.offset = to
      return
    }
    if (this.element) {
      this.element.currentTime = to
      this.segOffset = to
      this.segStart = this.ctx.currentTime
      this.scheduleEnvelope(to, DECLICK_MS)
      return
    }
    const old = this.source
    this.source = null // so its onended doesn't end the voice
    try {
      old?.stop()
    } catch {
      /* already stopped */
    }
    this.play(to, DECLICK_MS)
  }

  pause(): void {
    if (this.paused || this.ending) return
    this.offset = this.positionSec
    this.paused = true
    this.env.gain.cancelScheduledValues(this.ctx.currentTime)
    if (this.element) return this.element.pause()
    const src = this.source
    this.source = null
    src?.stop()
  }

  resume(): void {
    if (!this.paused) return
    this.play(this.offset, DECLICK_MS)
  }

  setVolume(v: number): void {
    ramp(this.gain.gain, this.ctx, v, 50)
  }

  /** Fade to silence, then stop. Use DECLICK_MS for an immediate stop. */
  fadeOut(ms: number): void {
    if (this.ending) return
    this.ending = true
    if (this.paused) return this.finish()
    ramp(this.env.gain, this.ctx, 0, ms)
    setTimeout(() => this.finish(), ms + 20)
  }

  private finished = false
  private finish(): void {
    if (this.finished) return
    this.finished = true
    const src = this.source
    this.source = null
    try {
      src?.stop()
    } catch {
      /* already stopped */
    }
    if (this.element) {
      this.element.pause()
      this.element.removeAttribute('src')
      this.element.load()
    }
    this.env.disconnect()
    this.gain.disconnect()
    this.onEnded()
  }
}

interface Bus {
  ctx: SinkContext
  /** Sum of all boards, before master volume. The analyser listens here. */
  mix: GainNode
  master: GainNode
}

/**
 * Plays tiles. Audio for the room goes through tile volume, board volume and
 * master volume to the main output device. Previews (alt-click) go to a
 * separate cue output, for example headphones, through the cue volume.
 */
export interface OutputInfo {
  sampleRate: number
  state: AudioContextState
  latencyMs: number
  /** Times the output ran dry (a click or gap) since the app opened; null when the browser can't tell. */
  underruns: number | null
}

/** The rate an output device is running at right now: a throwaway context opened on it. */
export async function deviceRate(deviceId: string): Promise<number | null> {
  try {
    const ctx = new AudioContext(deviceId ? ({ sinkId: deviceId } as AudioContextOptions) : undefined)
    const rate = ctx.sampleRate
    await ctx.close()
    return rate
  } catch {
    return null
  }
}

export class AudioEngine {
  private buses: Record<Output, Bus>
  private boardGains = new Map<string, GainNode>()
  private voices = new Set<Voice>()
  private buffers = new Map<string, Promise<AudioBuffer>>()
  private listeners = new Set<() => void>()
  private errorListeners = new Set<(msg: string) => void>()
  private tiles: Record<string, Tile> = {}
  /** Tiles still loading their first voice, so a fast double-click doesn't start two. */
  private starting = new Set<string>()

  constructor() {
    const bus = (): Bus => {
      const ctx = new AudioContext({ latencyHint: 'interactive' }) as SinkContext
      const master = ctx.createGain()
      master.connect(ctx.destination)
      const mix = ctx.createGain()
      mix.connect(master)
      return { ctx, mix, master }
    }
    this.buses = { main: bus(), cue: bus() }

    // Analyse the sounds that drive the lights, after their own fades and
    // volume but before board and master volume, so the lights follow the
    // music even when the room level is turned down.
    this.lightsBus = this.buses.main.ctx.createGain()
    const a = this.buses.main.ctx.createAnalyser()
    a.fftSize = 2048
    a.smoothingTimeConstant = 0.55
    a.minDecibels = -90
    a.maxDecibels = -20
    this.lightsBus.connect(a)
    this.analyser = a
    this.freq = new Uint8Array(a.frequencyBinCount)
    this.wave = new Float32Array(a.fftSize)
    this.freqDb = new Float32Array(a.frequencyBinCount)
    setInterval(() => this.tick(), TICK_MS)
  }

  // ---- clock: timed cues and sound analysis ---------------------------------

  private analyser: AnalyserNode
  /** Sum of the voices that drive the lights (see drivesLights). */
  private lightsBus: GainNode
  private lightsSounds: MusicLightsSettings['sounds'] = 'all'
  private freq: Uint8Array<ArrayBuffer>
  private wave: Float32Array<ArrayBuffer>
  private freqDb: Float32Array<ArrayBuffer>
  private smooth = 0
  private bassAvg = 0
  private lastPeak = 0
  private cueListeners = new Set<(tileId: string, cue: TimedCue) => void>()
  private frameListener: ((frame: SoundFrame) => void) | null = null
  private readonly frameSubs = new Set<(frame: SoundFrame) => void>()

  onCue(cb: (tileId: string, cue: TimedCue) => void): () => void {
    this.cueListeners.add(cb)
    return () => this.cueListeners.delete(cb)
  }

  /** Receive a sound frame every tick (WLED Sound Sync, DMX music mode); null turns analysis off. */
  setSoundFrameListener(cb: ((frame: SoundFrame) => void) | null): void {
    this.frameListener = cb
  }

  /** Also receive sound frames (pixel effects that follow the music), alongside the listener above. */
  onSoundFrame(cb: (frame: SoundFrame) => void): () => void {
    this.frameSubs.add(cb)
    return () => this.frameSubs.delete(cb)
  }

  /** Which sounds drive the lights; applies to sounds started from now on. */
  setLightsSounds(sounds: MusicLightsSettings['sounds']): void {
    this.lightsSounds = sounds
  }

  private tick(): void {
    for (const v of this.voices) v.check()
    this.fireCues()
    if (this.frameListener || this.frameSubs.size) {
      const frame = this.analyse()
      this.frameListener?.(frame)
      this.frameSubs.forEach((f) => f(frame))
    }
  }

  private fireCues(): void {
    for (const v of this.voices) {
      if (v.output !== 'main' || v.ending || v.paused) continue
      const tile = this.tiles[v.tileId]
      const cues = tile && audioAction(tile)?.cues
      const pos = v.positionSec
      const prev = v.lastPos
      v.lastPos = pos
      if (!cues?.length) continue
      // A loop wraps around: fire what's left before the end, then from the start.
      const due = pos >= prev
        ? cues.filter((c) => c.atSec > prev && c.atSec <= pos)
        : cues.filter((c) => (c.atSec > prev && c.atSec <= v.regionEnd) || (c.atSec >= v.regionStart && c.atSec <= pos))
      for (const cue of due) for (const l of this.cueListeners) l(v.tileId, cue)
    }
  }

  private analyse(): SoundFrame {
    const a = this.analyser
    a.getByteFrequencyData(this.freq)
    a.getFloatTimeDomainData(this.wave)
    const binHz = a.context.sampleRate / a.fftSize
    // Sensitivity is applied in main, separately for WLED and for DMX.
    const g = 1

    const fft: number[] = []
    for (let b = 0; b < 16; b++) {
      const lo = Math.max(1, Math.floor(WLED_BANDS[b] / binHz))
      const hi = Math.max(lo + 1, Math.floor(WLED_BANDS[b + 1] / binHz))
      let sum = 0
      for (let i = lo; i < hi; i++) sum += this.freq[i]
      fft.push(Math.min(254, (sum / (hi - lo)) * g))
    }

    let sq = 0
    for (const x of this.wave) sq += x * x
    const db = 20 * Math.log10(Math.sqrt(sq / this.wave.length) || 1e-9)
    const raw = Math.min(255, Math.max(0, ((db + 60) / 60) * 255 * g))
    this.smooth += (raw - this.smooth) * 0.25

    // Beat: the lowest bands jump clearly above their recent average.
    const bass = (fft[0] + fft[1]) / 2
    const now = performance.now()
    const peak = bass > 60 && bass > this.bassAvg * 1.4 && now - this.lastPeak > 200
    if (peak) this.lastPeak = now
    this.bassAvg += (bass - this.bassAvg) * 0.05

    // Dominant frequency from the unclipped (float) spectrum; the byte spectrum
    // saturates on loud bass. Like WLED, ignore everything below 43 Hz.
    a.getFloatFrequencyData(this.freqDb)
    const bottom = Math.ceil(WLED_BANDS[0] / binHz)
    const top = Math.min(this.freqDb.length, Math.floor(11025 / binHz))
    let maxI = bottom
    for (let i = bottom; i < top; i++) if (this.freqDb[i] > this.freqDb[maxI]) maxI = i

    return {
      sampleRaw: raw,
      sampleSmth: this.smooth,
      peak,
      fft,
      magnitude: this.freq[maxI] * 8 * g,
      majorPeakHz: maxI * binHz
    }
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  onError(cb: (msg: string) => void): () => void {
    this.errorListeners.add(cb)
    return () => this.errorListeners.delete(cb)
  }

  private changed(): void {
    for (const l of this.listeners) l()
  }

  private error(msg: string): void {
    for (const l of this.errorListeners) l(msg)
  }

  // ---- routing ---------------------------------------------------------------

  /**
   * How an output is running, for Settings: the rate the app decodes and mixes at
   * (fixed when the app opens, from the device's rate then), and dropouts so far.
   */
  outputInfo(output: Output): OutputInfo {
    const ctx = this.buses[output].ctx as SinkContext & { playbackStats?: { underrunEvents: number; underrunDuration: number } }
    let underruns: number | null = null
    try {
      underruns = ctx.playbackStats?.underrunEvents ?? null
    } catch {
      /* not available in this Chromium */
    }
    return { sampleRate: ctx.sampleRate, state: ctx.state, latencyMs: Math.round(((ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0)) * 1000), underruns }
  }

  async setDevice(output: Output, deviceId: string): Promise<void> {
    const ctx = this.buses[output].ctx
    if (!ctx.setSinkId) return
    try {
      await ctx.setSinkId(deviceId)
    } catch (err) {
      this.error(`Could not switch ${output} output: ${String(err)}`)
    }
  }

  /**
   * Mono: the master gain mixes its input down to one channel ((L+R)/2), and
   * the device output copies it to both speakers. Nothing is changed on disk.
   */
  setMono(output: Output, on: boolean): void {
    const m = this.buses[output].master
    m.channelCount = on ? 1 : 2
    m.channelCountMode = on ? 'explicit' : 'max'
    m.channelInterpretation = 'speakers'
  }

  setOutputVolume(output: Output, v: number): void {
    ramp(this.buses[output].master.gain, this.buses[output].ctx, v, 50)
  }

  setBoardVolume(boardId: string, v: number): void {
    ramp(this.boardGain(boardId).gain, this.buses.main.ctx, v, 50)
  }

  private boardGain(boardId: string): GainNode {
    let g = this.boardGains.get(boardId)
    if (!g) {
      g = this.buses.main.ctx.createGain()
      g.connect(this.buses.main.mix)
      this.boardGains.set(boardId, g)
    }
    return g
  }

  private level = { enabled: true, targetLufs: -16 }

  /** Auto-level settings; applies to sounds already playing too. */
  setLevel(level: { enabled: boolean; targetLufs: number }): void {
    this.level = level
    this.setTiles(this.tiles)
  }

  /** Tile volume times the auto-level gain. */
  private gainFor(tile: Tile, action: AudioAction): number {
    const lvl = this.level.enabled ? levelGainDb(tile, this.level.targetLufs) : null
    return action.volume * (lvl ? Math.pow(10, lvl.db / 20) : 1)
  }

  /** Keep the engine's view of tiles current: volumes apply to sounds already playing. */
  setTiles(tiles: Record<string, Tile>): void {
    this.tiles = tiles
    for (const v of this.voices) {
      const tile = tiles[v.tileId]
      const a = tile && audioAction(tile)
      if (a) v.setVolume(this.gainFor(tile, a))
    }
  }

  /** Decoded audio for loudness measuring; reuses the playback cache for short sounds. */
  decodeForAnalysis(tile: Tile): Promise<AudioBuffer> {
    if (tile.size <= BUFFER_MAX_BYTES) return this.load(tile)
    return fetch(mediaUrl(tile.path))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.arrayBuffer()
      })
      .then((data) => this.buses.main.ctx.decodeAudioData(data))
  }

  // ---- loading ---------------------------------------------------------------

  private bufferKey(tile: Tile): string {
    return `${tile.path}|${tile.mtimeMs}`
  }

  private load(tile: Tile): Promise<AudioBuffer> {
    const key = this.bufferKey(tile)
    let p = this.buffers.get(key)
    if (!p) {
      p = fetch(mediaUrl(tile.path))
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          return r.arrayBuffer()
        })
        .then((data) => this.buses.main.ctx.decodeAudioData(data))
      p.catch(() => this.buffers.delete(key))
      this.buffers.set(key, p)
    }
    return p
  }

  /** Decode short sounds ahead of time so the first click is instant. */
  async preload(tiles: Tile[]): Promise<void> {
    const queue = tiles.filter((t) => t.boardId === undefined && !t.missing && t.size <= BUFFER_MAX_BYTES && !this.buffers.has(this.bufferKey(t)))
    const worker = async (): Promise<void> => {
      for (let t = queue.shift(); t; t = queue.shift()) await this.load(t).catch(() => {})
    }
    await Promise.all([worker(), worker(), worker()])
  }

  // ---- playback --------------------------------------------------------------

  private voicesFor(tileId: string, output: Output): Voice[] {
    return [...this.voices].filter((v) => v.tileId === tileId && v.output === output && !v.ending)
  }

  private clicks: ClickSettings = DEFAULT_SETTINGS.clicks

  setClicks(clicks: ClickSettings): void {
    this.clicks = clicks
  }

  /**
   * A click on a tile. A normal click ('default') plays, or if the sound is
   * already playing, does the tile's second-click behaviour. Modifier clicks
   * pass another mode: stop and fadeOut only act on a playing sound.
   */
  async trigger(tileId: string, boardId: string, output: Output = 'main', mode: ClickMode = 'default'): Promise<void> {
    const tile = this.tiles[tileId]
    const action = tile && audioAction(tile)
    if (!tile || !action || this.starting.has(`${tileId}|${output}`)) return
    const active = this.voicesFor(tileId, output)

    if (mode === 'stop' || mode === 'fadeOut') {
      active.forEach((v) => v.fadeOut(mode === 'stop' ? DECLICK_MS : action.fadeOutMs))
      return this.changed()
    }
    if (mode === 'none' || mode === 'edit' || mode === 'preview') return

    if (active.length) {
      const behaviour = mode === 'default' ? effectiveSecondClick(tile, this.clicks) : mode
      switch (behaviour) {
        case 'restart':
          active.forEach((v) => v.fadeOut(DECLICK_MS))
          break
        case 'pauseResume': {
          const anyPlaying = active.some((v) => !v.paused)
          active.forEach((v) => (anyPlaying ? v.pause() : v.resume()))
          this.changed()
          return
        }
        case 'stop':
          active.forEach((v) => v.fadeOut(DECLICK_MS))
          return this.changed()
        case 'fadeOut':
          active.forEach((v) => v.fadeOut(action.fadeOutMs))
          return this.changed()
        case 'overlap':
          break
      }
    }
    await this.start(tile, action, boardId, output)
  }

  /**
   * fromSec set: an audition from that point in the whole file, ignoring trim
   * and loop. With until, it stops there, with that end fade.
   */
  private async start(
    tile: Tile, action: AudioAction, boardId: string, output: Output,
    fromSec?: number, until?: { sec: number; endFadeMs: number }
  ): Promise<void> {
    const audition = fromSec !== undefined
    const bus = this.buses[output]
    const key = `${tile.id}|${output}`
    let buffer: AudioBuffer | null = null
    this.starting.add(key)
    try {
      if (bus.ctx.state === 'suspended') await bus.ctx.resume()
      if (tile.size <= BUFFER_MAX_BYTES) buffer = await this.load(tile)
    } catch (err) {
      return this.error(`Could not play "${tile.title}": ${String(err)}`)
    } finally {
      this.starting.delete(key)
    }
    const destination = output === 'main' ? this.boardGain(boardId) : bus.master
    const voice = new Voice(
      tile.id, output, bus.ctx, destination, this.gainFor(tile, action), audition ? false : action.loop, buffer, mediaUrl(tile.path),
      (() => {
        if (audition) return { start: 0, end: until?.sec ?? null, endFadeMs: until?.endFadeMs ?? 0 }
        const [start, end] = trimOf(action)
        return { start, end, endFadeMs: action.endFadeMs ?? 0 }
      })()
    )
    if (output === 'main' && !audition && drivesLights(tile, this.lightsSounds)) voice.tap(this.lightsBus)
    voice.onEnded = () => {
      this.voices.delete(voice)
      this.changed()
    }
    this.voices.add(voice)
    voice.start(audition ? DECLICK_MS : action.fadeInMs, fromSec)
    this.changed()
  }

  /**
   * Audition a tile from a point in the file on the cue output (headphones),
   * replacing any preview of it already playing. Used by the trim editors.
   */
  async previewFrom(tileId: string, fromSec: number, until?: { sec: number; endFadeMs: number }): Promise<void> {
    const tile = this.tiles[tileId]
    const action = tile && audioAction(tile)
    if (!tile || !action) return
    this.voicesFor(tileId, 'cue').forEach((v) => v.fadeOut(DECLICK_MS))
    await this.start(tile, action, '', 'cue', fromSec, until)
  }

  /** Where a preview is in the file right now (finer than the polled playback state); null when it isn't playing. */
  previewPosition(tileId: string): number | null {
    return this.voicesFor(tileId, 'cue')[0]?.positionSec ?? null
  }

  /** Where a tile is in its file on the room output (its newest voice); null when it isn't playing there. */
  mainPosition(tileId: string): number | null {
    const v = this.voicesFor(tileId, 'main').at(-1)
    return v ? v.positionSec : null
  }

  /** Now-playing controls act on the room output. */
  seek(tileId: string, sec: number): void {
    for (const v of this.voicesFor(tileId, 'main')) v.seek(sec)
    this.changed()
  }

  togglePause(tileId: string): void {
    const active = this.voicesFor(tileId, 'main')
    const anyPlaying = active.some((v) => !v.paused)
    active.forEach((v) => (anyPlaying ? v.pause() : v.resume()))
    this.changed()
  }

  stopTile(tileId: string): void {
    this.voicesFor(tileId, 'main').forEach((v) => v.fadeOut(DECLICK_MS))
    this.changed()
  }

  stopPreview(tileId: string): void {
    this.voicesFor(tileId, 'cue').forEach((v) => v.fadeOut(DECLICK_MS))
    this.changed()
  }

  /**
   * A waveform that can be read at any zoom. It holds the decoded audio, so
   * it isn't cached here: whoever shows it keeps it only while it's on screen.
   */
  async waveView(tile: Tile): Promise<WaveView> {
    return waveView(await this.decodeForAnalysis(tile))
  }

  private waveforms = new Map<string, Promise<{ peaks: number[]; durationSec: number }>>()

  /** Peak level per slice of the whole file, for drawing the trim editor. */
  waveform(tile: Tile, slices = 400): Promise<{ peaks: number[]; durationSec: number }> {
    const key = `${this.bufferKey(tile)}|${slices}`
    let p = this.waveforms.get(key)
    if (!p) {
      p = this.decodeForAnalysis(tile).then((buf) => {
        const per = Math.max(1, Math.floor(buf.length / slices))
        const peaks = new Array<number>(slices).fill(0)
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const data = buf.getChannelData(c)
          for (let i = 0; i < slices; i++) {
            let m = peaks[i]
            for (let j = i * per, end = Math.min(data.length, j + per); j < end; j++) {
              const a = Math.abs(data[j])
              if (a > m) m = a
            }
            peaks[i] = m
          }
        }
        return { peaks, durationSec: buf.duration }
      })
      p.catch(() => this.waveforms.delete(key))
      this.waveforms.set(key, p)
    }
    return p
  }

  /** Stop everything on both outputs. fadeMs = 0 cuts immediately (panic). */
  stopAll(fadeMs: number): void {
    for (const v of this.voices) v.fadeOut(Math.max(fadeMs, DECLICK_MS))
    this.changed()
  }

  get activeCount(): number {
    return [...this.voices].filter((v) => !v.ending).length
  }

  /** Per-tile playback summary for the UI and the remote. */
  playback(output: Output = 'main'): PlaybackState {
    const out: PlaybackState = {}
    for (const v of this.voices) {
      if (v.output !== output || v.ending) continue
      const dur = v.durationSec
      const pos = v.positionSec
      const entry = out[v.tileId] ?? { voices: 0, paused: true, progress: 0, durationSec: dur, positionSec: pos }
      entry.voices++
      entry.paused = entry.paused && v.paused
      entry.progress = dur ? Math.min(1, Math.max(0, (pos - v.regionStart) / dur)) : 0
      entry.durationSec = dur
      entry.positionSec = pos
      out[v.tileId] = entry
    }
    return out
  }
}
