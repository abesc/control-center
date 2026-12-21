import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { boardOf } from '@shared/paths'
import { type AppState, type FreeShowSettings, type FreeShowStatus, type LyricsSettings, type PixelFontId, type Song, DEFAULT_FREESHOW } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl } from '@/lib/pixels/engine'
import { PIXEL_FONTS } from '@/lib/pixels/fonts.generated'
import { cleanLine, isRtl } from '@/lib/pixels/text'
import { usePixelLive } from '@/lib/pixels/usePixels'
import { isTypingTarget } from '@/lib/hotkeys'
import { TextInput } from './Field'
import { PixelPreview } from './PixelPreview'

const sel = 'rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs'
const btn = 'rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-40'

/** Playing a song's track for tap timing: on the cue output, from the top. Only the main window has audio. */
export interface TrackControl {
  play(tileId: string): void
  /** Where the track is in its file, in seconds; null when it isn't playing. */
  position(tileId: string): number | null
  stop(tileId: string): void
}
export const TrackContext = createContext<TrackControl | null>(null)

/** m:ss.s */
function clock(sec: number): string {
  const m = Math.floor(sec / 60)
  return `${m}:${(sec - m * 60).toFixed(1).padStart(4, '0')}`
}

/** Tap timing in progress: the times so far and the line the next tap starts. */
interface Tapping {
  songId: string
  tileId: string
  times: (number | null)[]
  endSec: number | null
  next: number
  started: boolean
}

