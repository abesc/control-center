import { computePeaks, measureLoudness } from './loudness'

// Measures loudness off the UI thread so playback and the board stay smooth.
self.onmessage = (e: MessageEvent<{ id: number; channels: Float32Array[]; sampleRate: number }>) => {
  const { id, channels, sampleRate } = e.data
  self.postMessage({ id, ...measureLoudness(channels, sampleRate), peaks: computePeaks(channels) })
}
