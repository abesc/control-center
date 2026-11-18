import { randomBytes } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import type { IntegrationSettings } from '@shared/types'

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
  snapshot(): { channel: number; value: number }[] {
    return Array.from({ length: this.highest }, (_, i) => ({ channel: i + 1, value: this.fades.get(i)?.to ?? this.values[i] }))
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
    Buffer.from(this.values).copy(b, 18)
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
    Buffer.from(this.values).copy(b, 126)
    return b
  }
}
