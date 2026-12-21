import { useCallback, useEffect, useRef, useState } from 'react'
import { type AppState, type LyricsSettings, type PixelFontId, type Song } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl } from '@/lib/pixels/engine'
import { PIXEL_FONTS } from '@/lib/pixels/fonts.generated'
import { cleanLine, isRtl } from '@/lib/pixels/text'
import { usePixelLive } from '@/lib/pixels/usePixels'
import { isTypingTarget } from '@/lib/hotkeys'
import { TextInput } from './Field'
import { PixelPreview } from './PixelPreview'

const sel = 'rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs'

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
  const keys = useRef({ step, blank })
  keys.current = { step, blank }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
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
