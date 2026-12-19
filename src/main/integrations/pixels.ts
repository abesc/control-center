import { createSocket, type Socket } from 'node:dgram'
import { type PixelStatus, type WledDevice, pixelCount } from '@shared/types'

/**
 * Streams pixel frames to WLED devices over DDP (UDP, port 4048), and keeps an
 * eye on each device's /json/info.
 *
 * Frames are drawn in the desktop renderer (lib/pixels), which sends one only
 * when the picture changes, or once a second while it holds still, so WLED's
 * realtime timeout (~2.5 s) doesn't hand the strip back. When nothing is drawn
 * the renderer sends nothing, and `release()` hands the device back at once.
 *
 * Packet layout from WLED's wled00/e131.cpp handleDDPPacket and
 * src/dependencies/e131/ESPAsyncE131.h.
 */

const DDP_HEADER_LEN = 10
/** 480 RGB pixels: what WLED itself sends per packet. */
export const DDP_MAX_DATA = 1440
const DDP_FLAGS_VER1 = 0x40
const DDP_FLAGS_PUSH = 0x01
const DDP_TYPE_RGB24 = 0x0b
const DDP_ID_DISPLAY = 1

const STATUS_EVERY_MS = 4000
const STREAMING_FOR_MS = 2000

/** One frame as DDP packets: increasing byte offsets, push on the last one so WLED draws the whole frame at once. */
export function ddpPackets(rgb: Uint8Array, sequence: number): Buffer[] {
  const packets: Buffer[] = []
  for (let offset = 0; offset < rgb.length; offset += DDP_MAX_DATA) {
    const data = rgb.subarray(offset, offset + DDP_MAX_DATA)
    const last = offset + DDP_MAX_DATA >= rgb.length
    const p = Buffer.alloc(DDP_HEADER_LEN + data.length)
    p[0] = DDP_FLAGS_VER1 | (last ? DDP_FLAGS_PUSH : 0)
    p[1] = sequence & 0x0f
    p[2] = DDP_TYPE_RGB24
    p[3] = DDP_ID_DISPLAY
    p.writeUInt32BE(offset, 4)
    p.writeUInt16BE(data.length, 8)
    p.set(data, DDP_HEADER_LEN)
    packets.push(p)
  }
  return packets
}

/** The device's IP or name, without any :port meant for its web page. */
function udpHost(host: string): string {
  return host.trim().replace(/^\[|\]$/g, '').replace(/:\d+$/, '')
}

export class PixelOutput {
  private socket: Socket | null = null
  private devices: WledDevice[] = []
  private simulate = false
  private sequence = 0
  private readonly lastFrame = new Map<string, number>()
  private readonly status = new Map<string, PixelStatus>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly onStatus: (status: Record<string, PixelStatus>) => void,
    private readonly onError: (msg: string) => void
  ) {}

  configure(devices: WledDevice[], simulate: boolean): void {
    this.devices = devices.filter((d) => d.pixels && d.host.trim())
    this.simulate = simulate
    for (const id of [...this.status.keys()]) if (!this.devices.some((d) => d.id === id)) this.status.delete(id)
    if (this.devices.length && !this.timer) {
      this.timer = setInterval(() => void this.check(), STATUS_EVERY_MS)
      void this.check()
    } else if (!this.devices.length && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** One frame per device, RGB in logical order. */
  frame(frames: Record<string, Uint8Array>): void {
    const now = Date.now()
    this.sequence = (this.sequence % 15) + 1 // 1-15; 0 means "no sequence" in DDP
    for (const [id, rgb] of Object.entries(frames)) {
      const device = this.devices.find((d) => d.id === id)
      if (!device?.pixels) continue
      const wasStreaming = this.isStreaming(id, now)
      this.lastFrame.set(id, now)
      if (!wasStreaming) this.publish()
      if (this.simulate) continue
      // Never send more pixels than the layout has, whatever arrived.
      const bytes = rgb.subarray(0, pixelCount(device.pixels) * 3)
      const socket = this.open()
      for (const p of ddpPackets(bytes, this.sequence)) socket.send(p, device.pixels.port || 4048, udpHost(device.host))
    }
  }

  /** Stop streaming and hand the devices straight back to their own presets and effects. */
  release(ids: string[]): void {
    for (const id of ids) this.lastFrame.delete(id)
    this.publish()
    if (this.simulate) return
    for (const device of this.devices.filter((d) => ids.includes(d.id))) {
      fetch(`http://${device.host}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ live: false }),
        signal: AbortSignal.timeout(2000)
      }).catch(() => {
        /* unreachable: its own realtime timeout hands it back anyway */
      })
    }
  }

  snapshot(): Record<string, PixelStatus> {
    const now = Date.now()
    const out: Record<string, PixelStatus> = {}
    for (const d of this.devices) {
      const s = this.status.get(d.id)
      out[d.id] = { reachable: null, live: false, ...s, streaming: this.isStreaming(d.id, now) }
    }
    return out
  }

  private isStreaming(id: string, now: number): boolean {
    return now - (this.lastFrame.get(id) ?? 0) < STREAMING_FOR_MS
  }

  private publish(): void {
    this.onStatus(this.snapshot())
  }

  private async check(): Promise<void> {
    await Promise.all(
      this.devices.map(async (d) => {
        try {
          const res = await fetch(`http://${d.host}/json/info`, { signal: AbortSignal.timeout(2500) })
          if (!res.ok) throw new Error(String(res.status))
          const info = (await res.json()) as { live?: boolean; ver?: string; leds?: { count?: number; matrix?: { w: number; h: number } } }
          this.status.set(d.id, { reachable: true, streaming: false, live: !!info.live, ledCount: info.leds?.count, matrix: info.leds?.matrix, version: info.ver })
        } catch {
          this.status.set(d.id, { reachable: false, streaming: false, live: false })
        }
      })
    )
    this.publish()
  }

  private open(): Socket {
    if (!this.socket) {
      this.socket = createSocket('udp4')
      this.socket.on('error', (err) => this.onError(`Pixels: ${err.message}`))
    }
    return this.socket
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.socket?.close()
    this.socket = null
  }
}
