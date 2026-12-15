import type { Fixture, FixtureChannel, IntegrationSettings, MusicLightsSettings, SoundFrame } from '@shared/types'
import type { DmxOutput } from './dmx'

/** Frames come every 20 ms; this long without one counts as silence. */
const STALE_MS = 250
const FRAME_MS = 20

/** Channels music mode drives; amber, UV, strobe and 'other' keep their fader values. */
const COLOR_ROLES = ['red', 'green', 'blue', 'white'] as const

/**
 * DMX music mode: turns the sound analysis (the same frames WLED Sound Sync
 * sends) into an overlay on the chosen fixtures. Brightness follows the level
 * or the beat; color stays as set, steps through a palette, or follows the
 * spectrum. Clearing the overlay returns every light to its fader values.
 */
export class MusicLights {
  private config: MusicLightsSettings | null = null
  private fixtures: Fixture[] = []
  private flashSafe = false
  private lastStep = 0
  private lastFrame = 0
  private timer: NodeJS.Timeout | null = null
  // Smoothed analysis, 0..1.
  private level = 0
  private beat = 0
  private bands = [0, 0, 0]
  private hue = [1, 1, 1]
  private step = 0
  // Beat detector state (bass energy statistics).
  private bassMean = 0
  private bassVar = 0
  private prevBass = 0
  private lastBeat = 0

  constructor(private readonly dmx: DmxOutput) {}

  configure(integrations: IntegrationSettings): void {
    this.config = integrations.music
    this.fixtures = integrations.dmx.fixtures ?? []
    this.flashSafe = !!integrations.flashSafe?.enabled
    if (this.running) {
      // A watchdog keeps the lights updating (decaying to the floor) if frames stop.
      if (!this.timer) this.timer = setInterval(() => this.watchdog(), 100)
    } else {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      this.dmx.clearOverlay()
    }
  }

  /** On, with at least one light, and DMX output turned on. */
  get running(): boolean {
    return !!this.config?.enabled && this.config.fixtureIds.length > 0 && this.dmx.enabled
  }

  frame(f: SoundFrame): void {
    if (!this.running || !this.config) return
    this.lastFrame = Date.now()
    this.update(f, this.config)
  }

  private watchdog(): void {
    if (!this.running || !this.config) return
    if (Date.now() - this.lastFrame < STALE_MS) return
    // No frames (nothing sending, or the window closed): let the lights settle to the floor.
    for (let i = 0; i < 5; i++) this.update(SILENCE, this.config)
  }

