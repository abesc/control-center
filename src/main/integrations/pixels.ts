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
 *
 * WLED doesn't gamma-correct streamed pixels by default ("Disable realtime gamma
 * correction" is on), so frames get gamma 2.2 here; the renderer and the preview
 * work in screen colors. WLED also scales streamed pixels by its own brightness,
 * so a device's brightness goes to full while streaming (dimming happens here)
 * and back to what it was when it's handed back.
 */

const DDP_HEADER_LEN = 10
/** 480 RGB pixels: what WLED itself sends per packet. */
export const DDP_MAX_DATA = 1440
const DDP_FLAGS_VER1 = 0x40
const DDP_FLAGS_PUSH = 0x01
const DDP_TYPE_RGB24 = 0x0b
const DDP_ID_DISPLAY = 1

/** Screen colors to LED levels: gamma 2.2, keeping any lit value lit. */
export const GAMMA = Uint8Array.from({ length: 256 }, (_, v) => (v === 0 ? 0 : Math.max(1, Math.round(255 * Math.pow(v / 255, 2.2)))))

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
  /** Each streaming device's own brightness, to give back. */
  private readonly savedBri = new Map<string, number>()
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
      if (!wasStreaming) void this.takeOver(device)
      // Never send more pixels than the layout has, whatever arrived.
      const bytes = rgb.slice(0, pixelCount(device.pixels) * 3)
      for (let i = 0; i < bytes.length; i++) bytes[i] = GAMMA[bytes[i]]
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
      const bri = this.savedBri.get(device.id)
      this.savedBri.delete(device.id)
      fetch(`http://${device.host}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bri !== undefined ? { live: false, bri } : { live: false }),
        signal: AbortSignal.timeout(2000)
      }).catch(() => {
        /* unreachable: its own realtime timeout hands it back anyway */
      })
    }
  }

  /** Full brightness on the device while streaming, remembering its own. */
  private async takeOver(device: WledDevice): Promise<void> {
    try {
      if (!this.savedBri.has(device.id)) {
        const res = await fetch(`http://${device.host}/json/state`, { signal: AbortSignal.timeout(2000) })
        const state = (await res.json()) as { bri?: number }
        if (typeof state.bri === 'number' && !this.savedBri.has(device.id)) this.savedBri.set(device.id, state.bri)
      }
      // Released meanwhile: leave it alone.
      if (!this.isStreaming(device.id, Date.now())) return
      await fetch(`http://${device.host}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bri: 255 }),
        signal: AbortSignal.timeout(2000)
      })
    } catch {
      /* unreachable: frames still go out, and the status shows it */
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
          const was = this.status.get(d.id)?.reachable
          this.status.set(d.id, { reachable: true, streaming: false, live: !!info.live, ledCount: info.leds?.count, matrix: info.leds?.matrix, version: info.ver })
          // Back after a dropout (maybe a restart, at its own brightness): full brightness again while streaming.
          if (was === false && !this.simulate && this.isStreaming(d.id, Date.now())) void this.takeOver(d)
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
