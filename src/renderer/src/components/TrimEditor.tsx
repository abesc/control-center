import { useEffect, useRef, useState } from 'react'
import type { AudioAction, TilePlayback } from '@shared/types'
import { field, label } from './ActionEditor'
import { NumberInput } from './Field'
import { formatTime, TimeInput } from './TimedCues'
import { cssColor } from '@/lib/theme'

interface Props {
  tileId: string
  audio: AudioAction
  playback?: TilePlayback
  cuePlayback?: TilePlayback
  getWaveform: (tileId: string) => Promise<{ peaks: number[]; durationSec: number }>
  onPreviewFrom: (sec: number) => void
  onStopPreview: () => void
  onChange: (patch: Partial<AudioAction>) => void
  /** Where the sound starts, from its measurement, for ✨ Auto start. */
  autoStart?: number
}

const HEIGHT = 72
const HANDLE_GRAB_PX = 10
const MIN_LENGTH_SEC = 0.05

/**
 * Non-destructive trim: drag the handles to choose the part of the file this
 * tile plays. Click anywhere else to hear the file from there on the cue
 * output. The audio file itself is never changed.
 */
export function TrimEditor({ tileId, audio, playback, cuePlayback, getWaveform, onPreviewFrom, onStopPreview, onChange, autoStart }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [wave, setWave] = useState<{ peaks: number[]; durationSec: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // While dragging, show the handle moving without sending every step to the store.
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null)
  const dragging = useRef<'start' | 'end' | null>(null)

  useEffect(() => {
    let live = true
    setWave(null)
    setError(null)
    getWaveform(tileId).then(
      (w) => live && setWave(w),
      (err) => live && setError(String(err))
    )
    return () => {
      live = false
    }
  }, [tileId, getWaveform])

  // Once the saved trim changes (or another tile is shown), drop the drag draft.
  useEffect(() => {
    if (!dragging.current) setDraft(null)
  }, [audio.trimStartSec, audio.trimEndSec, tileId])

  const duration = wave?.durationSec ?? 0
  const start = draft?.start ?? Math.min(audio.trimStartSec ?? 0, duration)
  const end = draft?.end ?? Math.min(audio.trimEndSec ?? duration, duration)
  const trimmed = (audio.trimStartSec ?? 0) > 0 || (audio.trimEndSec ?? null) !== null

  // Draw the waveform, the kept region, the handles and the playheads.
  useEffect(() => {
    const c = canvas.current
    if (!c || !wave) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    c.width = w * dpr
    c.height = HEIGHT * dpr
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    g.clearRect(0, 0, w, HEIGHT)
    const x = (sec: number): number => (duration ? (sec / duration) * w : 0)
    const sx = x(start)
    const ex = x(end)

    const accent = cssColor('--accent')
    const dim = cssColor('--color-slate-600')
    g.globalAlpha = 0.12
    g.fillStyle = accent
    g.fillRect(sx, 0, ex - sx, HEIGHT)
    g.globalAlpha = 1
    const n = wave.peaks.length
    const bar = w / n
    const mid = HEIGHT / 2
    for (let i = 0; i < n; i++) {
      const px = i * bar
      const h = Math.max(1, wave.peaks[i] * (HEIGHT - 6))
      g.fillStyle = px + bar / 2 >= sx && px + bar / 2 <= ex ? accent : dim
      g.fillRect(px, mid - h / 2, Math.max(1, bar - 0.5), h)
    }
    for (const hx of [sx, ex]) {
      g.fillStyle = '#fbbf24'
      g.fillRect(hx - 1, 0, 2, HEIGHT)
      g.fillRect(hx - 5, 0, 10, 8)
    }
    for (const [pb, color] of [
      [playback, cssColor('--color-slate-100')],
      [cuePlayback, cssColor('--color-sky-300')]
    ] as const) {
      if (!pb) continue
      g.fillStyle = color
      g.fillRect(x(pb.positionSec) - 1, 0, 2, HEIGHT)
    }
  }, [wave, start, end, duration, playback, cuePlayback])

  const secAt = (e: React.PointerEvent): number => {
    const r = canvas.current!.getBoundingClientRect()
    return Math.min(duration, Math.max(0, ((e.clientX - r.left) / r.width) * duration))
  }
  const pxOf = (sec: number): number => (duration ? (sec / duration) * canvas.current!.getBoundingClientRect().width : 0)

  const commit = (s: number, e: number): void =>
    onChange({
      trimStartSec: s > 0.001 ? round(s) : undefined,
      trimEndSec: e < duration - 0.001 ? round(e) : null
    })

  return (
    <div>
      <span className={label}>Trim</span>
      {error ? (
        <p className="text-xs text-red-400">Couldn't load the waveform: {error}</p>
      ) : !wave ? (
        <div className="h-[72px] animate-pulse rounded-md bg-slate-900" />
      ) : (
        <canvas
          ref={canvas}
          className="h-[72px] w-full cursor-pointer touch-none rounded-md bg-slate-900"
          aria-label="Waveform. Drag the yellow handles to trim; click to listen from that point."
          onPointerDown={(e) => {
            const at = secAt(e)
            const px = e.clientX - canvas.current!.getBoundingClientRect().left
            const nearStart = Math.abs(px - pxOf(start)) <= HANDLE_GRAB_PX
            const nearEnd = Math.abs(px - pxOf(end)) <= HANDLE_GRAB_PX
            if (nearStart || nearEnd) {
              // Prefer the closer handle when both are in reach.
              dragging.current = nearStart && (!nearEnd || Math.abs(px - pxOf(start)) < Math.abs(px - pxOf(end))) ? 'start' : 'end'
              e.currentTarget.setPointerCapture(e.pointerId)
              setDraft({ start, end })
            } else {
              onPreviewFrom(at)
            }
          }}
          onPointerMove={(e) => {
            if (!dragging.current || !draft) return
            const at = secAt(e)
            setDraft(
              dragging.current === 'start'
                ? { start: Math.min(at, draft.end - MIN_LENGTH_SEC), end: draft.end }
                : { start: draft.start, end: Math.max(at, draft.start + MIN_LENGTH_SEC) }
            )
          }}
          onPointerUp={() => {
            if (dragging.current && draft) {
              commit(draft.start, draft.end)
              // Hear the result right away: from the new start, or the last 2 s before the new end.
              onPreviewFrom(dragging.current === 'start' ? draft.start : Math.max(draft.start, draft.end - 2))
            }
            // Keep showing the draft until the saved trim comes back (see the effect
            // above), so the handle doesn't jump back for a moment.
            dragging.current = null
          }}
        />
      )}
      {wave && (
        <>
          <p className="mt-1 text-xs text-slate-400">
            Plays {formatTime(start)} → {formatTime(end)} ({(end - start).toFixed(1)} s of {duration.toFixed(1)} s). Drag the yellow
            handles; click elsewhere to listen (cue output).
          </p>
          <div className="mt-2 grid grid-cols-[auto_auto_1fr] items-end gap-2">
            <label>
              <span className={label}>Start</span>
              <TimeInput value={start} onCommit={(s) => commit(Math.min(Math.max(0, s), end - MIN_LENGTH_SEC), end)} />
            </label>
            <label>
              <span className={label}>End</span>
              <TimeInput value={end} onCommit={(e) => commit(start, Math.max(Math.min(duration, e), start + MIN_LENGTH_SEC))} />
            </label>
            <label>
              <span className={label}>Fade at end (ms)</span>
              <NumberInput className={field} min={0} step={100} value={audio.endFadeMs ?? 0} onCommit={(endFadeMs) => onChange({ endFadeMs })} />
            </label>
          </div>
          <div className="mt-2 flex gap-2">
            <button onClick={() => onPreviewFrom(start)} className="whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700" title="Listen from the trimmed start">▶ Start</button>
            <button onClick={() => onPreviewFrom(Math.max(start, end - 2))} className="whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700" title="Listen to the last 2 seconds before the trimmed end">▶ End</button>
            <button onClick={onStopPreview} className="whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700">■ Stop</button>
            {autoStart !== undefined && (
              <button
                onClick={() => commit(Math.min(autoStart, end - MIN_LENGTH_SEC), end)}
                className="whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700"
                title={autoStart > 0 ? `Start just before the sound gets audible (${autoStart.toFixed(3)} s)` : 'This sound starts at once: puts the start at 0'}
              >
                ✨ Auto start
              </button>
            )}
            {trimmed && (
              <button
                onClick={() => onChange({ trimStartSec: undefined, trimEndSec: null })}
                className="ml-auto whitespace-nowrap rounded-md px-2.5 py-1 text-xs text-slate-400 hover:bg-slate-800"
              >
                Reset trim
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function round(sec: number): number {
  return Math.round(sec * 1000) / 1000
}
