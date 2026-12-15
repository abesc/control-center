import type { DesktopApi } from '../../../preload/api'

/**
 * A fader sends dozens of messages a second. FineTune gets at most one per
 * app every SEND_MS, and the last position is always sent, so the volume ends
 * exactly where the fader stops.
 */
const SEND_MS = 80

const lanes = new Map<string, { lastSent: number; pending: number | null; timer: ReturnType<typeof setTimeout> | null }>()

export function sendAppVolume(api: DesktopApi, bundleId: string, percent: number): void {
  const lane = lanes.get(bundleId) ?? { lastSent: 0, pending: null, timer: null }
  lanes.set(bundleId, lane)
  const flush = (): void => {
    lane.timer = null
    if (lane.pending === null) return
    const v = lane.pending
    lane.pending = null
    lane.lastSent = performance.now()
    void api.setAppVolume(bundleId, v)
  }
  lane.pending = percent
  const wait = SEND_MS - (performance.now() - lane.lastSent)
  if (wait <= 0) flush()
  else if (!lane.timer) lane.timer = setTimeout(flush, wait)
}
