import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, Board, FreesoundResult, FreesoundSearch } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import { field } from './ActionEditor'

const KEY_PAGE = 'https://freesound.org/apiv2/apply'
const button = 'shrink-0 rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-50'
const primary = 'shrink-0 rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50'

const LICENSE_HINT: Record<FreesoundSearch['license'], string> = {
  cc0: 'Free for anything, with no credit needed.',
  credit: 'Some of these ask you to credit the maker. The credit is saved with the tile.',
  any: 'Check each license: some don’t allow commercial use.'
}

function length(sec: number): string {
  if (sec < 60) return `${sec.toFixed(1)} s`
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
}

/** Freesound's waveform picture with a playhead. A click plays from that point. */
function Waveform({ result, playing, audio, onPlay }: {
  result: FreesoundResult
  playing: boolean
  audio: RefObject<HTMLAudioElement | null>
  onPlay: (from: number) => void
}) {
  const head = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const follow = (): void => {
      const el = audio.current
      if (head.current) head.current.style.left = el?.duration ? `${(el.currentTime / el.duration) * 100}%` : '0'
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [playing, audio])
  if (failed) return null
  return (
    <div
      className="relative h-11 w-60 shrink-0 cursor-pointer overflow-hidden rounded bg-black ring-1 ring-slate-800 hover:ring-sky-500"
      title="Click to play from here"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        onPlay(Math.min(0.99, Math.max(0, (e.clientX - box.left) / box.width)))
      }}
    >
      <img src={result.waveformUrl} alt={`Waveform of ${result.name}`} loading="lazy" draggable={false} onError={() => setFailed(true)} className="h-full w-full object-fill" />
      {playing && <div ref={head} className="pointer-events-none absolute inset-y-0 w-0.5 bg-white" />}
    </div>
  )
}

