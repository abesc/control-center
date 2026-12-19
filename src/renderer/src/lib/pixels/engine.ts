import { type FlashSafeSettings, type PixelLayout, type PixelTest, type WledDevice, pixelCount } from '@shared/types'
import { renderTest } from './patterns'

const FRAME_MS = 25 // 40 fps
/** Resend a still picture this often, well inside WLED's ~2.5 s realtime timeout. */
const KEEPALIVE_MS = 1000

export type PixelFrames = Map<string, Uint8Array>

export type { PixelTest }

/**
 * What the Pixels panel needs: the engine itself in the desktop window, or a
 * relay to it from the popped-out Lights window.
 */
export interface PixelControl {
  getTest(): PixelTest | null
  setTest(test: PixelTest | null): void
  handBackAll(): void
  onTest(cb: (test: PixelTest | null) => void): () => void
  subscribe(cb: (frames: PixelFrames) => void): () => void
  /** Each frame set holds every lit device (true for the engine), not only the ones that changed. */
  readonly complete: boolean
}

interface Sink {
  send(frames: Record<string, Uint8Array>): void
  release(ids: string[]): void
}

/**
 * Draws pixel frames in the desktop window and sends them to main, which
 * streams them to WLED. For now the only layer is a test pattern; lyrics and
 * effects will be layers too.
 *
 * Frames go out only when they change, or once a second while they hold still.
 * When nothing is drawn, nothing is sent, and the devices are handed back.
 * Flash-safe mode limits how fast any pixel can change (like DmxOutput), and
 * fades to dark before handing a device back.
 */
export class PixelEngine implements PixelControl {
  readonly complete = true
  private devices: (WledDevice & { pixels: PixelLayout })[] = []
  private safe: FlashSafeSettings = { enabled: false, rampMs: 1000 }
  private test: PixelTest | null = null
  private startedAt = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private lastTick = 0
  /** What's on each device now (after the brightness limit and flash-safe), 0-255 as floats. */
  private readonly shown = new Map<string, Float32Array>()
  private readonly sent = new Map<string, { bytes: Uint8Array; at: number }>()
  /** Devices fading out before they're handed back (flash-safe). */
  private readonly leaving = new Set<string>()
  private readonly listeners = new Set<(frames: PixelFrames) => void>()
  private testListeners = new Set<(test: PixelTest | null) => void>()

  constructor(private readonly sink: Sink) {}

  configure(devices: WledDevice[], safe: FlashSafeSettings): void {
    const next = devices.filter((d): d is WledDevice & { pixels: PixelLayout } => !!d.pixels)
    // A device whose layout changed size starts from dark.
    for (const d of next) {
      const s = this.shown.get(d.id)
      if (s && s.length !== pixelCount(d.pixels) * 3) this.shown.delete(d.id)
    }
    const gone = this.devices.filter((d) => !next.some((x) => x.id === d.id)).map((d) => d.id)
    this.devices = next
    this.safe = safe
    if (gone.length) this.handBack(gone)
    if (this.test?.deviceId && !next.some((d) => d.id === this.test!.deviceId)) this.setTest(null)
    this.schedule()
  }

  getTest(): PixelTest | null {
    return this.test
  }

  setTest(test: PixelTest | null): void {
    const before = this.targets()
    this.test = test
    this.startedAt = performance.now()
    const after = this.targets()
    for (const id of before) if (!after.includes(id)) this.leave(id)
    for (const id of after) this.leaving.delete(id)
    this.testListeners.forEach((f) => f(test))
    this.schedule()
  }

  /** Stop drawing and give every device back to WLED at once, whatever flash-safe says. */
  handBackAll(): void {
    this.test = null
    this.testListeners.forEach((f) => f(null))
    this.handBack(this.devices.map((d) => d.id))
    this.schedule()
  }

  /** Every frame drawn (40 fps while anything is active), for the preview. */
  subscribe(cb: (frames: PixelFrames) => void): () => void {
    this.listeners.add(cb)
    cb(this.frames())
    return () => this.listeners.delete(cb)
  }

  onTest(cb: (test: PixelTest | null) => void): () => void {
    this.testListeners.add(cb)
    return () => this.testListeners.delete(cb)
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private targets(): string[] {
    if (!this.test) return []
    return this.devices.filter((d) => this.test!.deviceId === null || d.id === this.test!.deviceId).map((d) => d.id)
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

  private tick(): void {
    const now = performance.now()
    const dt = Math.min(250, now - this.lastTick || FRAME_MS)
    this.lastTick = now
    // Flash-safe: a full swing takes at least rampMs, for every channel of every pixel.
    const step = this.safe.enabled ? (255 * dt) / Math.max(200, this.safe.rampMs) : 256
    const out: Record<string, Uint8Array> = {}
    const done: string[] = []
    const targets = this.targets()
    for (const d of this.devices) {
      const drawing = targets.includes(d.id)
      if (!drawing && !this.leaving.has(d.id)) continue
      const n = pixelCount(d.pixels) * 3
      const target = drawing && this.test ? renderTest(this.test.pattern, d.pixels, now - this.startedAt) : new Uint8Array(n)
      const cap = Math.min(100, Math.max(10, d.pixels.maxBrightness || 100)) / 100
      let shown = this.shown.get(d.id)
      if (!shown) {
        shown = new Float32Array(n)
        this.shown.set(d.id, shown)
      }
      let lit = false
      for (let i = 0; i < n; i++) {
        const want = target[i] * cap
        const diff = want - shown[i]
        shown[i] = Math.abs(diff) <= step ? want : shown[i] + Math.sign(diff) * step
        if (shown[i] >= 0.5) lit = true
      }
      const bytes = Uint8Array.from(shown, (v) => Math.round(v))
      const last = this.sent.get(d.id)
      if (!last || now - last.at >= KEEPALIVE_MS || !sameBytes(last.bytes, bytes)) {
        out[d.id] = bytes
        this.sent.set(d.id, { bytes, at: now })
      }
      if (!drawing && !lit) done.push(d.id)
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
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
