import {
  type PixelEffect,
  type PixelEffectStyle,
  type PixelLayout,
  type SoundFrame,
  type WledDevice,
  DEFAULT_PIXEL_EFFECT,
  PIXEL_EFFECT_LABELS,
  pixelCount
} from '@shared/types'

type PixelDevice = WledDevice & { pixels: PixelLayout }

const STYLES = Object.keys(PIXEL_EFFECT_LABELS) as PixelEffectStyle[]
const HEX = /^#[0-9a-f]{6}$/i

/** An effect with every field present and in range, whatever sent it. */
export function normalizeEffect(e: Partial<PixelEffect> | null | undefined): PixelEffect {
  const d = DEFAULT_PIXEL_EFFECT
  const num = (v: unknown, lo: number, hi: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt)
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const colors = Array.isArray(e?.colors) ? e.colors.filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, 12) : []
  return {
    style: e?.style && STYLES.includes(e.style) ? e.style : d.style,
    colors: colors.length ? colors : ['#ffffff'],
    speed: num(e?.speed, 0.25, 4, d.speed),
    brightness: num(e?.brightness, 5, 100, d.brightness),
    react: e?.react === 'level' || e?.react === 'beat' ? e.react : 'off',
    deviceIds: ids(e?.deviceIds),
    reversed: ids(e?.reversed),
    span: typeof e?.span === 'boolean' ? e.span : d.span
  }
}

export function effectReacts(e: PixelEffect): boolean {
  return e.react !== 'off' || e.style === 'vu'
}

/** The devices an effect runs on, in path order. */
export function effectDevices<D extends WledDevice>(e: PixelEffect, devices: D[]): D[] {
  if (!e.deviceIds.length) return devices
  return e.deviceIds.map((id) => devices.find((d) => d.id === id)).filter((d): d is D => !!d)
}

/**
 * The show's audio, as effects use it: a level with fast attack and slow release,
 * a beat envelope and beat count (from bass rising above its recent spread, like
 * DMX music mode), and the 16 bands for the wall's spectrum.
 */
export class SoundFollower {
  /** Bass, 0..1: punchy, for brightness. */
  level = 0
  /** Overall loudness, 0..1 (-40..0 dB), for the strip meter. */
  volume = 0
  beat = 0
  /** Beats so far; flash-safe counts at most one every 2 s. */
  beats = 0
  /** Follows `beats` smoothly, for effects that glide on a beat. */
  beatsEased = 0
  readonly bands = new Array<number>(16).fill(0)
  private bassMean = 0
  private bassVar = 0
  private prevBass = 0
  private lastBeat = 0
  private lastStep = 0
  private lastFrame = 0

  frame(f: SoundFrame, flashSafe: boolean): void {
    const now = performance.now()
    const dt = Math.min(100, now - this.lastFrame || 20)
    this.lastFrame = now
    const bass = ((f.fft[0] ?? 0) + (f.fft[1] ?? 0) + (f.fft[2] ?? 0)) / 3
    const target = Math.pow(Math.min(1, bass / 230), 1.4)
    this.level += (target - this.level) * (target > this.level ? 0.6 : 0.18)
    // sampleSmth is -60..0 dB as 0..255; the meter shows the top 40 dB.
    const vol = Math.min(1, Math.max(0, ((f.sampleSmth / 255) * 60 - 20) / 40))
    this.volume += (vol - this.volume) * (vol > this.volume ? 0.5 : 0.12)
    if (this.detectBeat(bass, now)) {
      this.beat = 1
      if (!flashSafe || now - this.lastStep >= 2000) {
        this.beats++
        this.lastStep = now
      }
    } else this.beat *= Math.pow(0.5, dt / 150)
    this.beatsEased += (this.beats - this.beatsEased) * Math.min(1, dt / 120)
    if (Math.abs(this.beats - this.beatsEased) < 0.001) this.beatsEased = this.beats
    for (let i = 0; i < 16; i++) {
      const v = Math.min(1, (f.fft[i] ?? 0) / (i < 4 ? 230 : i < 10 ? 190 : 150))
      this.bands[i] += (v - this.bands[i]) * (v > this.bands[i] ? 0.6 : 0.15)
    }
  }

