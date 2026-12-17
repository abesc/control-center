import { type AudioAction, type Tile, type TileLoudness, trimOf } from '@shared/types'
import type { AudioEngine } from './engine'

/** Larger files aren't measured: decoding them would take too much memory. */
const MAX_MEASURE_BYTES = 60 * 1024 * 1024

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, (r: { lufs: number | null; peakDb: number | null; wave: string }) => void>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./loudness.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => {
      pending.get(e.data.id)?.(e.data)
      pending.delete(e.data.id)
    }
  }
  return worker
}

function tileTrim(tile: Tile): [number, number | null] {
  return trimOf(tile.actions.find((a): a is AudioAction => a.type === 'audio'))
}

/** Unmeasured, changed on disk, or trimmed differently since it was measured. */
export function needsMeasuring(tile: Tile): boolean {
  if (tile.missing || tile.boardId !== undefined || !tile.actions.some((a) => a.type === 'audio')) return false
  const l = tile.loudness
  if (!l || l.mtimeMs !== tile.mtimeMs) return true
  // Measured by an older version that didn't record the length or the detailed waveform.
  if ((l.durationSec === undefined || l.wave === undefined) && !l.error) return true
  const [s, e] = tileTrim(tile)
  const [ms, me] = l.trim ?? [0, null]
  return Math.abs(s - ms) > 0.001 || e !== me
}

/** Decode a tile's file and measure its loudness in a worker. */
export async function measureTile(engine: AudioEngine, tile: Tile): Promise<TileLoudness> {
  if (tile.size > MAX_MEASURE_BYTES) {
    return { lufs: null, peakDb: null, mtimeMs: tile.mtimeMs, trim: tileTrim(tile), error: 'too large to measure' }
  }
  const trim = tileTrim(tile)
  try {
    const buffer = await engine.decodeForAnalysis(tile)
    // Measure only the trimmed part. slice() copies, which matters because the
    // originals may be the engine's cached playback buffer.
    const from = Math.min(buffer.length, Math.round(trim[0] * buffer.sampleRate))
    const to = trim[1] === null ? buffer.length : Math.min(buffer.length, Math.round(trim[1] * buffer.sampleRate))
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice(from, Math.max(from, to)))
    const id = nextId++
    const result = await new Promise<{ lufs: number | null; peakDb: number | null; wave: string }>((resolve) => {
      pending.set(id, resolve)
      getWorker().postMessage({ id, channels, sampleRate: buffer.sampleRate }, channels.map((c) => c.buffer))
    })
    return { lufs: result.lufs, peakDb: result.peakDb, wave: result.wave, mtimeMs: tile.mtimeMs, trim, durationSec: buffer.duration }
  } catch (err) {
    return { lufs: null, peakDb: null, mtimeMs: tile.mtimeMs, trim, error: String(err) }
  }
}
