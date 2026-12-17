import { useRef, useState } from 'react'
import { type AudioAction, type PlaybackState, type Tile, trimOf } from '@shared/types'

/** Sounds at least this long get a timeline; short effects would only flicker past. */
const MIN_TIMELINE_SEC = 5

interface Props {
  tiles: Record<string, Tile>
  playback: PlaybackState
  onSeek: (tileId: string, sec: number) => void
  onPauseResume: (tileId: string) => void
  onStop: (tileId: string) => void
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * A timeline for each longer sound that's playing: click or drag to jump, pause, stop.
 * The bar keeps its place and height whether or not anything plays, and several sounds share the row,
 * so the board never moves or gets covered under the pointer. Phones are too short for that: there it
 * shows only while something plays, one sound per row.
 */
export function NowPlaying({ tiles, playback, onSeek, onPauseResume, onStop }: Props) {
  const rows = Object.entries(playback).filter(([id, p]) => tiles[id] && p.durationSec >= MIN_TIMELINE_SEC)
  return (
    <section
      aria-label="Now playing"
      className={`shrink-0 grid-cols-1 gap-x-6 gap-y-3 overflow-y-auto border-t border-slate-800 bg-slate-950 px-4 py-3 sm:grid sm:h-[61px] sm:grid-cols-[repeat(auto-fit,minmax(22rem,1fr))] ${rows.length ? 'grid' : 'hidden'}`}
    >
      {!rows.length && <p className="self-center text-xs text-slate-500">Longer sounds show their timeline here while they play.</p>}
      {rows.map(([id, p]) => (
        <Row key={id} tile={tiles[id]} p={p} onSeek={(sec) => onSeek(id, sec)} onPauseResume={() => onPauseResume(id)} onStop={() => onStop(id)} />
      ))}
    </section>
  )
}

function Row({
  tile,
  p,
  onSeek,
  onPauseResume,
  onStop
}: {
  tile: Tile
  p: PlaybackState[string]
  onSeek: (sec: number) => void
  onPauseResume: () => void
  onStop: () => void
}) {
  const audio = tile.actions.find((a): a is AudioAction => a.type === 'audio')
  const [start] = trimOf(audio)
  const bar = useRef<HTMLDivElement>(null)
  // While dragging, show where you'd land; jump on release.
  const [scrub, setScrub] = useState<number | null>(null)
  const fracAt = (clientX: number): number => {
    const r = bar.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width))
  }
  const frac = scrub ?? p.progress
  const elapsed = frac * p.durationSec
  const cues = (audio?.cues ?? []).map((c) => (c.atSec - start) / p.durationSec).filter((f) => f >= 0 && f <= 1)

  return (
    // Phones: title row with buttons, then a full-width timeline. Wider: one row.
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <button
        onClick={onPauseResume}
        className={`h-8 w-8 shrink-0 rounded-full text-sm ${p.paused ? 'bg-amber-400 text-black' : 'bg-slate-800 text-white hover:bg-slate-700'}`}
        aria-label={p.paused ? `Resume ${tile.title}` : `Pause ${tile.title}`}
      >
        {p.paused ? '▶' : '❚❚'}
      </button>
      <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
        <p className="truncate text-sm font-medium text-slate-100">
          {tile.emoji} {tile.title}
        </p>
        <p className="text-xs tabular-nums text-slate-400">
          {clock(elapsed)} / {clock(p.durationSec)} · −{clock(p.durationSec - elapsed)}
        </p>
      </div>
      <div
        ref={bar}
        role="slider"
        aria-label={`Position in ${tile.title}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(p.durationSec)}
        aria-valuenow={Math.round(elapsed)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(start + Math.min(p.durationSec, elapsed + 5))
          if (e.key === 'ArrowLeft') onSeek(start + Math.max(0, elapsed - 5))
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setScrub(fracAt(e.clientX))
        }}
        onPointerMove={(e) => scrub !== null && setScrub(fracAt(e.clientX))}
        onPointerUp={(e) => {
          if (scrub === null) return
          onSeek(start + fracAt(e.clientX) * p.durationSec)
          setScrub(null)
        }}
        className="relative order-last h-7 min-w-0 basis-full cursor-pointer touch-none rounded-md bg-slate-800 sm:order-none sm:h-6 sm:flex-1 sm:basis-0"
      >
        <div className="absolute inset-y-0 left-0 rounded-md" style={{ width: `${frac * 100}%`, backgroundColor: tile.color }} />
        {cues.map((f, i) => (
          <span key={i} className="absolute inset-y-0 w-0.5 bg-amber-300" style={{ left: `${f * 100}%` }} />
        ))}
        <span className="absolute inset-y-0 w-0.5 bg-white" style={{ left: `${frac * 100}%` }} />
      </div>
      <button onClick={onStop} className="h-8 w-8 shrink-0 rounded-full sm:order-last bg-slate-800 text-sm text-white hover:bg-red-700" aria-label={`Stop ${tile.title}`}>
        ■
      </button>
    </div>
  )
}
