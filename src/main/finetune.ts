import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { shell } from 'electron'

/**
 * FineTune (https://github.com/ronitsingh10/FineTune) adds per-app volume to
 * macOS and accepts finetune:// URLs. Control Center maps MIDI faders and
 * buttons to those URLs. Opened with activate: false, so FineTune stays in the
 * background (it's a menu bar app).
 */

const APP_PATHS = ['/Applications/FineTune.app', `${process.env.HOME}/Applications/FineTune.app`]
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.\-]{1,200}$/

export function fineTuneStatus(): { available: boolean; reason?: string; version?: string } {
  if (process.platform !== 'darwin') return { available: false, reason: 'FineTune is a Mac app.' }
  const path = APP_PATHS.find((p) => existsSync(p))
  if (!path) return { available: false, reason: 'FineTune is not installed.' }
  const plist = readFileSync(`${path}/Contents/Info.plist`, 'utf8')
  const version = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
  return { available: true, version }
}

function open(url: string): Promise<void> {
  return shell.openExternal(url, { activate: false })
}

/** Set an app's volume, 0-400 (above 100 uses FineTune's boost). */
export function setAppVolume(bundleId: string, percent: number): Promise<void> {
  if (!BUNDLE_ID.test(bundleId)) return Promise.reject(new Error('Not a valid app ID'))
  const v = Math.round(Math.max(0, Math.min(400, percent)))
  return open(`finetune://set-volumes?app=${encodeURIComponent(bundleId)}&volume=${v}`)
}

export function toggleAppMute(bundleId: string): Promise<void> {
  if (!BUNDLE_ID.test(bundleId)) return Promise.reject(new Error('Not a valid app ID'))
  return open(`finetune://toggle-mute?app=${encodeURIComponent(bundleId)}`)
}

/** Apps with a window on this Mac (lsappinfo needs no permission prompt). */
export function runningApps(): Promise<{ name: string; bundleId: string }[]> {
  if (process.platform !== 'darwin') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile('/usr/bin/lsappinfo', ['list'], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([])
      const apps = new Map<string, string>()
      // Entries look like: ' 7) "Google Chrome" ASN:…\n    bundleID="com.google.Chrome"\n … type="Foreground" …'
      for (const block of stdout.split(/\n\s*\d+\) /)) {
        const name = block.match(/^"([^"]+)"/)?.[1]?.replace(/^‎/, '')
        const bundleId = block.match(/bundleID="([^"]+)"/)?.[1]
        if (name && bundleId && /type="Foreground"/.test(block) && BUNDLE_ID.test(bundleId)) apps.set(bundleId, name)
      }
      resolve([...apps].map(([bundleId, name]) => ({ bundleId, name })).sort((a, b) => a.name.localeCompare(b.name)))
    })
  })
}
