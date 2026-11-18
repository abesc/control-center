import { Socket } from 'node:net'
import type { OutletDevice, SwitchState } from '@shared/types'
import { request } from './http'

/** Switches a smart outlet or relay on its local network API. No cloud account needed. */
export async function runOutlet(device: OutletDevice, state: SwitchState): Promise<void> {
  const what = `Outlet "${device.name}"`
  const ch = device.channel
  switch (device.kind) {
    case 'shelly-gen1':
      await request(`http://${device.host}/relay/${ch}?turn=${state}`, {}, what)
      return
    case 'shelly-gen2':
      await request(
        state === 'toggle'
          ? `http://${device.host}/rpc/Switch.Toggle?id=${ch}`
          : `http://${device.host}/rpc/Switch.Set?id=${ch}&on=${state === 'on'}`,
        {},
        what
      )
      return
    case 'tasmota': {
      const cmd = `Power${ch + 1} ${state === 'on' ? 'On' : state === 'off' ? 'Off' : 'Toggle'}`
      await request(`http://${device.host}/cm?cmnd=${encodeURIComponent(cmd)}`, {}, what)
      return
    }
    case 'kasa':
      return kasa(device, state, what)
    case 'sonoff-diy':
      return sonoff(device, state, what)
  }
}

// ---- Sonoff DIY / LAN mode (HTTP on port 8081) ------------------------------
// Works on models with DIY mode (e.g. Mini, Basic R3/R4, S26 R2, 4CH in DIY).

async function sonoff(device: OutletDevice, state: SwitchState, what: string): Promise<void> {
  const base = `http://${device.host.includes(':') ? device.host : `${device.host}:8081`}/zeroconf`
  const post = async (path: string, data: object): Promise<any> => {
    const res = await request(
      `${base}/${path}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceid: '', data }) },
      what
    )
    const json = (await res.json().catch(() => ({}))) as any
    if (json.error) throw new Error(`${what}: Sonoff error ${json.error}`)
    // Older firmware returns data as a JSON string.
    return typeof json.data === 'string' ? JSON.parse(json.data || '{}') : (json.data ?? {})
  }
  const info = await post('info', {})
  const multi = Array.isArray(info.switches)
  let next: 'on' | 'off' = state === 'toggle' ? 'on' : state
  if (state === 'toggle') {
    const current = multi ? info.switches.find((s: any) => s.outlet === device.channel)?.switch : info.switch
    next = current === 'on' ? 'off' : 'on'
  }
  if (multi) await post('switches', { switches: [{ switch: next, outlet: device.channel }] })
  else await post('switch', { switch: next })
}

// ---- TP-Link Kasa local protocol (TCP 9999, XOR "autokey" cipher) -----------
// Newer Kasa firmware that only accepts the KLAP protocol isn't supported.

function encrypt(json: string): Buffer {
  const data = Buffer.from(json, 'utf8')
  const out = Buffer.alloc(4 + data.length)
  out.writeUInt32BE(data.length, 0)
  let key = 171
  for (let i = 0; i < data.length; i++) {
    key = data[i] ^ key
    out[4 + i] = key
  }
  return out
}

function decrypt(data: Buffer): string {
  const out = Buffer.alloc(data.length)
  let key = 171
  for (let i = 0; i < data.length; i++) {
    out[i] = data[i] ^ key
    key = data[i]
  }
  return out.toString('utf8')
}

function kasaSend(host: string, payload: object, what: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = new Socket()
    const chunks: Buffer[] = []
    let expected = -1
    socket.setTimeout(4000, () => {
      socket.destroy()
      reject(new Error(`${what}: no response`))
    })
    socket.on('error', (err) => reject(new Error(`${what}: ${err.message}`)))
    socket.on('data', (chunk) => {
      chunks.push(chunk)
      const all = Buffer.concat(chunks)
      if (expected < 0 && all.length >= 4) expected = all.readUInt32BE(0)
      if (expected >= 0 && all.length >= expected + 4) {
        socket.end()
        try {
          resolve(JSON.parse(decrypt(all.subarray(4, 4 + expected))))
        } catch (err) {
          reject(new Error(`${what}: bad reply`))
        }
      }
    })
    socket.connect(9999, host, () => socket.write(encrypt(JSON.stringify(payload))))
  })
}

async function kasa(device: OutletDevice, state: SwitchState, what: string): Promise<void> {
  const info = await kasaSend(device.host, { system: { get_sysinfo: {} } }, what)
  const sys = info?.system?.get_sysinfo
  // Power strips list each outlet under children; single plugs don't.
  const child = sys?.children ? sys.children[device.channel] : null
  if (sys?.children && !child) throw new Error(`${what}: no outlet ${device.channel}`)
  const current = child ? child.state : sys?.relay_state
  const on = state === 'toggle' ? !current : state === 'on'
  const relay = { system: { set_relay_state: { state: on ? 1 : 0 } } }
  await kasaSend(device.host, child ? { context: { child_ids: [String(child.id).length <= 2 ? sys.deviceId + child.id : child.id] }, ...relay } : relay, what)
}
