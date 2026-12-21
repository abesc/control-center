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
  /** Fire: heat per pixel along each strip or wall column, 0..1. */
  private readonly heat = new Map<string, Float32Array>()
  /** Rain: falling drops per device, as [column, position from the top, speed, color]. */
  private readonly drops = new Map<string, number[][]>()
  private strobeFlash = 0
  private lastBeats = 0

  reset(): void {
    this.sparkles.clear()
    this.peaks.clear()
    this.heat.clear()
    this.drops.clear()
  }

  render(e: PixelEffect, devices: PixelDevice[], tMs: number, dt: number, sound: SoundFollower): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>()
    const colors = e.colors.map(hexRgb)
    const t = tMs / 1000
    const env = e.style === 'vu' || e.react === 'off' ? 1 : e.react === 'level' ? 0.12 + 0.88 * sound.level : 0.15 + 0.85 * sound.beat
    const bright = (e.brightness / 100) * env
    const newBeats = sound.beats - this.lastBeats
    this.lastBeats = sound.beats
    this.strobeFlash = newBeats > 0 ? 1 : Math.max(0, this.strobeFlash - dt / 60)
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

      /** Every pixel, with its column (or LED) and its row from the top (0 on strips). */
      const each = (f: (i: number, x: number, y: number) => void): void => {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f(y * w + x, x, y)
      }
      /** A palette color around the cycle (the last blends back into the first). */
      const cyclic = (k: number): Rgb => {
        const x = mod(k, 1) * colors.length
        const i = Math.floor(x)
        return mix(colors[i % colors.length], colors[(i + 1) % colors.length], x - i)
      }

      switch (e.style) {
        case 'breathe': {
          // Slow in and out; each breath in the next color.
          const period = 4 / e.speed
          const phase = t / period + eased
          const k = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase)
          const c = colors[mod(Math.floor(phase), colors.length)]
          columns(() => [c, 0.08 + 0.92 * k * k])
          break
        }
        case 'gradient': {
          // The colors spread along the path, drifting slowly.
          const shift = t * e.speed * 0.04 + eased * 0.1
          columns((pos) => [cyclic(pos / Math.max(1, total) + shift), 1])
          break
        }
        case 'wave': {
          // Smooth bright and dark bands rolling along, each crest in the next color.
          const length = Math.max(8, total / 3)
          const phase = t * e.speed * 0.8 + eased * 0.5
          columns((pos) => {
            const u = pos / length - phase
            return [colors[mod(Math.floor(u + 0.5), colors.length)], Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * u), 2)]
          })
          break
        }
        case 'scanner': {
          // One light sweeping back and forth along the path, with a short tail; each sweep in the next color.
          const pass = Math.max(0.4, total / (50 * e.speed))
          const u = t / pass + eased
          const sweep = Math.floor(u)
          const f = u - sweep
          const head = (sweep % 2 === 0 ? f : 1 - f) * (total - 1)
          const tail = Math.max(3, total * 0.08)
          const c = colors[mod(sweep, colors.length)]
          columns((pos) => {
            const d = Math.abs(pos - head)
            return [c, d < tail ? Math.pow(1 - d / tail, 2) : 0]
          })
          break
        }
        case 'comet': {
          // A bright head with a long fading tail, running the whole path; each lap in the next color.
          const lap = Math.max(0.5, (total * 1.4) / (60 * e.speed))
          const u = t / lap + eased * 0.25
          const head = (u - Math.floor(u)) * total * 1.4
          const tail = total * 0.4
          const c = colors[mod(Math.floor(u), colors.length)]
          columns((pos) => {
            const d = head - pos
            return [c, d >= 0 && d < tail ? Math.pow(1 - d / tail, 2.5) : 0]
          })
          break
        }
        case 'twinkle': {
          // Gentle stars fading in and out over a dim glow of the first color.
          let st = this.sparkles.get(p.d.id)
          if (!st || st.val.length !== n) {
            st = { val: new Float32Array(n), col: new Uint8Array(n) }
            for (let i = 0; i < n; i++) st.val[i] = Math.random() * 2
            for (let i = 0; i < n; i++) st.col[i] = Math.floor(Math.random() * colors.length)
            this.sparkles.set(p.d.id, st)
          }
          // val runs 0..2: up to 1 is fading in, then fading out; parked above 2 until it's picked again.
          const rate = (dt / 1000) * 0.9 * e.speed
          const chance = ((0.12 * e.speed * dt) / 1000) * (e.react === 'level' ? 0.3 + 3 * sound.level : 1)
          for (let i = 0; i < n; i++) {
            if (st.val[i] >= 2) {
              if (Math.random() < chance + (e.react === 'beat' && newBeats > 0 ? 0.05 : 0)) {
                st.val[i] = 0
                st.col[i] = Math.floor(Math.random() * colors.length)
              }
            } else st.val[i] = Math.min(2, st.val[i] + rate)
            const v = st.val[i] >= 2 ? 0 : st.val[i] <= 1 ? st.val[i] : 2 - st.val[i]
            const c = mix(colors[0], colors[st.col[i] % colors.length], v)
            put(i, c, 0.06 + 0.94 * v * v)
          }
          break
        }
        case 'rain': {
          // Drops falling: down each wall column, down each standing strip, with short trails.
          let ds = this.drops.get(p.d.id)
          if (!ds) {
            ds = []
            this.drops.set(p.d.id, ds)
          }
          const tall = h > 1 ? h : n
          const lanes = h > 1 ? w : 1
          const spawn = (((h > 1 ? lanes * 0.6 : 2.5) * e.speed * dt) / 1000) * (e.react === 'level' ? 0.3 + 3 * sound.level : 1) + (e.react === 'beat' && newBeats > 0 ? lanes * 0.3 : 0)
          for (let k = spawn; k > 0; k--) if (Math.random() < Math.min(1, k)) ds.push([Math.floor(Math.random() * lanes), -1, (0.6 + Math.random() * 0.8) * tall * 0.9 * e.speed, Math.floor(Math.random() * colors.length)])
          const trail = Math.max(2, tall * 0.25)
          for (const d of ds) d[1] += (d[2] * dt) / 1000
          this.drops.set(p.d.id, (ds = ds.filter((d) => d[1] - trail < tall)))
          const level = new Float32Array(n)
          const col = new Uint8Array(n)
          for (const d of ds) {
            for (let k = 0; k < trail; k++) {
              const fromTop = Math.floor(d[1]) - k
              if (fromTop < 0 || fromTop >= tall) continue
              const i = h > 1 ? fromTop * w + d[0] : p.reversed ? fromTop : n - 1 - fromTop
              const v = Math.pow(1 - k / trail, 1.5)
              if (v > level[i]) {
                level[i] = v
                col[i] = d[3]
              }
            }
          }
          for (let i = 0; i < n; i++) put(i, colors[col[i] % colors.length], level[i])
          break
        }
        case 'fire': {
          // Flames rising: a heat simulation up each strip and each wall column (Fire2012-style), in fire colors.
          const rows = h > 1 ? h : n
          const lanes = h > 1 ? w : 1
          let hs = this.heat.get(p.d.id)
          if (!hs || hs.length !== rows * lanes) {
            hs = new Float32Array(rows * lanes)
            this.heat.set(p.d.id, hs)
          }
          const steps = Math.max(1, Math.round((dt / 16) * e.speed))
          const sparkMore = e.react === 'level' ? 0.4 + 1.6 * sound.level : e.react === 'beat' ? 0.5 + sound.beat : 1
          for (let s = 0; s < steps; s++) {
            for (let lane = 0; lane < lanes; lane++) {
              const base = lane * rows
              // Cool every cell a little; taller fires cool less per cell.
              for (let r = 0; r < rows; r++) hs[base + r] = Math.max(0, hs[base + r] - Math.random() * (2.2 / rows + 0.02))
              // Heat drifts up and spreads.
              for (let r = rows - 1; r >= 2; r--) hs[base + r] = (hs[base + r - 1] + hs[base + r - 2] * 2) / 3
              // New sparks near the bottom.
              if (Math.random() < 0.5 * sparkMore) {
                const r = Math.floor(Math.random() * Math.min(3, rows))
                hs[base + r] = Math.min(1, hs[base + r] + 0.6 + Math.random() * 0.4)
              }
            }
          }
          const heatColor = (v: number): Rgb => (v < 0.33 ? [v * 3 * 255, 0, 0] : v < 0.66 ? [255, (v - 0.33) * 3 * 200, 0] : [255, 200 + (v - 0.66) * 3 * 55, (v - 0.66) * 3 * 180])
          each((i, x, y) => {
            const lane = h > 1 ? x : 0
            const r = h > 1 ? h - 1 - y : p.reversed ? n - 1 - i : i
            put(i, heatColor(hs![lane * rows + r]), 1)
          })
          break
        }
        case 'strobe': {
          // Short flashes, about 8 a second (or one on each beat). Flash-safe turns them into a slow glow.
          const on = e.react === 'beat' ? this.strobeFlash > 0 : mod(t * 8 * e.speed, 1) < 0.25
          const c = colors[mod(Math.floor(t * 8 * e.speed) + beats, colors.length)]
          columns(() => [c, on ? 1 / Math.max(0.15, env) : 0])
          break
        }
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