/** Find a sound on Freesound.org, hear it on the cue output, and add it to a board. */
export function FreesoundDialog({ state, api, board, onAdded, onClose }: {
  state: AppState
  api: DesktopApi
  board: Board
  onAdded: (tileId: string) => void
  onClose: () => void
}) {
  const [key, setKey] = useState('')
  const [changingKey, setChangingKey] = useState(false)
  const [search, setSearch] = useState<FreesoundSearch>({ query: '', license: 'cc0', maxSec: 30, page: 1 })
  const [results, setResults] = useState<FreesoundResult[] | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState<number | null>(null)
  const [adding, setAdding] = useState<number | null>(null)
  const [added, setAdded] = useState<Set<number>>(new Set())
  const audio = useRef<HTMLAudioElement | null>(null)
  // The latest request wins, so a slow answer can't replace a newer one.
  const turn = useRef(0)

  const stop = useCallback(() => {
    turn.current++
    if (audio.current) {
      audio.current.pause()
      URL.revokeObjectURL(audio.current.src)
      audio.current = null
    }
    setPlaying(null)
  }, [])
  useEffect(() => stop, [stop])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const run = async (next: FreesoundSearch): Promise<void> => {
    if (!next.query.trim()) return
    stop()
    setBusy(true)
    setError(null)
    setSearch(next)
    const r = await api.searchFreesound(next)
    setBusy(false)
    if (r.error) return setError(r.error)
    setResults((old) => (next.page > 1 && old ? [...old, ...(r.results ?? [])] : (r.results ?? [])))
    setMore(!!r.more)
  }

  /** Play from a point in the sound (0..1), or move there if it's already playing. */
  const play = async (r: FreesoundResult, from = 0): Promise<void> => {
    const now = audio.current
    if (playing === r.id && now && Number.isFinite(now.duration)) {
      now.currentTime = from * now.duration
      return
    }
    stop()
    const mine = turn.current
    setPlaying(r.id)
    setError(null)
    const got = await api.previewFreesound(r)
    if (mine !== turn.current) return
    if (!got.bytes) {
      setPlaying(null)
      return setError(got.error ?? 'Couldn’t play that sound.')
    }
    const el = new Audio(URL.createObjectURL(new Blob([got.bytes], { type: 'audio/mpeg' })))
    audio.current = el
    el.volume = state.settings.cueVolume
    el.onended = stop
    if (from > 0) el.onloadedmetadata = () => (el.currentTime = from * el.duration)
    try {
      await el.setSinkId(state.settings.cueDeviceId)
      if (mine === turn.current) await el.play()
    } catch {
      if (mine === turn.current) {
        stop()
        setError('Couldn’t play on the headphone output. Check it in Settings → General.')
      }
    }
  }

  const add = async (r: FreesoundResult): Promise<void> => {
    setAdding(r.id)
    setError(null)
    const got = await api.addFreesound(r, board.id)
    setAdding(null)
    if (got.error || !got.id) return setError(got.error ?? 'Couldn’t add that sound.')
    setAdded((s) => new Set(s).add(r.id))
    onAdded(got.id)
  }

  const saveKey = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const err = await api.setFreesoundKey(key)
    setBusy(false)
    if (err) return setError(err)
    setKey('')
    setChangingKey(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label="Find sounds on Freesound"
        className="flex h-[min(720px,100%)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-3">
          <h2 className="flex-1 font-semibold">Find sounds on Freesound</h2>
          {state.freesound && (
            <button onClick={() => setChangingKey((v) => !v)} className="text-xs text-slate-400 hover:text-slate-200">
              {changingKey ? 'Back to search' : 'API key…'}
            </button>
          )}
          <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Close">✕</button>
        </div>

        {!state.freesound || changingKey ? (
          <form
            className="flex flex-col gap-4 p-5 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              void saveKey()
            }}
          >
            <p className="text-slate-300">
              Freesound.org has hundreds of thousands of free sounds. Searching it from here needs your own free key, for non-commercial use:
            </p>
            <ol className="list-decimal space-y-1 pl-5 text-slate-300">
              <li>Open the Freesound key page and sign in or make a free account.</li>
              <li>Fill in the short form. Any name and description will do.</li>
              <li>Copy the long code under “Client secret/Api key” and paste it here.</li>
            </ol>
            <div><button type="button" onClick={() => void api.openFreesound(KEY_PAGE)} className={button}>Open the Freesound key page</button></div>
            <div className="flex gap-2">
              <input className={field} type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Freesound API key" aria-label="Freesound API key" autoFocus />
              <button disabled={busy || !key.trim()} className={primary}>{busy ? 'Checking…' : 'Save'}</button>
              {state.freesound && (
                <button type="button" onClick={() => void api.setFreesoundKey('')} className={button}>Remove key</button>
              )}
            </div>
            <p className="text-xs text-slate-500">The key stays on this computer. It isn’t sent to the tablet or saved in profiles.</p>
          </form>
        ) : (
          <>
            <form
              className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-5 py-3"
              onSubmit={(e) => {
                e.preventDefault()
                void run({ ...search, page: 1 })
              }}
            >
              <input
                className={`${field} min-w-48 flex-1`}
                value={search.query}
                onChange={(e) => setSearch({ ...search, query: e.target.value })}
                placeholder="applause, whistle, thunder…"
                aria-label="Search Freesound"
                autoFocus
              />
              <select
                className={`${field} !w-auto`}
                value={search.license}
                onChange={(e) => setSearch({ ...search, license: e.target.value as FreesoundSearch['license'] })}
                aria-label="License"
              >
                <option value="cc0">No credit needed</option>
                <option value="credit">Credit may be needed</option>
                <option value="any">Any license</option>
              </select>
              <select
                className={`${field} !w-auto`}
                value={search.maxSec}
                onChange={(e) => setSearch({ ...search, maxSec: Number(e.target.value) })}
                aria-label="Longest sound"
              >
                <option value={5}>Up to 5 s</option>
                <option value={30}>Up to 30 s</option>
                <option value={180}>Up to 3 min</option>
                <option value={0}>Any length</option>
              </select>
              <button disabled={busy || !search.query.trim()} className={primary}>{busy ? 'Searching…' : 'Search'}</button>
              <p className="w-full text-xs text-slate-500">
                {LICENSE_HINT[search.license]} ▶ plays in your headphones (the cue output); click a waveform to start from that spot. Sounds are added to “{board.label}”.
              </p>
            </form>
            <ul className="min-h-0 flex-1 divide-y divide-slate-900 overflow-y-auto px-5">
              {results?.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2 text-sm">
                  <button
                    onClick={() => (playing === r.id ? stop() : void play(r))}
                    className={`h-8 w-8 shrink-0 rounded-full ${playing === r.id ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
                    aria-label={playing === r.id ? `Stop ${r.name}` : `Play ${r.name} in headphones`}
                  >
                    {playing === r.id ? '■' : '▶'}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-slate-100" title={r.name}>{r.name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {length(r.durationSec)} · {r.license} · by {r.user} ·{' '}
                      <button onClick={() => void api.openFreesound(r.pageUrl)} className="underline hover:text-slate-300">page</button>
                    </p>
                  </div>
                  {r.waveformUrl && (
                    <Waveform result={r} playing={playing === r.id} audio={audio} onPlay={(from) => void play(r, from)} />
                  )}
                  <button disabled={adding !== null || added.has(r.id)} onClick={() => void add(r)} className={button}>
                    {added.has(r.id) ? '✓ Added' : adding === r.id ? 'Adding…' : '+ Add'}
                  </button>
                </li>
              ))}
              {results?.length === 0 && !busy && <li className="py-8 text-center text-sm text-slate-400">Nothing found. Try another word, a longer length or another license.</li>}
              {more && (
                <li className="py-3 text-center">
                  <button disabled={busy} onClick={() => void run({ ...search, page: search.page + 1 })} className={button}>Show more</button>
                </li>
              )}
            </ul>
          </>
        )}
        {error && <p className="border-t border-slate-800 px-5 py-2 text-sm text-red-300" role="alert">{error}</p>}
      </div>
    </div>
  )
}
