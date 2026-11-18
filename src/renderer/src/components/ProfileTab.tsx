import { useEffect, useState } from 'react'
import type { DesktopApi, ProfileManifestInfo, ProfileParts } from '../../../preload/api'
import { label } from './ActionEditor'

const hint = 'mt-1 text-xs text-slate-500'
const smallBtn = 'rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-50'

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const PART_LABELS: Record<keyof ProfileParts, string> = {
  settings: 'App settings',
  layout: 'Tiles and boards',
  images: 'Tile pictures',
  sounds: 'Sound files'
}

const PART_HINTS: Record<keyof ProfileParts, string> = {
  settings: 'Colors, clicks, auto-level, remote password, MIDI, lights and outlets',
  layout: 'Names, emoji, colors, sizes, trims, timed cues, hotkeys, MIDI pads, scenes',
  images: 'The pictures on the tiles',
  sounds: 'The whole sound folder, subfolders and all'
}

type Progress = { phase: 'export' | 'import'; doneBytes: number; totalBytes: number; file: string } | null

/** Save everything to one .ccprofile file, or bring a profile into this computer. */
export function ProfileTab({ api }: { api: DesktopApi }) {
  const [info, setInfo] = useState<{ soundCount: number; soundBytes: number; imageCount: number } | null>(null)
  const [parts, setParts] = useState<ProfileParts>({ settings: true, layout: true, images: true, sounds: false })
  const [progress, setProgress] = useState<Progress>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [incoming, setIncoming] = useState<{ path: string; manifest: ProfileManifestInfo; want: ProfileParts } | null>(null)

  useEffect(() => void api.profileInfo().then(setInfo), [api])
  useEffect(() => api.onProfileProgress(setProgress), [api])

  const counts: Record<keyof ProfileParts, string> = {
    settings: '',
    layout: '',
    images: info ? `${info.imageCount} picture${info.imageCount === 1 ? '' : 's'}` : '',
    sounds: info ? `${info.soundCount} file${info.soundCount === 1 ? '' : 's'}, ${size(info.soundBytes)}` : ''
  }

  const doExport = async (): Promise<void> => {
    setBusy(true)
    setMessage(null)
    const r = await api.exportProfile(parts)
    setBusy(false)
    if (r.canceled) return
    setMessage(r.error ? { ok: false, text: r.error } : { ok: true, text: `Saved ${r.path}` })
  }

  const doOpen = async (): Promise<void> => {
    setMessage(null)
    const r = await api.openProfile()
    if (r.canceled) return
    if (r.error || !r.manifest || !r.path) return setMessage({ ok: false, text: r.error ?? 'Could not read that file.' })
    setIncoming({ path: r.path, manifest: r.manifest, want: { ...r.manifest.includes } })
  }

  const doImport = async (): Promise<void> => {
    if (!incoming) return
    setBusy(true)
    setMessage(null)
    const r = await api.importProfile(incoming.path, incoming.want)
    setBusy(false)
    if (r.canceled) return
    if (r.error) return setMessage({ ok: false, text: r.error })
    setIncoming(null)
    void api.profileInfo().then(setInfo)
    const bits = [
      incoming.want.settings && incoming.manifest.includes.settings && 'settings',
      incoming.want.layout && incoming.manifest.includes.layout && 'tiles and boards',
      r.images ? `${r.images} pictures` : '',
      r.sounds ? `${r.sounds} sound files (library is now ${r.libraryPath})` : ''
    ].filter(Boolean)
    setMessage({
      ok: true,
      text: `Imported ${bits.join(', ')}.${r.droppedImages ? ` ${r.droppedImages} tiles lost their picture (pictures weren't imported).` : ''} Your previous setup was saved to ${r.backup}.`
    })
  }

  const m = incoming?.manifest
  const replacing = incoming && (
    [incoming.want.settings && m?.includes.settings && 'your settings', incoming.want.layout && m?.includes.layout && 'your tiles, boards and scenes'].filter(Boolean) as string[]
  )

  return (
    <>
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Export</h3>
        <div className="flex flex-col gap-2">
          {(Object.keys(PART_LABELS) as (keyof ProfileParts)[]).map((k) => (
            <label key={k} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={parts[k]}
                disabled={k === 'sounds' && !info?.soundCount}
                onChange={(e) => setParts({ ...parts, [k]: e.target.checked })}
                className="mt-0.5 accent-sky-400"
              />
              <span>
                {PART_LABELS[k]} {counts[k] && <span className="text-slate-500">({counts[k]})</span>}
                <span className="block text-xs text-slate-500">{PART_HINTS[k]}</span>
              </span>
            </label>
          ))}
        </div>
        <div>
          <button disabled={busy || !Object.values(parts).some(Boolean)} onClick={() => void doExport()} className="rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">
            Export profile…
          </button>
        </div>
        <p className={hint}>
          Saved as one <span className="font-mono">.ccprofile</span> file. Sign-ins (Spotify, the Brave key) and this computer's audio
          devices and folder locations are never included.
        </p>
      </section>

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">Import</h3>
        {!incoming ? (
          <div>
            <button disabled={busy} onClick={() => void doOpen()} className={smallBtn}>
              Choose a profile…
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-lg border border-slate-700 bg-slate-900 p-3">
            <p className="text-sm text-slate-300">
              Profile from {new Date(m!.created).toLocaleString()}: {m!.counts.tiles} tiles, {m!.counts.boards} boards, {m!.counts.scenes} scenes
            </p>
            <div className="flex flex-col gap-2">
              {(Object.keys(PART_LABELS) as (keyof ProfileParts)[]).map((k) => (
                <label key={k} className={`flex items-center gap-2 text-sm ${m!.includes[k] ? '' : 'opacity-40'}`}>
                  <input
                    type="checkbox"
                    disabled={!m!.includes[k]}
                    checked={m!.includes[k] && incoming.want[k]}
                    onChange={(e) => setIncoming({ ...incoming, want: { ...incoming.want, [k]: e.target.checked } })}
                    className="accent-sky-400"
                  />
                  {PART_LABELS[k]}
                  {k === 'images' && m!.includes.images && <span className="text-slate-500">({m!.counts.images})</span>}
                  {k === 'sounds' && m!.includes.sounds && (
                    <span className="text-slate-500">({m!.counts.sounds} files, {size(m!.counts.soundBytes)}; you'll choose where they go)</span>
                  )}
                  {!m!.includes[k] && <span className="text-slate-500">(not in this profile)</span>}
                </label>
              ))}
            </div>
            {replacing && replacing.length > 0 && (
              <p className="rounded-md bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
                This replaces {replacing.join(' and ')}. Your current setup is backed up first. Pictures and sounds are added; nothing on
                disk is deleted.
              </p>
            )}
            {incoming.want.layout && m!.includes.layout && !(incoming.want.sounds && m!.includes.sounds) && (
              <p className="text-xs text-slate-500">
                Without the sound files, tiles reconnect to sounds in your current library by file name, or by content if a file was
                renamed.
              </p>
            )}
            <div className="flex gap-2">
              <button
                disabled={busy || !Object.entries(incoming.want).some(([k, v]) => v && m!.includes[k as keyof ProfileParts])}
                onClick={() => void doImport()}
                className="rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                Import
              </button>
              <button disabled={busy} onClick={() => setIncoming(null)} className={smallBtn}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {progress && (
        <div>
          <span className={label}>{progress.phase === 'export' ? 'Exporting' : 'Importing'}…</span>
          <div className="h-2 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-sky-500 transition-[width]" style={{ width: `${progress.totalBytes ? Math.min(100, (progress.doneBytes / progress.totalBytes) * 100) : 100}%` }} />
          </div>
          <p className="mt-1 truncate text-xs text-slate-500">{progress.file}</p>
        </div>
      )}
      {busy && !progress && <p className="text-xs text-slate-400">Working…</p>}
      {message && <p className={`break-words text-xs ${message.ok ? 'text-emerald-400' : 'text-red-400'}`}>{message.text}</p>}
    </>
  )
}
