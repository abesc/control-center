import { createSocket, type Socket } from 'node:dgram'
import type { IntegrationSettings, SoundFrame } from '@shared/types'

const MULTICAST = '239.0.0.1'

/**
 * Sends WLED "UDP Sound Sync" V2 packets so WLED's audio-reactive effects
 * follow the audio Control Center is playing, with no microphone. Each WLED
 * needs the Audio Reactive usermod with Sync set to "Receive".
 *
 * Packet layout, from WLED's audio_reactive.cpp (packed, little-endian, 44 bytes):
 *   0  char[6]  header "00002"
 *   6  u8[2]    reserved
 *   8  f32      sampleRaw
 *   12 f32      sampleSmth
 *   16 u8       samplePeak
 *   17 u8       reserved
 *   18 u8[16]   fftResult (0..254)
 *   34 u16      reserved
 *   36 f32      FFT_Magnitude
 *   40 f32      FFT_MajorPeak (Hz, WLED clamps to 1..11025)
 */
export class SoundSync {
  private socket: Socket | null = null
  private config: IntegrationSettings['soundSync'] | null = null

  constructor(private readonly onError: (msg: string) => void) {}

  configure(config: IntegrationSettings['soundSync']): void {
    this.config = config
    if (!config.enabled) {
      this.socket?.close()
      this.socket = null
      return
    }
    if (this.socket) return
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    socket.on('error', (err) => this.onError(`WLED sound sync: ${err.message}`))
    socket.bind(() => socket.setMulticastTTL(1))
    this.socket = socket
  }

  get enabled(): boolean {
    return !!this.config?.enabled && !!this.socket
  }

  send(frame: SoundFrame): void {
    if (!this.socket || !this.config?.enabled) return
    this.socket.send(encodeSoundFrame(frame), this.config.port, this.config.host || MULTICAST)
  }

  close(): void {
    this.socket?.close()
    this.socket = null
  }
}

export function encodeSoundFrame(f: SoundFrame): Buffer {
  const b = Buffer.alloc(44)
  b.write('00002\0', 0, 'ascii')
  b.writeFloatLE(clamp(f.sampleRaw, 0, 255), 8)
  b.writeFloatLE(clamp(f.sampleSmth, 0, 255), 12)
  b[16] = f.peak ? 1 : 0
  for (let i = 0; i < 16; i++) b[18 + i] = Math.round(clamp(f.fft[i] ?? 0, 0, 254))
  b.writeFloatLE(Math.max(0, f.magnitude), 36)
  b.writeFloatLE(clamp(f.majorPeakHz, 1, 11025), 40)
  return b
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo
}
