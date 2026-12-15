import { once } from 'node:events'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, statSync, type WriteStream } from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { AUDIO_EXTENSIONS } from '@shared/types'

/**
 * A Control Center profile is a zip file (.ccprofile):
 *
 *   manifest.json   what's inside (always first, so it can be read alone)
 *   settings.json   app settings, without secrets or this computer's audio devices
 *   layout.json     tiles, boards, scenes and cue lists
 *   images/…        tile pictures
 *   sounds/…        the sound library, folders included
 *
 * Every part is optional. fflate writes plain zip (no ZIP64), so a profile
 * must stay under 4 GB; sounds are what make it big.
 */

export const PROFILE_FORMAT = 'control-center-profile'
const MAX_ZIP_BYTES = 3.9 * 1024 ** 3

export interface ProfileParts {
  settings: boolean
  layout: boolean
  images: boolean
  sounds: boolean
}

export interface ProfileManifest {
  format: typeof PROFILE_FORMAT
  version: 1
  created: string
  appVersion: string
  includes: ProfileParts
  counts: { tiles: number; boards: number; scenes: number; images: number; sounds: number; soundBytes: number }
}

export interface ProfileProgress {
  phase: 'export' | 'import'
  doneBytes: number
  totalBytes: number
  file: string
}

type Progress = (p: ProfileProgress) => void

/** Every audio file under the library, as paths relative to it. */
export function listSounds(root: string | null): { rel: string; size: number }[] {
  if (!root || !existsSync(root)) return []
  const out: { rel: string; size: number }[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && AUDIO_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        out.push({ rel: relative(root, full).split(sep).join('/'), size: statSync(full).size })
      }
    }
  }
  walk(root)
  return out
}

interface ExportInput {
  dest: string
  manifest: ProfileManifest
  settingsJson?: unknown
  layoutJson?: unknown
  images: { name: string; full: string }[]
  sounds: { rel: string; full: string; size: number }[]
}

/** Write a profile, streaming big files so memory stays flat. */
export async function writeProfile(input: ExportInput, progress: Progress): Promise<void> {
  const totalBytes =
    input.sounds.reduce((a, s) => a + s.size, 0) + input.images.reduce((a, i) => a + statSync(i.full).size, 0)
  if (totalBytes > MAX_ZIP_BYTES) {
    throw new Error(`That would be ${(totalBytes / 1024 ** 3).toFixed(1)} GB; profiles are limited to 4 GB. Leave out the sound files, or copy the sound folder separately.`)
  }

  mkdirSync(dirname(input.dest), { recursive: true })
  const out = createWriteStream(input.dest)
  let failed: Error | null = null
  out.on('error', (err) => (failed = err))
  const finished = new Promise<void>((resolve, reject) => {
    out.on('finish', resolve)
    out.on('error', reject)
  })
  const zip = new Zip((err, chunk, final) => {
    if (err) failed = err
    else out.write(chunk)
    if (final) out.end()
  })

  const addJson = (name: string, value: unknown): void => {
    const f = new ZipDeflate(name, { level: 6 })
    zip.add(f)
    f.push(new TextEncoder().encode(JSON.stringify(value, null, 2)), true)
  }
  let doneBytes = 0
  const addFile = async (name: string, full: string): Promise<void> => {
    // Audio and images are already compressed: store them as they are.
    const f = new ZipPassThrough(name)
    f.mtime = statSync(full).mtime
    zip.add(f)
    for await (const chunk of createReadStream(full, { highWaterMark: 1024 * 1024 })) {
      if (failed) throw failed
      f.push(chunk as Uint8Array)
      doneBytes += (chunk as Buffer).length
      if (out.writableNeedDrain) await once(out, 'drain')
    }
    f.push(new Uint8Array(0), true)
    progress({ phase: 'export', doneBytes, totalBytes, file: name })
  }

  addJson('manifest.json', input.manifest)
  if (input.settingsJson) addJson('settings.json', input.settingsJson)
  if (input.layoutJson) addJson('layout.json', input.layoutJson)
  for (const img of input.images) await addFile(`images/${img.name}`, img.full)
  for (const s of input.sounds) await addFile(`sounds/${s.rel}`, s.full)
  zip.end()
  await finished
  if (failed) throw failed
}

