// Integrated loudness (ITU-R BS.1770-4 / EBU R128) and sample peak of decoded audio.
// Pure functions with no DOM use, so this runs in a Web Worker and can be tested in Node.

/** One character per waveform point, so hundreds of points per tile stay small in the saved file and over the network. */
export const WAVE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export interface LoudnessResult {
  /** Integrated loudness in LUFS; null for silence. */
  lufs: number | null
  /** Highest sample, dBFS; null for silence. */
  peakDb: number | null
}

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** K-weighting stage 1: high shelf, +4 dB above ~1.5 kHz (head acoustics). */
function highShelf(fs: number): Biquad {
  const G = 4.0
  const Q = 1 / Math.SQRT2
  const fc = 1500
  const A = Math.pow(10, G / 40)
  const w0 = (2 * Math.PI * fc) / fs
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * Q)
  const sqA = 2 * Math.sqrt(A) * alpha
  const a0 = A + 1 - (A - 1) * cos + sqA
  return {
    b0: (A * (A + 1 + (A - 1) * cos + sqA)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - sqA)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - sqA) / a0
  }
}

/** K-weighting stage 2: high pass at ~38 Hz (the "RLB" curve). */
function highPass(fs: number): Biquad {
  const Q = 0.5
  const fc = 38
  const w0 = (2 * Math.PI * fc) / fs
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * Q)
  const a0 = 1 + alpha
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0
  }
}

const ABSOLUTE_GATE = -70
const RELATIVE_GATE = -10

/**
 * Measures integrated loudness with 400 ms blocks overlapping by 75%, an
 * absolute gate at -70 LUFS and a relative gate 10 LU below the ungated level.
 *
 * Mono files are measured as dual mono (+3 dB), because Control Center plays
 * them on both speakers, where they sound as loud as the same signal in stereo.
 */
export function measureLoudness(channels: Float32Array[], sampleRate: number): LoudnessResult {
  const step = Math.round(sampleRate * 0.1) // 100 ms
  const length = channels[0]?.length ?? 0
  if (!length) return { lufs: null, peakDb: null }

  // Per channel: K-weighted sum of squares for each 100 ms step.
  const steps = Math.ceil(length / step)
  const sums = channels.map(() => new Float64Array(steps))
  let peak = 0
  const s1 = highShelf(sampleRate)
  const s2 = highPass(sampleRate)

  channels.forEach((x, c) => {
    const out = sums[c]
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0 // stage 1 state
    let u1 = 0, u2 = 0, v1 = 0, v2 = 0 // stage 2 state
    for (let i = 0; i < length; i++) {
      const xi = x[i]
      const a = Math.abs(xi)
      if (a > peak) peak = a
      const y = s1.b0 * xi + s1.b1 * x1 + s1.b2 * x2 - s1.a1 * y1 - s1.a2 * y2
      x2 = x1
      x1 = xi
      y2 = y1
      y1 = y
      const v = s2.b0 * y + s2.b1 * u1 + s2.b2 * u2 - s2.a1 * v1 - s2.a2 * v2
      u2 = u1
      u1 = y
      v2 = v1
      v1 = v
      out[(i / step) | 0] += v * v
    }
  })

  // 400 ms blocks = 4 steps, moving 1 step at a time. A clip shorter than
  // one block is measured as a single block over its whole length.
  const blockSteps = 4
  const blocks: number[] = [] // channel-summed mean square per block
  const channelWeight = channels.length === 1 ? 2 : 1
  const addBlock = (from: number, to: number, samples: number): void => {
    let z = 0
    for (const s of sums) {
      let acc = 0
      for (let k = from; k < to; k++) acc += s[k]
      z += acc / samples
    }
    blocks.push(z * channelWeight)
  }
  if (steps < blockSteps) addBlock(0, steps, length)
  else for (let j = 0; j + blockSteps <= steps; j++) addBlock(j, j + blockSteps, step * blockSteps)

  const lufsOf = (z: number): number => -0.691 + 10 * Math.log10(z)
  const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length

  const aboveAbsolute = blocks.filter((z) => z > 0 && lufsOf(z) > ABSOLUTE_GATE)
  const peakDb = peak > 0 ? 20 * Math.log10(peak) : null
  if (!aboveAbsolute.length) return { lufs: null, peakDb }
  const relative = lufsOf(mean(aboveAbsolute)) + RELATIVE_GATE
  const gated = aboveAbsolute.filter((z) => lufsOf(z) > relative)
  return { lufs: lufsOf(mean(gated)), peakDb }
}

/** How far below the sound's loudest moment counts as silence. */
const START_BELOW_PEAK_DB = 40
/** Quieter than this always counts as silence (noise floor). */
const START_FLOOR_DB = -70
/** Left before the sound gets audible, so nothing of its attack is lost. */
const START_LEAD_SEC = 0.02

/**
 * Where a sound starts: the first 5 ms window within 40 dB of the file's loudest
 * window, less 20 ms. Matches how sounds were trimmed by hand (measured on 49 hand
 * trims of leading silence: they sat a median 7 ms, and mostly 0-25 ms, before
 * that point). Returns 0 for sounds that start at once, or are silent.
 */
export function findSoundStart(channels: Float32Array[], sampleRate: number): number {
  const length = channels[0]?.length ?? 0
  const win = Math.max(1, Math.round(sampleRate * 0.005))
  const count = Math.floor(length / win)
  if (!count) return 0
  const energy = new Float32Array(count)
  let peak = 0
  for (let w = 0; w < count; w++) {
    let sum = 0
    for (const ch of channels) for (let i = w * win, end = i + win; i < end; i++) sum += ch[i] * ch[i]
    energy[w] = sum / (win * channels.length)
    if (energy[w] > peak) peak = energy[w]
  }
  if (peak <= 0) return 0
  const threshold = Math.max(peak * Math.pow(10, -START_BELOW_PEAK_DB / 10), Math.pow(10, START_FLOOR_DB / 10))
  for (let w = 0; w < count; w++) {
    if (energy[w] >= threshold) {
      const start = (w * win) / sampleRate - START_LEAD_SEC
      return start > 0.01 ? Math.round(start * 1000) / 1000 : 0
    }
  }
  return 0
}

/**
 * A compact waveform for drawing on a tile: the loudest sample in each of
 * `count` equal slices, scaled 0-63 against the clip's own loudest moment so
 * quiet clips still show their shape.
 */
export function computePeaks(channels: Float32Array[], count = 240): string {
  const length = channels[0]?.length ?? 0
  if (!length) return ''
  const raw = new Array<number>(count).fill(0)
  const per = length / count
  for (const x of channels) {
    for (let b = 0; b < count; b++) {
      let m = raw[b]
      for (let i = Math.floor(b * per), end = Math.min(length, Math.floor((b + 1) * per)); i < end; i++) {
        const a = Math.abs(x[i])
        if (a > m) m = a
      }
      raw[b] = m
    }
  }
  const top = Math.max(...raw) || 1
  return raw.map((v) => WAVE_CHARS[Math.round((v / top) * 63)]).join('')
}
