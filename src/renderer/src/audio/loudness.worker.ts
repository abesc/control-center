import { computePeaks, findSoundStart, measureLoudness } from './loudness'

// Measures loudness off the UI thread so playback and the board stay smooth.
// Gets the whole file: where the sound starts is found in all of it, the rest in the trimmed part.
self.onmessage = (e: MessageEvent<{ id: number; channels: Float32Array[]; sampleRate: number; from: number; to: number }>) => {
  const { id, channels, sampleRate, from, to } = e.data
  const part = channels.map((c) => c.subarray(from, Math.max(from, to)))
  self.postMessage({ id, ...measureLoudness(part, sampleRate), wave: computePeaks(part), startSec: findSoundStart(channels, sampleRate) })
}
