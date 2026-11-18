import type { WledAction, WledDevice } from '@shared/types'
import { request } from './http'

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Sends a state change to a WLED controller over its JSON API. */
export async function runWled(device: WledDevice, action: WledAction): Promise<void> {
  const body: Record<string, unknown> = {}
  if (action.fadeMs > 0) body.tt = Math.round(action.fadeMs / 100) // transition, in 100 ms units
  switch (action.mode) {
    case 'preset':
      body.ps = action.preset
      break
    case 'color':
      // An object (not an array) for seg applies to every selected segment.
      Object.assign(body, {
        on: true,
        bri: action.brightness,
        seg: { col: [hexToRgb(action.color)], fx: action.effect }
      })
      break
    case 'on':
      body.on = true
      break
    case 'off':
      body.on = false
      break
    case 'toggle':
      body.on = 't'
      break
    case 'state':
      Object.assign(body, action.state ?? {})
      break
  }
  await request(
    `http://${device.host}/json/state`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    `WLED "${device.name}"`
  )
}

/** The device's current look (power, brightness, segments) for a scene. */
export async function captureWled(device: WledDevice): Promise<Record<string, unknown>> {
  const res = await request(`http://${device.host}/json/state`, {}, `WLED "${device.name}"`)
  const state = (await res.json()) as { on?: boolean; bri?: number; seg?: Record<string, unknown>[] }
  // Keep what defines the look; drop read-only and housekeeping fields.
  const seg = (state.seg ?? []).map((sg) => {
    const { id, start, stop, len, grp, spc, of, on, frz, bri, cct, col, fx, sx, ix, pal, c1, c2, c3, sel, rev, mi, o1, o2, o3, si, m12 } = sg as any
    return { id, start, stop, len, grp, spc, of, on, frz, bri, cct, col, fx, sx, ix, pal, c1, c2, c3, sel, rev, mi, o1, o2, o3, si, m12 }
  })
  return { on: state.on, bri: state.bri, seg }
}

/** Effect names; the index is the effect id. */
export async function wledEffects(device: WledDevice): Promise<string[]> {
  const res = await request(`http://${device.host}/json/effects`, {}, `WLED "${device.name}"`)
  return (await res.json()) as string[]
}