  /** No frames are coming (nothing playing that drives the lights, or the analysis is off): settle to silence. */
  quiet(dt: number): void {
    if (performance.now() - this.lastFrame < 150) return
    const k = Math.pow(0.5, dt / 150)
    this.level *= k
    this.volume *= k
    this.beat *= k
    for (let i = 0; i < 16; i++) this.bands[i] *= k
    this.beatsEased = this.beats
  }

  private detectBeat(bass: number, now: number): boolean {
    const std = Math.sqrt(this.bassVar)
    const rising = bass - this.prevBass
    const beat = bass > 40 && rising > 2 && bass > this.bassMean + Math.max(6, 0.9 * std) && now - this.lastBeat > 250
    if (beat) this.lastBeat = now
    const d = bass - this.bassMean
    this.bassMean += d * 0.04
    this.bassVar += (d * d - this.bassVar) * 0.04
    this.prevBass = bass
    return beat
  }
}

type Rgb = [number, number, number]

export function hexRgb(hex: string): Rgb {
  const n = parseInt(hex.replace('#', ''), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function mix(a: Rgb, b: Rgb, k: number): Rgb {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

function hsv(h: number, s: number, v: number): Rgb {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q]
  ][((i % 6) + 6) % 6]
  return [r * 255, g * 255, b * 255]
}

const mod = (a: number, n: number): number => ((a % n) + n) % n

/** A color along the palette, 0..1 from the first to the last. */
function gradient(colors: Rgb[], k: number): Rgb {
  if (colors.length === 1) return colors[0]
  const x = Math.min(1, Math.max(0, k)) * (colors.length - 1)
  const i = Math.min(colors.length - 2, Math.floor(x))
  return mix(colors[i], colors[i + 1], x - i)
}

interface Place {
  d: PixelDevice
  /** Where the device starts along the path, and how long it is: LEDs for strips, columns for walls. */
  offset: number
  len: number
  reversed: boolean
}

/**
 * Draws one effect across its devices, at full brightness scaled by the effect's own
 * brightness and its music envelope. Keeps the state effects need between frames
 * (sparkles, meter peaks).
 */
export class EffectRenderer {
  private readonly sparkles = new Map<string, { val: Float32Array; col: Uint8Array }>()
  private readonly peaks = new Map<string, number[]>()
  private lastBeats = 0

  reset(): void {
    this.sparkles.clear()
    this.peaks.clear()
  }

  render(e: PixelEffect, devices: PixelDevice[], tMs: number, dt: number, sound: SoundFollower): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>()
    const colors = e.colors.map(hexRgb)
    const t = tMs / 1000
    const env = e.style === 'vu' || e.react === 'off' ? 1 : e.react === 'level' ? 0.12 + 0.88 * sound.level : 0.15 + 0.85 * sound.beat
    const bright = (e.brightness / 100) * env
    const newBeats = sound.beats - this.lastBeats
    this.lastBeats = sound.beats
    const beats = e.react === 'beat' ? sound.beats : 0
    const eased = e.react === 'beat' ? sound.beatsEased : 0

    let offset = 0
    const places: Place[] = devices.map((d) => {
      const len = d.pixels.width // LEDs on a strip, columns on a wall
      const p = { d, offset: e.span ? offset : 0, len, reversed: e.reversed.includes(d.id) }
      offset += len
      return p
    })
    for (const p of places) {
      const n = pixelCount(p.d.pixels)
      const buf = new Uint8Array(n * 3)
      const total = e.span ? offset : p.len
      const w = p.d.pixels.kind === 'matrix' ? p.d.pixels.width : n
      const h = p.d.pixels.kind === 'matrix' ? p.d.pixels.height : 1
      const put = (i: number, c: Rgb, k = 1): void => {
        const s = bright * k
        buf[i * 3] = Math.round(Math.min(255, c[0] * s))
        buf[i * 3 + 1] = Math.round(Math.min(255, c[1] * s))
        buf[i * 3 + 2] = Math.round(Math.min(255, c[2] * s))
      }
      /** Position along the path of column (or LED) x. */
      const along = (x: number): number => p.offset + (p.reversed ? p.len - 1 - x : x)
      /** One color per column: the same down a wall's column. */
      const columns = (color: (pos: number) => [Rgb, number]): void => {
        for (let x = 0; x < w; x++) {
          const [c, k] = color(along(x))
          for (let y = 0; y < h; y++) put(y * w + x, c, k)
        }
      }

      switch (e.style) {
        case 'solid': {
          const c = colors[mod(beats, colors.length)]
          columns(() => [c, 1])
          break
        }
        case 'fade': {
          const phase = t * e.speed * 0.33 + eased
          const i = Math.floor(phase)
          const f = phase - i
          const c = mix(colors[mod(i, colors.length)], colors[mod(i + 1, colors.length)], f * f * (3 - 2 * f))
          columns(() => [c, 1])
          break
        }
        case 'chase': {
          // Bands of each color, moving along the path; each has a bright head and a tail.
          const spacing = Math.max(6, Math.round(total / Math.max(2, colors.length * 2)))
          const head = t * e.speed * 40 + eased * spacing * 0.5
          const tail = spacing * 0.7
          columns((pos) => {
            const d = mod(head - pos, spacing)
            const band = Math.floor((head - pos) / spacing)
            return [colors[mod(band, colors.length)], d < tail ? Math.pow(1 - d / tail, 1.5) : 0]
          })
          break
        }
        case 'rainbow': {
          const shift = t * e.speed * 0.15 + eased * 0.1
          columns((pos) => [hsv(mod(pos / Math.max(1, total) + shift, 1), 1, 1), 1])
          break
        }
        case 'sparkle': {
          let s = this.sparkles.get(p.d.id)
          if (!s || s.val.length !== n) {
            s = { val: new Float32Array(n), col: new Uint8Array(n) }
            this.sparkles.set(p.d.id, s)
          }
          const decay = Math.exp(-dt / (300 / e.speed))
          // Each pixel lights about 0.5 times a second at normal speed; more with the music in level mode.
          const rate = 0.5 * e.speed * (e.react === 'level' ? 0.2 + 3 * sound.level : 1)
          const chance = (rate * dt) / 1000
          const burst = e.react === 'beat' && newBeats > 0 ? 0.08 : 0
          for (let i = 0; i < n; i++) {
            s.val[i] *= decay
            if (Math.random() < chance + burst) {
              s.val[i] = 1
              s.col[i] = Math.floor(Math.random() * colors.length)
            }
            put(i, colors[s.col[i] % colors.length], e.react === 'off' ? s.val[i] : s.val[i] / Math.max(0.15, env))
          }
          break
        }
        case 'vu': {
          if (p.d.pixels.kind === 'matrix') {
            // A spectrum: the 16 bands across the wall, low on the left (right when reversed).
            let peaks = this.peaks.get(p.d.id)
            if (!peaks || peaks.length !== w) peaks = new Array<number>(w).fill(0)
            for (let x = 0; x < w; x++) {
              const bx = p.reversed ? w - 1 - x : x
              const level = sound.bands[Math.min(15, Math.floor((bx * 16) / w))]
              const height = level * h
              peaks[x] = Math.max(height, peaks[x] - (dt / 1000) * h * 0.8)
              for (let y = 0; y < h; y++) {
                const fromBottom = h - 1 - y
                const c = gradient(colors, h > 1 ? fromBottom / (h - 1) : 0)
                const lit = fromBottom < height ? Math.min(1, height - fromBottom) : Math.floor(peaks[x]) === fromBottom && peaks[x] > 1 ? 0.6 : 0
                put(y * w + x, c, lit)
              }
            }
            this.peaks.set(p.d.id, peaks)
          } else {
            // A level meter filling from the first LED (from the far end when reversed), with a falling peak.
            const peaks = this.peaks.get(p.d.id) ?? [0]
            const height = sound.volume * n
            peaks[0] = Math.max(height, peaks[0] - (dt / 1000) * n * 0.6)
            this.peaks.set(p.d.id, peaks)
            for (let i = 0; i < n; i++) {
              const pos = p.reversed ? n - 1 - i : i
              const lit = pos < height ? Math.min(1, height - pos) : pos === Math.floor(peaks[0]) && peaks[0] > 1 ? 0.7 : 0
              put(i, gradient(colors, n > 1 ? pos / (n - 1) : 0), lit)
            }
          }
          break
        }
      }
      out.set(p.d.id, buf)
    }
    return out
  }
}