/** Keep zip entries inside their target folder (no "../" escapes, no absolute paths). */
function safeJoin(root: string, rel: string): string | null {
  if (!rel || rel.includes('\0') || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null
  const full = normalize(join(root, rel))
  const back = relative(root, full)
  return back && !back.startsWith('..') && !isAbsolute(back) ? full : null
}

/** Read just the manifest from the start of a profile. */
export async function readManifest(path: string): Promise<ProfileManifest> {
  let manifest: ProfileManifest | null = null
  let error: Error | null = null
  const uz = new Unzip()
  uz.register(UnzipInflate)
  uz.onfile = (file) => {
    if (file.name !== 'manifest.json' || manifest) return
    const parts: Uint8Array[] = []
    file.ondata = (err, data, final) => {
      if (err) return void (error = err)
      parts.push(data)
      if (final) {
        try {
          manifest = JSON.parse(Buffer.concat(parts).toString('utf8'))
        } catch (e) {
          error = e as Error
        }
      }
    }
    file.start()
  }
  const stream = createReadStream(path, { highWaterMark: 256 * 1024 })
  for await (const chunk of stream) {
    uz.push(chunk as Uint8Array)
    if (manifest || error) break // the manifest is written first; no need to read the rest
  }
  stream.destroy()
  if (error) throw error
  const m = manifest as ProfileManifest | null
  if (!m || m.format !== PROFILE_FORMAT) throw new Error('That file is not a Control Center profile.')
  return m
}

interface ExtractTargets {
  /** Parts to pull out; others are skipped without being written. */
  want: ProfileParts
  imagesDir: string
  soundsDir: string | null
}

export interface ExtractResult {
  settingsJson?: unknown
  layoutJson?: unknown
  images: number
  sounds: number
}

/** Unpack the chosen parts of a profile. Existing sound files with the same name are replaced. */
export async function extractProfile(path: string, targets: ExtractTargets, totalBytes: number, progress: Progress): Promise<ExtractResult> {
  const result: ExtractResult = { images: 0, sounds: 0 }
  const writes: Promise<void>[] = []
  let error: Error | null = null
  let doneBytes = 0
  const uz = new Unzip()
  uz.register(UnzipInflate)

  const collectJson = (file: Parameters<typeof uz.onfile>[0], set: (v: unknown) => void): void => {
    const parts: Uint8Array[] = []
    file.ondata = (err, data, final) => {
      if (err) return void (error = err)
      parts.push(data)
      if (final) set(JSON.parse(Buffer.concat(parts).toString('utf8')))
    }
    file.start()
  }
  const writeTo = (file: Parameters<typeof uz.onfile>[0], full: string, count: () => void): void => {
    mkdirSync(dirname(full), { recursive: true })
    const out: WriteStream = createWriteStream(full)
    writes.push(
      new Promise((resolve, reject) => {
        out.on('finish', () => {
          count()
          resolve()
        })
        out.on('error', reject)
      })
    )
    file.ondata = (err, data, final) => {
      if (err) return void (error = err)
      out.write(data)
      doneBytes += data.length
      if (final) {
        out.end()
        progress({ phase: 'import', doneBytes, totalBytes, file: file.name })
      }
    }
    file.start()
  }

  uz.onfile = (file) => {
    const name = file.name
    if (name === 'settings.json' && targets.want.settings) return collectJson(file, (v) => (result.settingsJson = v))
    if (name === 'layout.json' && targets.want.layout) return collectJson(file, (v) => (result.layoutJson = v))
    if (name.startsWith('images/') && targets.want.images) {
      const full = safeJoin(targets.imagesDir, name.slice('images/'.length))
      if (full) writeTo(file, full, () => result.images++)
      return
    }
    if (name.startsWith('sounds/') && targets.want.sounds && targets.soundsDir) {
      const full = safeJoin(targets.soundsDir, name.slice('sounds/'.length))
      if (full) writeTo(file, full, () => result.sounds++)
    }
    // Anything else (or a part not chosen) is skipped.
  }

  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    uz.push(chunk as Uint8Array)
    if (error) throw error
  }
  uz.push(new Uint8Array(0), true)
  await Promise.all(writes)
  if (error) throw error
  return result
}