/** Follow FreeShow: a toggle with its status, and where to find FreeShow. */
function FreeShowControl({ state, api }: { state: AppState; api: DesktopApi }) {
  const fs = state.settings.integrations.freeshow ?? DEFAULT_FREESHOW
  const [status, setStatus] = useState<FreeShowStatus | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    void api.freeshowStatus().then(setStatus)
    return api.onFreeShowStatus(setStatus)
  }, [api])
  const set = (patch: Partial<FreeShowSettings>): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, freeshow: { ...fs, ...patch } } })
  const on = fs.enabled
  const dot = !on ? 'bg-slate-600' : status?.connected ? 'bg-emerald-400' : 'bg-amber-400'
  const tip = !on
    ? 'Show the slide FreeShow has live on the walls'
    : status?.connected
      ? status.text
        ? `FreeShow is showing: ${status.text}`
        : 'Connected; FreeShow’s output is clear'
      : (status?.error ?? 'Connecting to FreeShow…')
  return (
    <div className="relative">
      <div className="flex gap-1">
        <button
          onClick={() => set({ enabled: !on })}
          className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-xs ${on ? 'bg-emerald-800 text-white hover:bg-emerald-700' : 'bg-slate-800 hover:bg-slate-700'}`}
          title={tip}
          aria-pressed={on}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
          <span className="truncate">{on ? (status?.connected ? (status.text ? status.text : 'FreeShow: clear') : status?.error ? 'FreeShow: not reachable' : 'FreeShow…') : 'Follow FreeShow'}</span>
        </button>
        <button onClick={() => setOpen((x) => !x)} className={btn} title="Where FreeShow is" aria-label="FreeShow connection" aria-expanded={open}>
          ⚙
        </button>
      </div>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-1 w-72 space-y-2 rounded-lg border border-slate-700 bg-slate-900 p-3 text-xs shadow-xl">
          <p className="text-slate-400">
            Shows the slide FreeShow has live, under any song you put up. In FreeShow: Settings → Connections → turn on the API.
          </p>
          <label className="flex items-center gap-2">
            <span className="w-16 text-slate-400">Computer</span>
            <TextInput value={fs.host} onCommit={(host) => set({ host: host.trim() })} className={`${sel} min-w-0 flex-1`} placeholder="192.168.1.20" aria-label="FreeShow computer" />
          </label>
          <label className="flex items-center gap-2">
            <span className="w-16 text-slate-400">Port</span>
            <TextInput value={String(fs.port)} onCommit={(v) => set({ port: Number(v) || 5506 })} className={`${sel} w-20`} aria-label="FreeShow API port" />
            <span className="text-slate-500">REST, 5506 by default</span>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-16 text-slate-400">Password</span>
            <TextInput value={fs.key} onCommit={(key) => set({ key })} className={`${sel} min-w-0 flex-1`} placeholder="only if set in FreeShow" aria-label="FreeShow API password" />
          </label>
          {on && <p className={status?.connected ? 'text-emerald-400' : 'text-amber-300'}>{tip}</p>}
        </div>
      )}
    </div>
  )
}

/** Lyrics paste: each line a step, a blank line a dark step, runs of blank lines kept to one. */
function parseLyrics(text: string): string[] {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim())
  const out: string[] = []
  for (const l of lines) if (l || (out.length && out[out.length - 1] !== '')) out.push(l)
  while (out.length && out[out.length - 1] === '') out.pop()
  return out
}

/** A text area whose value lives in main: edited freely, saved when it loses focus. */
function LyricsText({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])
  return (
    <textarea
      value={draft}
      dir="auto"
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        onCommit(draft)
      }}
      onChange={(e) => setDraft(e.target.value)}
      placeholder={'Paste the lyrics here.\nEach line is one step; a blank line is a dark step.'}
      className="min-h-0 flex-1 resize-none rounded-md border border-slate-700 bg-slate-900 p-2 text-sm leading-relaxed"
      aria-label="Lyrics"
    />
  )
}

/**
 * The Lyrics view of the Lights panel: songs, their lines, and the wall.
 * While it's showing, ← / → step through the lines and B blanks the wall.
 */
export function LyricsPanel({ state, api, engine, fill = false }: { state: AppState; api: DesktopApi; engine: PixelControl; fill?: boolean }) {
  const songs = state.songs
  const lyrics = state.settings.integrations.lyrics
  const walls = state.settings.integrations.wled.filter((d) => d.pixels?.kind === 'matrix')
  const shownWalls = lyrics.deviceIds.length ? walls.filter((d) => lyrics.deviceIds.includes(d.id)) : walls
  const live = usePixelLive(engine).lyrics
  const [selectedId, setSelectedId] = useState<string | null>(live?.songId ?? songs[0]?.id ?? null)
  const song = songs.find((s) => s.id === selectedId) ?? songs[0] ?? null
  const liveSong = live ? songs.find((s) => s.id === live.songId) ?? null : null
  const [editing, setEditing] = useState(false)
  const setLyrics = (patch: Partial<LyricsSettings>): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, lyrics: { ...lyrics, ...patch } } })
  const subscribe = useCallback((cb: (f: Map<string, Uint8Array> | null) => void) => engine.subscribe(cb), [engine])

  // ---- tap to time ----
  const track = useContext(TrackContext)
  const [tap, setTap] = useState<Tapping | null>(null)
  const tapRef = useRef(tap)
  tapRef.current = tap
  const songsRef = useRef(songs)
  songsRef.current = songs
  const round = (sec: number): number => Math.round(sec * 1000) / 1000
  const startTap = (): void => {
    if (!song?.tileId || !track) return
    track.play(song.tileId)
    engine.command({ type: 'lyricsLoad', songId: song.id, index: -1 })
    setTap({ songId: song.id, tileId: song.tileId, times: song.lines.map(() => null), endSec: null, next: 0, started: false })
  }
  const finishTap = (t: Tapping, save: boolean): void => {
    track?.stop(t.tileId)
    if (save && (t.times.some((x) => x !== null) || t.endSec !== null)) void api.updateSong(t.songId, { times: t.times, endSec: t.endSec, follow: true })
    engine.command({ type: 'lyricsStop' })
    setTap(null)
  }
  const tapNow = (): void => {
    const t = tapRef.current
    const pos = t && track?.position(t.tileId)
    if (!t || pos == null) return
    const count = songsRef.current.find((x) => x.id === t.songId)?.lines.length ?? 0
    if (t.next >= count) return finishTap({ ...t, endSec: round(pos) }, true)
    const times = [...t.times]
    times[t.next] = round(pos)
    engine.command({ type: 'lyricsLoad', songId: t.songId, index: t.next })
    setTap({ ...t, times, next: t.next + 1 })
  }
  const undoTap = (): void => {
    const t = tapRef.current
    if (!t || t.next === 0) return
    const times = [...t.times]
    times[t.next - 1] = null
    engine.command({ type: 'lyricsLoad', songId: t.songId, index: t.next - 2 })
    setTap({ ...t, times, next: t.next - 1 })
  }
  // While tapping: redraw the clock, and save when the track ends (or Stop All cuts it).
  const [, setFrame] = useState(0)
  useEffect(() => {
    if (!tap) return
    const t = setInterval(() => {
      const cur = tapRef.current
      if (!cur || !track) return
      const pos = track.position(cur.tileId)
      if (pos !== null && !cur.started) setTap({ ...cur, started: true })
      else if (pos === null && cur.started) finishTap(cur, true)
      setFrame((n) => n + 1)
    }, 100)
    return () => clearInterval(t)
  }, [!!tap])
  // Leaving the panel mid-tap keeps what was tapped.
  useEffect(() => () => void (tapRef.current && finishTap(tapRef.current, true)), [])
  const shift = (by: number): void => {
    if (!song?.times) return
    void api.updateSong(song.id, {
      times: song.times.map((t) => (t === null ? null : Math.max(0, round(t + by)))),
      endSec: song.endSec == null ? song.endSec : Math.max(0, round(song.endSec + by))
    })
  }
  const trackTiles = Object.values(state.tiles)
    .filter((t) => !t.missing && t.boardId === undefined && t.actions.some((a) => a.type === 'audio'))
    .map((t) => ({ id: t.id, label: `${t.title} · ${state.boards.find((b) => b.id === boardOf(t))?.label ?? boardOf(t)}` }))
    .sort((a, b) => a.label.localeCompare(b.label))

  // Follow the song that's live, e.g. when another window put it up.
  useEffect(() => {
    if (live?.songId) setSelectedId(live.songId)
  }, [live?.songId])

  const step = (delta: number): void => {
    if (live) return engine.command({ type: 'lyricsStep', delta })
    // Nothing up yet: Next starts the selected song at its first line.
    if (song && delta > 0) engine.command({ type: 'lyricsLoad', songId: song.id, index: 0 })
  }
  const blank = (): void => engine.command({ type: 'lyricsBlank' })

  // ← → B while this view is showing, ahead of the app's own hotkeys.
  const keys = useRef({ step, blank, tapNow, undoTap })
  keys.current = { step, blank, tapNow, undoTap }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      if (tapRef.current) {
        // Tapping: Space or → starts the next line, ← takes the last tap back.
        if (e.code === 'Space' || e.code === 'ArrowRight' || e.code === 'ArrowDown') keys.current.tapNow()
        else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') keys.current.undoTap()
        else return
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.code === 'ArrowRight' || e.code === 'ArrowDown') keys.current.step(1)
      else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') keys.current.step(-1)
      else if (e.code === 'KeyB') keys.current.blank()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Keep the live line in view.
  const listRef = useRef<HTMLOListElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [live?.index, live?.songId])

  const addSong = async (): Promise<void> => {
    const id = await api.createSong(`Song ${songs.length + 1}`)
    setSelectedId(id)
    setEditing(true)
  }

  if (!walls.length) {
    return (
      <p className="px-4 py-6 text-sm text-slate-400">
        No wall yet. In Settings → Lighting, set a WLED device's <b>Pixels</b> to <b>Matrix</b>, and lyrics can go on it.
      </p>
    )
  }

  const isLive = !!live && live.songId === song?.id
  const tapping = tap && tap.songId === song?.id ? tap : null
  const timedCount = song?.times?.filter((t) => typeof t === 'number').length ?? 0
  const stale = !!song?.times && song.times.length !== song.lines.length

  return (
    <div className={`flex min-h-0 gap-3 px-4 py-3 ${fill ? 'flex-1' : 'h-[17.5rem]'}`}>
      {/* Songs */}
      <div className="flex w-44 shrink-0 flex-col gap-1.5">
        <ul className="min-h-0 flex-1 overflow-y-auto rounded-md border border-slate-800" aria-label="Songs">
          {songs.map((s) => (
            <li key={s.id}>
              <button
                onClick={() => {
                  setSelectedId(s.id)
                  setEditing(false)
                }}
                className={`flex w-full items-center gap-1.5 truncate px-2 py-1.5 text-left text-sm ${s.id === song?.id ? 'bg-slate-800 text-slate-100' : 'text-slate-300 hover:bg-slate-900'}`}
                dir="auto"
              >
                {live?.songId === s.id && <span className="text-[10px] text-emerald-400">●</span>}
                <span className="truncate">{s.title || 'Untitled'}</span>
              </button>
            </li>
          ))}
          {!songs.length && <li className="px-2 py-2 text-xs text-slate-500">No songs yet.</li>}
        </ul>
        <button onClick={() => void addSong()} className="rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700">
          + New song
        </button>
        <FreeShowControl state={state} api={api} />
      </div>

      {/* The song: its steps, or its text while editing */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {song ? (
          <>
            <div className="flex items-center gap-2">
              <TextInput
                value={song.title}
                onCommit={(title) => void api.updateSong(song.id, { title })}
                className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm"
                aria-label="Song title"
                dir="auto"
              />
              <select
                value={song.direction}
                onChange={(e) => void api.updateSong(song.id, { direction: e.target.value as Song['direction'] })}
                className={sel}
                title="Which way the lines read. Automatic looks at each line's first letter."
                aria-label="Direction"
              >
                <option value="auto">Direction: automatic</option>
                <option value="rtl">Right to left</option>
                <option value="ltr">Left to right</option>
              </select>
              <button
                onClick={() => setEditing((x) => !x)}
                className={`rounded-md px-2.5 py-1 text-xs ${editing ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
              >
                {editing ? 'Done' : 'Edit lyrics'}
              </button>
            </div>
            {!editing && (
              <div className="flex items-center gap-1.5 text-xs">
                <select
                  value={song.tileId ?? ''}
                  onChange={(e) => void api.updateSong(song.id, { tileId: e.target.value || undefined })}
                  className={`${sel} w-40 min-w-0 shrink`}
                  aria-label="Track"
                  title="The tile that plays this song's track: tap to time along with it, and timed lines follow it"
                  disabled={!!tapping}
                >
                  <option value="">No track</option>
                  {trackTiles.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {tapping ? (
                  <>
                    <span className="min-w-0 flex-1 truncate font-semibold text-rose-300">
                      ⏺ {tapping.started ? clock(track?.position(tapping.tileId) ?? 0) : 'starting…'} · tap at each line's start (Space / →, ← undoes)
                    </span>
                    <button onClick={() => finishTap(tapping, true)} className={`${btn} bg-sky-700 text-white hover:bg-sky-600`}>
                      Save
                    </button>
                    <button onClick={() => finishTap(tapping, false)} className={btn}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    {timedCount > 0 ? (
                      <>
                        <label className="flex shrink-0 items-center gap-1" title="Whenever the track plays, its lines go up at their times. Stepping by hand takes over for that play.">
                          <input type="checkbox" checked={song.follow !== false} onChange={(e) => void api.updateSong(song.id, { follow: e.target.checked })} className="accent-sky-400" />
                          Lines follow the track
                        </label>
                        <span className={`min-w-0 flex-1 truncate ${stale ? 'text-amber-300' : 'text-slate-500'}`}>
                          {stale ? 'lyrics changed since timing: re-tap' : `${timedCount} of ${song.lines.length} timed`}
                        </span>
                        <button onClick={() => shift(-0.1)} className={btn} title="All lines 0.1 s earlier (taps tend to be late)">
                          −0.1 s
                        </button>
                        <button onClick={() => shift(0.1)} className={btn} title="All lines 0.1 s later">
                          +0.1 s
                        </button>
                        <button onClick={() => confirm('Clear this song’s timing?') && void api.updateSong(song.id, { times: undefined, endSec: undefined })} className={btn}>
                          Clear
                        </button>
                      </>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-slate-500">{song.tileId ? 'Tap along once, and the lines follow the track after that.' : 'Pick the track to time the lines.'}</span>
                    )}
                    <button
                      onClick={startTap}
                      disabled={!song.tileId || !track || !song.lines.length}
                      className={`${btn} shrink-0`}
                      title={track ? 'Play the track (on the cue output) and tap at the start of each line' : 'Tap timing works in the main window, where the sounds play'}
                    >
                      ⏺ {timedCount ? 'Re-tap' : 'Tap to time'}
                    </button>
                  </>
                )}
              </div>
            )}
            {editing ? (
              <>
                <LyricsText value={song.lines.join('\n')} onCommit={(text) => void api.updateSong(song.id, { lines: parseLyrics(text) })} />
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Saved when you click Done or anywhere else.</span>
                  <button
                    onClick={() => {
                      if (confirm(`Delete “${song.title}”?`)) {
                        if (isLive) engine.command({ type: 'lyricsStop' })
                        void api.deleteSong(song.id)
                        setSelectedId(null)
                        setEditing(false)
                      }
                    }}
                    className="rounded px-2 py-0.5 text-red-300 hover:bg-red-950"
                  >
                    Delete song
                  </button>
                </div>
              </>
            ) : (
              <ol ref={listRef} className="min-h-0 flex-1 overflow-y-auto rounded-md border border-slate-800 text-sm" aria-label="Lines">
                {[-1, ...song.lines.map((_, i) => i), song.lines.length].map((i) => {
                  const text = i < 0 ? 'Start (dark)' : i >= song.lines.length ? 'End (dark)' : song.lines[i]
                  const current = isLive && live!.index === i
                  const next = isLive && live!.index + 1 === i
                  const shown = cleanLine(text, lyrics.keepMarks)
                  const at = i < 0 ? null : i >= song.lines.length ? (tapping ? tapping.endSec : song.endSec) : ((tapping ? tapping.times : song.times)?.[i] ?? null)
                  const tapNext = !!tapping && i === tapping.next
                  return (
                    <li key={i} data-current={current}>
                      <button
                        onClick={() => engine.command({ type: 'lyricsLoad', songId: song.id, index: i })}
                        className={`flex w-full items-baseline gap-2 px-2 py-1 text-left ${
                          current ? (live!.blank ? 'bg-amber-900/60 text-amber-100' : 'bg-emerald-700 text-white') : next ? 'bg-slate-800 text-slate-100' : 'hover:bg-slate-900'
                        }`}
                        title="Show this line now"
                      >
                        <span className="w-6 shrink-0 text-right text-[10px] tabular-nums text-slate-400">{i >= 0 && i < song.lines.length ? i + 1 : ''}</span>
                        <span
                          className={`min-w-0 flex-1 truncate ${i < 0 || i >= song.lines.length || !text ? 'italic text-slate-500' : ''}`}
                          dir={text && isRtl(shown, song.direction) ? 'rtl' : 'ltr'}
                        >
                          {text || '(dark)'}
                        </span>
                        {current && live!.blank && <span className="shrink-0 text-[10px] font-semibold">BLANK</span>}
                        {tapNext && <span className="shrink-0 text-[10px] font-semibold text-rose-300">NEXT TAP</span>}
                        {at != null && <span className="shrink-0 text-[10px] tabular-nums text-slate-400">{clock(at)}</span>}
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </>
        ) : (
          <p className="p-4 text-sm text-slate-500">Add a song, then paste its lyrics.</p>
        )}
      </div>

      {/* The wall, the controls and the look */}
      <div className="flex w-80 shrink-0 flex-col gap-2">
        <div className="h-20 shrink-0 overflow-hidden rounded-lg ring-1 ring-slate-800">
          <PixelPreview devices={shownWalls} subscribe={subscribe} labels={false} complete={engine.complete} />
        </div>
        {tapping ? (
          <div className="flex gap-1.5">
            <button onClick={undoTap} disabled={!tapping.next} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-40" title="Take the last tap back (←)">
              ↶
            </button>
            <button onClick={tapNow} disabled={!tapping.started} className="flex-1 rounded-md bg-rose-600 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-40" title="Tap as each line starts (Space or →)">
              {tapping.next < (songs.find((x) => x.id === tapping.songId)?.lines.length ?? 0) ? `Tap: line ${tapping.next + 1}` : 'Tap: end (dark)'}
            </button>
          </div>
        ) : (
        <div className="flex gap-1.5">
          <button onClick={() => step(-1)} disabled={!live} className="flex-1 rounded-md bg-slate-800 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-40" title="Previous line (←)">
            ◀ Back
          </button>
          <button
            onClick={blank}
            disabled={!live}
            className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-40 ${live?.blank ? 'bg-amber-500 text-black' : 'bg-slate-800 hover:bg-slate-700'}`}
            title="Dark for now, keeping the place (B)"
            aria-pressed={!!live?.blank}
          >
            Blank
          </button>
          <button onClick={() => step(1)} disabled={!live && !song} className="flex-[2] rounded-md bg-emerald-600 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40" title="Next line (→)">
            Next ▶
          </button>
        </div>
        )}
        <div className="flex h-4 items-center gap-1.5 text-xs text-slate-400">
          {live ? (
            <>
              <span className="min-w-0 flex-1 truncate" dir="auto">
                On the wall: {liveSong?.title}
              </span>
              <button onClick={() => engine.command({ type: 'lyricsStop' })} className="rounded px-2 py-0.5 hover:bg-slate-800">
                Take down
              </button>
            </>
          ) : (
            <span className="truncate" title="← → step and B blanks while this view is open">Next ▶ puts the selected song up · keys ← → B</span>
          )}
        </div>
        <div className="mt-auto grid grid-cols-2 gap-1.5 border-t border-slate-800 pt-2">
          <select value={lyrics.layout} onChange={(e) => setLyrics({ layout: e.target.value as LyricsSettings['layout'] })} className={sel} aria-label="Lines on the wall">
            <option value="auto">Fit: one or two lines</option>
            <option value="one">One big line</option>
            <option value="two">Two small lines</option>
          </select>
          <select value={lyrics.font} onChange={(e) => setLyrics({ font: e.target.value as PixelFontId })} className={sel} aria-label="Font for one line">
            {(['bold', 'large', 'tall'] as const).map((f) => (
              <option key={f} value={f}>
                {PIXEL_FONTS[f].name} ({PIXEL_FONTS[f].height} px)
              </option>
            ))}
          </select>
          <select value={lyrics.align} onChange={(e) => setLyrics({ align: e.target.value as LyricsSettings['align'] })} className={sel} aria-label="Alignment">
            <option value="center">Centered</option>
            <option value="start">Hebrew right, English left</option>
          </select>
          <select value={lyrics.transition} onChange={(e) => setLyrics({ transition: e.target.value as LyricsSettings['transition'] })} className={sel} aria-label="Transition">
            <option value="fade">Fade between lines</option>
            <option value="cut">Cut between lines</option>
          </select>
          <span className="flex items-center gap-1.5 text-xs">
            {lyrics.colorFrom !== 'effect' && (
              <input type="color" value={lyrics.color} onChange={(e) => setLyrics({ color: e.target.value })} className="h-6 w-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="Text color" />
            )}
            <select
              value={lyrics.colorFrom ?? 'set'}
              onChange={(e) => setLyrics({ colorFrom: e.target.value as LyricsSettings['colorFrom'] })}
              className={`${sel} min-w-0 flex-1`}
              aria-label="Where the text color comes from"
              title="Effect color: the words take the running ✨ effect's first color, e.g. the team color picked there"
            >
              <option value="set">Color</option>
              <option value="effect">Effect's color</option>
            </select>
          </span>
          <label className="flex items-center gap-1.5 text-xs" title="Hebrew vowel points (nikud). Off by default: they don't fit at this size.">
            <input type="checkbox" checked={lyrics.keepMarks} onChange={(e) => setLyrics({ keepMarks: e.target.checked })} className="accent-sky-400" />
            Keep nikud
          </label>
          {walls.length > 1 && (
            <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-slate-400">Show on</span>
              {walls.map((w) => (
                <label key={w.id} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={lyrics.deviceIds.length === 0 || lyrics.deviceIds.includes(w.id)}
                    onChange={(e) => {
                      const current = lyrics.deviceIds.length ? lyrics.deviceIds : walls.map((x) => x.id)
                      const next = e.target.checked ? [...current, w.id] : current.filter((id) => id !== w.id)
                      setLyrics({ deviceIds: next.length === walls.length ? [] : next })
                    }}
                    className="accent-sky-400"
                  />
                  {w.name}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