  private update(f: SoundFrame, c: MusicLightsSettings): void {
    const sens = Math.max(0.1, c.sensitivity)
    const unit = (v: number, full: number): number => Math.min(1, Math.max(0, (v / full) * sens))
    const avg = (from: number, to: number): number => {
      let sum = 0
      for (let i = from; i <= to; i++) sum += f.fft[i] ?? 0
      return sum / (to - from + 1)
    }

    // Level: fast attack, slower release, so it looks punchy without flicker.
    const raw = c.drive === 'bass' ? unit(avg(0, 2), 230) : unit(f.sampleSmth, 230)
    const target = Math.pow(raw, 1.4)
    this.level += (target - this.level) * (target > this.level ? 0.6 : 0.18)

    // Beat envelope: jumps to full on a beat, then decays (about 150 ms to half).
    if (this.detectBeat(avg(0, 2))) {
      this.beat = 1
      // Flash-safe: colors change at most every 2 s (and the output ramps between them).
      const now = Date.now()
      if (!this.flashSafe || now - this.lastStep >= 2000) {
        this.step++
        this.lastStep = now
      }
    } else this.beat *= Math.pow(0.5, FRAME_MS / 150)

    const spectrum = [unit(avg(0, 3), 220), unit(avg(4, 9), 170), unit(avg(10, 15), 120)]
    this.bands = this.bands.map((b, i) => b + (spectrum[i] - b) * (spectrum[i] > b ? 0.6 : 0.2))
    const top = Math.max(...this.bands)
    // Keep the last color through silence instead of fading to grey.
    // Squared, so the strongest band dominates and colors stay saturated.
    if (top > 0.03) this.hue = this.bands.map((v) => Math.pow(v / top, 2))

    const floor = Math.min(1, Math.max(0, c.floor / 100))
    const lift = (v: number): number => floor + (1 - floor) * v
    const palette = c.palette.length ? c.palette : ['#ffffff']

    const overlay = new Map<number, number>()
    const chosen = this.fixtures.filter((fx) => c.fixtureIds.includes(fx.id))
    chosen.forEach((fx, n) => {
      const ch = (role: FixtureChannel): number => fx.channels.indexOf(role)
      const hasDimmer = ch('dimmer') >= 0
      const hasColor = COLOR_ROLES.some((r) => ch(r) >= 0)
      const put = (role: FixtureChannel, v: number): void => {
        fx.channels.forEach((r, i) => {
          if (r === role) overlay.set(fx.address + i, v)
        })
      }

      if (!hasColor) {
        // Washes: brightness only.
        if (hasDimmer) put('dimmer', 255 * lift(c.style === 'pulse' ? this.beat : this.level))
        return
      }

      // The color to show, as RGBW values 0..255 at full brightness.
      let color: Record<'red' | 'green' | 'blue' | 'white', number>
      let brightness: number
      if (c.style === 'spectrum') {
        // Hue from the balance of the bands, brightness from the loudest one.
        const [r, g, b] = this.hue
        color = rgbw(fx, Math.round(255 * r), Math.round(255 * g), Math.round(255 * b))
        brightness = lift(Math.max(...this.bands))
      } else if (c.style === 'step') {
        color = rgbw(fx, ...hexRgb(palette[(this.step + n) % palette.length]))
        brightness = lift(this.level)
      } else {
        // follow / pulse: the color set on the faders (or a scene); black lights take the first palette color.
        const base = {
          red: this.baseOf(fx, 'red'),
          green: this.baseOf(fx, 'green'),
          blue: this.baseOf(fx, 'blue'),
          white: this.baseOf(fx, 'white')
        }
        color = base.red + base.green + base.blue + base.white > 0 ? base : rgbw(fx, ...hexRgb(palette[0]))
        brightness = lift(c.style === 'pulse' ? this.beat : this.level)
      }

      if (hasDimmer) {
        put('dimmer', 255 * brightness)
        for (const role of COLOR_ROLES) put(role, color[role])
      } else {
        for (const role of COLOR_ROLES) put(role, color[role] * brightness)
      }
    })
    this.dmx.setOverlay(overlay)
  }

  /**
   * A kick: bass rising clearly above its recent level, measured against how
   * much it usually varies, so a steady loud groove still gives beats. (The
   * WLED frame's own peak flag compares to a slow average and misses those.)
   */
  private detectBeat(bass: number): boolean {
    const now = Date.now()
    const std = Math.sqrt(this.bassVar)
    const rising = bass - this.prevBass
    const beat = bass > 40 && rising > 2 && bass > this.bassMean + Math.max(6, 0.9 * std) && now - this.lastBeat > 250
    if (beat) this.lastBeat = now
    // About a second of history.
    const d = bass - this.bassMean
    this.bassMean += d * 0.04
    this.bassVar += (d * d - this.bassVar) * 0.04
    this.prevBass = bass
    return beat
  }

  private baseOf(fx: Fixture, role: FixtureChannel): number {
    const i = fx.channels.indexOf(role)
    return i < 0 ? 0 : this.dmx.base(fx.address + i)
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

const SILENCE: SoundFrame = { sampleRaw: 0, sampleSmth: 0, peak: false, fft: new Array(16).fill(0), magnitude: 0, majorPeakHz: 1 }

function hexRgb(hex: string): [number, number, number] {
  const n = (i: number): number => parseInt(hex.slice(i, i + 2), 16) || 0
  return [n(1), n(3), n(5)]
}

/** RGB to the fixture's channels: RGBW lights take the shared white part on W. */
function rgbw(fx: Fixture, r: number, g: number, b: number): Record<'red' | 'green' | 'blue' | 'white', number> {
  const hasWhite = fx.channels.includes('white')
  const hasRgb = fx.channels.includes('red') || fx.channels.includes('green') || fx.channels.includes('blue')
  if (hasWhite && hasRgb) {
    const w = Math.min(r, g, b)
    return { red: r - w, green: g - w, blue: b - w, white: w }
  }
  return { red: r, green: g, blue: b, white: hasWhite ? Math.max(r, g, b) : 0 }
}
