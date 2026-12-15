import { randomBytes } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import type { FlashSafeSettings, IntegrationSettings } from '@shared/types'

type DmxConfig = IntegrationSettings['dmx']

const ARTNET_PORT = 6454
const SACN_PORT = 5568
const FRAME_MS = 25 // 40 fps while fading
const KEEPALIVE_MS = 1000 // receivers drop a source that goes quiet

interface Fade {
  from: number
  to: number
  start: number
  ms: number
}

/**
 * One DMX universe sent over the network as Art-Net or sACN (E1.31). Keeps
 * the current value of all 512 channels and resends them, so lights hold
 * their state and fades run smoothly.
 */
export class DmxOutput {
  private socket: Socket | null = null
  private ready = false
  private timer: NodeJS.Timeout | null = null
  private config: DmxConfig | null = null
  private readonly values = new Uint8Array(512)
  /**
   * Values that win over `values` on the wire (music mode). The base values
   * underneath stay untouched, so faders and scenes still edit them and they
   * come back when the overlay is cleared.
   */
  private overlay = new Map<number, number>()
  private readonly out = new Uint8Array(512)
  /** What was last sent; in flash-safe mode it moves toward the target at a limited rate. */
  private readonly sent = new Float32Array(512)
  private readonly sentBytes = new Uint8Array(512)
  private safe: FlashSafeSettings = { enabled: false, rampMs: 1000 }
  private readonly fades = new Map<number, Fade>()
  private readonly cid = randomBytes(16)
  private sequence = 0
  private dirty = true
  private lastSend = 0
  /** Highest channel number set since start, for scene capture. */
  private highest = 0

  constructor(private readonly onError: (msg: string) => void) {}

  configure(config: DmxConfig): void {
    const same = this.config && JSON.stringify(this.config) === JSON.stringify(config)
    this.config = config
    if (!config.enabled) return this.close()
    if (same && this.socket) return
    this.close()
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    socket.on('error', (err) => this.onError(`DMX: ${err.message}`))
    socket.bind(() => {
      socket.setBroadcast(true)
      this.ready = true
      this.dirty = true
    })
    this.socket = socket
    this.timer = setInterval(() => this.tick(), FRAME_MS)
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.socket?.close()
    this.socket = null
    this.ready = false
  }

  get enabled(): boolean {
    return !!this.config?.enabled
  }

  /**
   * Every channel from 1 up to the highest one ever set, zeros included, so
   * recalling a captured scene turns off what was off as well.
   */
  snapshot(minChannels = 0): { channel: number; value: number }[] {
    const length = Math.min(512, Math.max(this.highest, minChannels))
    return Array.from({ length }, (_, i) => ({ channel: i + 1, value: this.fades.get(i)?.to ?? this.values[i] }))
  }

  /** All 512 values as they are this moment (mid-fade included), for the live faders. */
  current(): number[] {
    return Array.from(this.values)
  }

  /** All 512 values as they go out: music overlay, flash-safe limits and ramps included. */
  output(): number[] {
    return Array.from(this.sentBytes)
  }

  setFlashSafe(safe: FlashSafeSettings): void {
    this.safe = safe
    this.dirty = true
  }

  /** Base value (0-255) of a 1-based channel, as faders and scenes left it. */
  base(channel: number): number {
    return this.values[channel - 1] ?? 0
  }

  /** Replace the overlay: these channels (1-based) send these values until cleared. */
  setOverlay(channels: Map<number, number>): void {
    const next = new Map<number, number>()
    for (const [ch, v] of channels) if (ch >= 1 && ch <= 512) next.set(ch - 1, Math.max(0, Math.min(255, Math.round(v))))
    this.overlay = next
    this.dirty = true
  }

  clearOverlay(): void {
    if (!this.overlay.size) return
    this.overlay = new Map()
    this.dirty = true
  }

  /** The target output: base values with the overlay on top; strobes held off in flash-safe mode. */
  private wire(): Uint8Array {
    this.out.set(this.values)
    for (const [i, v] of this.overlay) this.out[i] = v
    if (this.safe.enabled) {
      for (const f of this.config?.fixtures ?? []) {
        f.channels.forEach((role, k) => {
          const i = f.address + k - 1
          if (role === 'strobe' && i >= 0 && i < 512) this.out[i] = 0
        })
      }
    }
    return this.out
  }

  /**
   * Move what's sent toward the target. Normally that's a jump; in flash-safe
   * mode no channel moves more than a full swing per rampMs, whatever asked
   * for the change (faders, scenes, cues, music). Returns true if anything moved.
   */
  private advance(): boolean {
    const target = this.wire()
    const step = this.safe.enabled ? (255 * FRAME_MS) / Math.max(200, this.safe.rampMs) : 256
    let moved = false
    for (let i = 0; i < 512; i++) {
      const d = target[i] - this.sent[i]
      if (d === 0) continue
      this.sent[i] = Math.abs(d) <= step ? target[i] : this.sent[i] + Math.sign(d) * step
      const b = Math.round(this.sent[i])
      if (b !== this.sentBytes[i]) moved = true
      this.sentBytes[i] = b
    }
    return moved
  }

  /** Set channels (1-based) to values (0-255), fading over fadeMs. */
  set(channels: { channel: number; value: number }[], fadeMs: number): void {
    const now = Date.now()
    for (const { channel, value } of channels) {
      const i = Math.round(channel) - 1
      if (i < 0 || i >= 512) continue
      const v = Math.max(0, Math.min(255, Math.round(value)))
      this.highest = Math.max(this.highest, i + 1)
      if (fadeMs > 0) this.fades.set(i, { from: this.values[i], to: v, start: now, ms: fadeMs })
      else {
        this.fades.delete(i)
        this.values[i] = v
      }
    }
    this.dirty = true
  }

  private tick(): void {
    const now = Date.now()
    for (const [i, f] of this.fades) {
      const t = Math.min(1, (now - f.start) / f.ms)
      this.values[i] = Math.round(f.from + (f.to - f.from) * t)
      if (t >= 1) this.fades.delete(i)
      this.dirty = true
    }
    if (this.advance()) this.dirty = true
    if (!this.ready || !this.socket || !this.config) return
    if (!this.dirty && now - this.lastSend < KEEPALIVE_MS) return
    this.dirty = false
    this.lastSend = now
    this.sequence = (this.sequence % 255) + 1
    const { protocol, host, universe } = this.config
    if (protocol === 'artnet') {
      this.socket.send(this.artnet(universe), ARTNET_PORT, host || '255.255.255.255')
    } else {
      const target = host || `239.255.${(universe >> 8) & 0xff}.${universe & 0xff}`
      this.socket.send(this.sacn(universe), SACN_PORT, target)
    }
  }

  private artnet(universe: number): Buffer {
    const b = Buffer.alloc(18 + 512)
    b.write('Art-Net\0', 0, 'ascii')
    b.writeUInt16LE(0x5000, 8) // OpDmx
    b.writeUInt16BE(14, 10) // protocol version
    b[12] = this.sequence
    b[13] = 0 // physical port
    b.writeUInt16LE(universe & 0x7fff, 14) // SubUni + Net
    b.writeUInt16BE(512, 16)
    Buffer.from(this.sentBytes).copy(b, 18)
    return b
  }

  /** E1.31 data packet: root layer, framing layer, DMP layer. */
  private sacn(universe: number): Buffer {
    const b = Buffer.alloc(638)
    b.writeUInt16BE(0x0010, 0) // preamble size
    b.writeUInt16BE(0x0000, 2) // postamble size
    Buffer.from([0x41, 0x53, 0x43, 0x2d, 0x45, 0x31, 0x2e, 0x31, 0x37, 0, 0, 0]).copy(b, 4)
    b.writeUInt16BE(0x7000 | (638 - 16), 16)
    b.writeUInt32BE(0x00000004, 18) // VECTOR_ROOT_E131_DATA
    this.cid.copy(b, 22)
    b.writeUInt16BE(0x7000 | (638 - 38), 38)
    b.writeUInt32BE(0x00000002, 40) // VECTOR_E131_DATA_PACKET
    b.write('Control Center', 44, 'utf8') // source name, 64 bytes, null padded
    b[108] = 100 // priority
    b.writeUInt16BE(0, 109) // sync address
    b[111] = this.sequence
    b[112] = 0 // options
    b.writeUInt16BE(universe, 113)
    b.writeUInt16BE(0x7000 | (638 - 115), 115)
    b[117] = 0x02 // VECTOR_DMP_SET_PROPERTY
    b[118] = 0xa1 // address & data type
    b.writeUInt16BE(0x0000, 119) // first property address
    b.writeUInt16BE(0x0001, 121) // address increment
    b.writeUInt16BE(513, 123) // property value count: start code + 512
    b[125] = 0x00 // DMX start code
    Buffer.from(this.sentBytes).copy(b, 126)
    return b
  }
}
