import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type AudioAction, type PlaybackState, type Tile, trimOf } from '@shared/types'
import { autoTrimStart } from '@/audio/leveler'
import type { DesktopApi } from '../../../preload/api'
import type { WaveView } from '@/audio/engine'
import { isTypingTarget } from '@/lib/hotkeys'
import { imageUrl } from '@/lib/media'
import { cssColor } from '@/lib/theme'
import { NumberInput } from './Field'
import { parseTime } from './TimedCues'

type Handle = 'start' | 'end'
interface Span {
  start: number
  end: number
}

interface Props {
  /** The tiles on the board, in order, for Previous and Next. */
  tileIds: string[]
  tiles: Record<string, Tile>
  selectedId: string | null
  cuePlayback: PlaybackState
  api: DesktopApi
  getWaveView: (tileId: string) => Promise<WaveView>
  onPreviewFrom: (tileId: string, sec: number, until?: { sec: number; endFadeMs: number }) => void
  onStopPreview: (tileId: string) => void
  previewPosition: (tileId: string) => number | null
  onSelect: (tileId: string) => void
  /** Put the clipboard's picture on the tile. */
  onPasteImage: (tileId: string) => void
  /** What went wrong with the last picture, if anything. */
  imageMessage: string | null
  onClose: () => void
}

const audioOf = (tile: Tile | undefined): AudioAction | undefined => tile?.actions.find((a): a is AudioAction => a.type === 'audio')
const canTrim = (tile: Tile | undefined): boolean => !!tile && !tile.missing && tile.boardId === undefined && !!audioOf(tile)

const btn = 'whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-40'

/**
 * Edit mode's trim timeline: a wide, zoomable waveform under the board. Click
 * tiles (or Next) to go through them. Trims are non-destructive, saved on the
 * tile as you go, and heard on the cue output.
 */
export function TrimDock({ tileIds, tiles, selectedId, cuePlayback, api, getWaveView, onPreviewFrom, onStopPreview, previewPosition, onSelect, onPasteImage, imageMessage, onClose }: Props) {
  const tile = selectedId ? tiles[selectedId] : undefined
  const audio = audioOf(tile)
  const list = tileIds.filter((id) => canTrim(tiles[id]))
  const at = selectedId ? list.indexOf(selectedId) : -1
  const step = (d: number): void => {
    const next = at < 0 ? list[0] : list[at + d]
    if (next) onSelect(next)
  }

  const tilesRef = useRef(tiles)
  tilesRef.current = tiles
  /** Each step is one or more tiles' trims as they were (Auto-trim changes many at once). */
  const [undo, setUndo] = useState<{ tileId: string; start?: number; end?: number | null }[][]>([])
  const write = useCallback(
    (tileId: string, patch: Partial<AudioAction>) => {
      const t = tilesRef.current[tileId]
      if (t) void api.updateTile(tileId, { actions: t.actions.map((a) => (a.type === 'audio' ? { ...a, ...patch } : a)) })
    },
    [api]
  )
  const saveTrim = useCallback(
    (tileId: string, start: number | undefined, end: number | null) => {
      const before = audioOf(tilesRef.current[tileId])
      if (!before) return
      setUndo((u) => [...u.slice(-99), [{ tileId, start: before.trimStartSec, end: before.trimEndSec }]])
      write(tileId, { trimStartSec: start, trimEndSec: end })
    },
    [write]
  )
  const undoLast = (): void => {
    const last = undo[undo.length - 1]
    if (!last) return
    setUndo((u) => u.slice(0, -1))
    for (const t of last) write(t.tileId, { trimStartSec: t.start, trimEndSec: t.end ?? null })
    if (last.length === 1 && last[0].tileId !== selectedId) onSelect(last[0].tileId)
  }
  /** Sounds here that start with silence and have no start trim yet. */
  const autoable = list.filter((id) => autoTrimStart(tiles[id]) !== null)
  const autoTrimAll = (): void => {
    const step = autoable.map((id) => ({ tileId: id, start: audioOf(tiles[id])?.trimStartSec, end: audioOf(tiles[id])?.trimEndSec }))
    if (!step.length) return
    setUndo((u) => [...u.slice(-99), step])
    for (const id of autoable) write(id, { trimStartSec: autoTrimStart(tiles[id])! })
  }

  // Previous / Next and Undo from the keyboard. Runs before the app's own hotkeys.
  const keys = useRef({ step, undoLast })
  keys.current = { step, undoLast }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target)) return
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      if (plain && e.code === 'ArrowDown') keys.current.step(1)
      else if (plain && e.code === 'ArrowUp') keys.current.step(-1)
      else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === 'KeyZ') keys.current.undoLast()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <section className="flex shrink-0 flex-col gap-2 border-t border-slate-800 bg-slate-950 px-4 py-2" aria-label="Trim timeline">
      <div className="flex items-center gap-2">
        <h2 className="shrink-0 text-sm font-semibold">✂ Trim</h2>
        <button onClick={() => step(-1)} disabled={at === 0 || !list.length} className={btn} title="Previous sound (↑)">◀ Previous</button>
        <button onClick={() => step(1)} disabled={at === list.length - 1} className={btn} title="Next sound (↓)">Next ▶</button>
        {tile?.image && <img src={imageUrl(tile.image)} alt="" className="h-7 w-7 shrink-0 rounded object-cover" />}
        <span className="min-w-0 truncate text-sm font-medium text-slate-100">{tile ? tile.title : ''}</span>
        {at >= 0 && <span className="shrink-0 text-xs tabular-nums text-slate-500">{at + 1} of {list.length}</span>}
        {tile && (
          <button onClick={() => onPasteImage(tile.id)} className={btn} title="Put the picture you copied on this tile (⌘V)">📋 Paste image</button>
        )}
        {imageMessage && <span className="min-w-0 truncate text-xs text-amber-300" role="status">{imageMessage}</span>}
        <button
          onClick={autoTrimAll}
          disabled={!autoable.length}
          className={`ml-auto ${btn}`}
          title={
            autoable.length
              ? `Trim the silence before ${autoable.length} sound${autoable.length === 1 ? '' : 's'} on this board start (ones with no start trim yet). ⌘Z undoes it.`
              : 'Every sound on this board starts at once, or its start is already trimmed'
          }
        >
          ✨ Auto-trim{autoable.length ? ` ${autoable.length}` : ''}
        </button>
        <button onClick={undoLast} disabled={!undo.length} className={btn} title="Undo the last trim (⌘Z)">↶ Undo</button>
        <button onClick={onClose} className="shrink-0 rounded-md bg-sky-600 px-4 py-1 text-sm font-medium text-white hover:bg-sky-500">Done</button>
      </div>
      {tile && audio && canTrim(tile) ? (
        <Timeline
          key={`${tile.id}|${tile.mtimeMs}`}
          tileId={tile.id}
          audio={audio}
          playing={!!cuePlayback[tile.id]}
          getWaveView={getWaveView}
          onPreviewFrom={onPreviewFrom}
          onStopPreview={onStopPreview}
          previewPosition={previewPosition}
          autoStart={tile.loudness?.mtimeMs === tile.mtimeMs ? tile.loudness.startSec : undefined}
          onSave={saveTrim}
          onFade={(endFadeMs) => write(tile.id, { endFadeMs })}
        />
      ) : (
        <p className="flex h-[248px] items-center justify-center text-sm text-slate-400">
          {tile ? 'This tile has no sound to trim. Click another one.' : 'Click a tile to trim its sound.'}
        </p>
      )}
    </section>
  )
}

const RULER_PX = 18
const WAVE_PX = 160
const MAP_PX = 26
const GRAB_PX = 9
const MIN_LENGTH_SEC = 0.05
/** The closest zoom: this much time across the whole timeline. */
const MIN_VIEW_SEC = 0.02
/** Nudges are saved once the keys have been still this long, as one undo step. */
const NUDGE_SAVE_MS = 500

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const round = (sec: number): number => Math.round(sec * 1000) / 1000

/** 65.5 -> "1:05.500" */
function fine(sec: number, decimals = 3): string {
  const unit = 10 ** decimals
  const total = Math.round(sec * unit)
  const m = Math.floor(total / (60 * unit))
  return `${m}:${((total - m * 60 * unit) / unit).toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0')}`
}

interface TimelineProps {
  tileId: string
  audio: AudioAction
  playing: boolean
  getWaveView: Props['getWaveView']
  onPreviewFrom: Props['onPreviewFrom']
  onStopPreview: Props['onStopPreview']
  previewPosition: Props['previewPosition']
  /** Where the sound starts, from its measurement. */
  autoStart?: number
  onSave: (tileId: string, start: number | undefined, end: number | null) => void
  onFade: (ms: number) => void
}

function Timeline({ tileId, audio, playing, getWaveView, onPreviewFrom, onStopPreview, previewPosition, autoStart, onSave, onFade }: TimelineProps) {
  const [wave, setWave] = useState<WaveView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [trim, setTrim] = useState<Span>({ start: 0, end: 0 })
  const [view, setView] = useState<Span>({ start: 0, end: 1 })
  /** The handle the arrow keys move: the last one touched. */
  const [active, setActive] = useState<Handle>('start')
  const [width, setWidth] = useState(0)
  /** Where Space paused or a click put it, in file seconds; the playhead waits there. */
  const [pausedAt, setPausedAt] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const map = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const mapHead = useRef<HTMLDivElement>(null)

  const duration = wave?.durationSec ?? 0
  // The saved trim as it is now: the waveform loads after the first render, and an
  // Auto trim (or another window) may have changed it in the meantime.
  const latestAudio = useRef(audio)
  latestAudio.current = audio
  const savedTrim = (d: number): Span => {
    const [s, e] = trimOf(latestAudio.current)
    return { start: Math.min(s, d), end: Math.min(e ?? d, d) }
  }

  useEffect(() => {
    let live = true
    getWaveView(tileId).then(
      (w) => {
        if (!live) return
        setWave(w)
        setTrim(savedTrim(w.durationSec))
        setView({ start: 0, end: w.durationSec })
      },
      (err) => live && setError(String(err))
    )
    return () => {
      live = false
      onStopPreview(tileId)
    }
  }, [])

  // The latest values, for listeners and timers that outlive a render.
  const now = useRef({ trim, view, duration, width, active, playing, pausedAt, endFadeMs: audio.endFadeMs ?? 0, onSave })
  now.current = { trim, view, duration, width, active, playing, pausedAt, endFadeMs: audio.endFadeMs ?? 0, onSave }

  // ---- saving ----
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const drag = useRef<{ kind: Handle | 'press'; x: number; view: Span; moved: boolean } | null>(null)
  const flush = useCallback(() => {
    if (!saveTimer.current) return
    clearTimeout(saveTimer.current)
    saveTimer.current = null
    const { trim: t, duration: d, onSave: save } = now.current
    save(tileId, t.start > 0.001 ? round(t.start) : undefined, t.end < d - 0.001 ? round(t.end) : null)
  }, [tileId])
  const saveSoon = (ms: number): void => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(flush, ms)
  }
  useEffect(() => flush, [flush]) // going to another tile saves a nudge still waiting

  // Undo, Reset or another window changed the saved trim: show it.
  useEffect(() => {
    if (wave && !drag.current && !saveTimer.current) setTrim(savedTrim(wave.durationSec))
  }, [audio.trimStartSec, audio.trimEndSec])

  /** Move one handle, keeping it inside the file and clear of the other one. */
  const place = (h: Handle, sec: number): Span => {
    const { trim: t, duration: d } = now.current
    const gap = Math.min(MIN_LENGTH_SEC, d)
    const next = h === 'start' ? { start: clamp(sec, 0, t.end - gap), end: t.end } : { start: t.start, end: clamp(sec, t.start + gap, d) }
    now.current.trim = next // so held-down nudges add up between renders
    setTrim(next)
    setActive(h)
    return next
  }

  // ---- view ----
  const showSpan = (start: number, length: number): void => {
    const { duration: d } = now.current
    const len = clamp(length, Math.min(MIN_VIEW_SEC, d), d)
    const s = clamp(start, 0, d - len)
    const next = { start: s, end: s + len }
    now.current.view = next
    setView(next)
  }
  /** Zoom by a factor (below 1 is closer), keeping the time at `at` in place. */
  const zoomBy = (factor: number, at?: number): void => {
    const { view: v, trim: t, active: h } = now.current
    const len = v.end - v.start
    // From the buttons: around the active handle if it's in sight, else the middle.
    const anchor = at ?? (t[h] >= v.start && t[h] <= v.end ? t[h] : (v.start + v.end) / 2)
    const nextLen = clamp(len * factor, Math.min(MIN_VIEW_SEC, now.current.duration), now.current.duration)
    showSpan(anchor - ((anchor - v.start) / len) * nextLen, nextLen)
  }
  const closeUp = (h: Handle): void => {
    setActive(h)
    const { trim: t, view: v } = now.current
    const len = Math.min(1, v.end - v.start)
    showSpan(t[h] - len / 2, len)
  }

  // ---- listening (cue output) ----
  const play = (from: number): void => {
    const { trim: t, endFadeMs } = now.current
    setPausedAt(null)
    // From inside the kept part, stop at the trimmed end just as the tile will.
    onPreviewFrom(tileId, from, from < t.end - 0.001 ? { sec: t.end, endFadeMs } : undefined)
  }
  const playEnd = (): void => play(Math.max(now.current.trim.start, now.current.trim.end - 2))
  const playhead = (): number | null => previewPosition(tileId) ?? now.current.pausedAt
  /** Space: pause where it is, then carry on from there. */
  const toggle = (): void => {
    const sec = previewPosition(tileId)
    if (sec === null) return play(now.current.pausedAt ?? now.current.trim.start)
    park(sec)
  }
  /** Leave the playhead waiting at a point, silent, for Space to play from. */
  const park = (sec: number): void => {
    setPausedAt(sec)
    onStopPreview(tileId)
  }

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [wave])

  // Scroll to zoom at the pointer, sideways (or Shift) to move along. Native, because React's wheel events can't be cancelled.
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    e.preventDefault()
    const { view: v, width: w } = now.current
    if (!w) return
    const len = v.end - v.start
    const sideways = !e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
    if (sideways) return showSpan(v.start + ((e.deltaX || e.deltaY) / w) * len, len)
    const r = canvas.current!.getBoundingClientRect()
    const at = v.start + clamp((e.clientX - r.left) / r.width, 0, 1) * len
    // A pinch sends small deltas, so it counts for more.
    zoomBy(Math.exp(clamp(e.deltaY, -60, 60) * (e.ctrlKey ? 0.015 : 0.005)), at)
  }
  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = (e: WheelEvent): void => wheel.current(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [wave])

  // ---- keyboard ----
  const onKey = useRef<(e: KeyboardEvent) => boolean>(() => false)
  onKey.current = (e) => {
    if (!wave || isTypingTarget(e.target) || e.metaKey || e.ctrlKey) return false
    const nudge = (dir: number): boolean => {
      const h = now.current.active
      place(h, now.current.trim[h] + dir * (e.altKey ? 0.001 : e.shiftKey ? 0.1 : 0.01))
      saveSoon(NUDGE_SAVE_MS)
      return true
    }
    if (e.code === 'ArrowLeft') return nudge(-1)
    if (e.code === 'ArrowRight') return nudge(1)
    if (e.altKey || e.shiftKey) return false
    if (e.code === 'Space') {
      if (!e.repeat) toggle()
      return true
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (!e.repeat) play(now.current.trim.start)
      return true
    }
    if (e.code === 'KeyI' || e.code === 'KeyO') {
      const sec = playhead()
      if (sec !== null && !e.repeat) {
        place(e.code === 'KeyI' ? 'start' : 'end', sec)
        saveSoon(0)
      }
      return true
    }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') return (zoomBy(0.5), true)
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') return (zoomBy(2), true)
    if (e.code === 'Digit0') return (showSpan(0, now.current.duration), true)
    return false
  }
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (!onKey.current(e)) return
      e.preventDefault()
      e.stopImmediatePropagation() // the app's own hotkeys (Space is GO, letters play tiles) wait until trimming is done
    }
    // Keep Space from also clicking whichever button has focus.
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) e.preventDefault()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
    }
  }, [])

  // ---- drawing ----
  useLayoutEffect(() => {
    const c = canvas.current
    if (!c || !wave || !width) return
    const g = fit(c, width, RULER_PX + WAVE_PX)
    const len = view.end - view.start
    const x = (sec: number): number => ((sec - view.start) / len) * width
    const sx = x(trim.start)
    const ex = x(trim.end)

    // Ruler: the smallest round step that leaves room for its labels.
    const every = TICKS.find((t) => (t / len) * width >= 80) ?? TICKS[TICKS.length - 1]
    const decimals = every >= 1 ? 0 : every >= 0.1 ? 1 : every >= 0.01 ? 2 : 3
    g.font = '10px ui-monospace, monospace'
    g.textBaseline = 'middle'
    for (let k = Math.ceil(view.start / every - 1e-6); k * every <= view.end + 1e-9; k++) {
      const px = x(k * every)
      g.fillStyle = cssColor('--color-slate-800')
      g.fillRect(px, RULER_PX, 1, WAVE_PX)
      g.fillStyle = cssColor('--color-slate-400')
      g.fillRect(px, RULER_PX - 5, 1, 5)
      g.fillText(fine(k * every, decimals), px + 4, RULER_PX / 2)
    }

    g.fillStyle = cssColor('--accent')
    g.globalAlpha = 0.12
    g.fillRect(sx, RULER_PX, ex - sx, WAVE_PX)
    g.globalAlpha = 1
    drawWave(g, wave.range(view.start, view.end, width), RULER_PX, WAVE_PX, sx, ex)

    for (const h of ['start', 'end'] as const) {
      const hx = h === 'start' ? sx : ex
      if (hx < -20 || hx > width + 20) continue
      g.fillStyle = '#fbbf24'
      g.globalAlpha = h === active ? 1 : 0.7
      g.fillRect(hx - 1, RULER_PX, 2, WAVE_PX)
      // The flag points into the kept part, so the handles are told apart even at the file's edges.
      const flag = h === 'start' ? hx : hx - 14
      g.fillRect(flag, RULER_PX, 14, 16)
      g.fillStyle = '#000'
      g.textAlign = 'center'
      g.fillText(h === 'start' ? '[' : ']', flag + 7, RULER_PX + 8)
      g.textAlign = 'start'
      g.globalAlpha = 1
    }
  }, [wave, width, view, trim, active])

  // The whole file in miniature, with the part on screen framed.
  useLayoutEffect(() => {
    const c = map.current
    if (!c || !wave || !width) return
    const g = fit(c, width, MAP_PX)
    const x = (sec: number): number => (sec / duration) * width
    drawWave(g, wave.range(0, duration, width), 0, MAP_PX, x(trim.start), x(trim.end))
    g.strokeStyle = cssColor('--color-slate-200')
    g.lineWidth = 1.5
    g.strokeRect(x(view.start) + 1, 1, Math.max(4, x(view.end) - x(view.start) - 2), MAP_PX - 2)
  }, [wave, width, view, trim])

  // The playhead moves every frame while playing, outside React, and waits in place while paused.
  useEffect(() => {
    if (!playing && pausedAt === null) return
    let raf = 0
    const tick = (): void => {
      const sec = playhead()
      const { view: v, duration: d, width: w } = now.current
      const px = sec === null ? -1 : ((sec - v.start) / (v.end - v.start)) * w
      if (head.current) {
        head.current.style.display = px >= 0 && px <= w ? 'block' : 'none'
        head.current.style.transform = `translateX(${px}px)`
      }
      if (mapHead.current) {
        mapHead.current.style.display = sec === null ? 'none' : 'block'
        mapHead.current.style.transform = `translateX(${((sec ?? 0) / d) * w}px)`
      }
      if (now.current.playing) raf = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(raf)
      for (const el of [head.current, mapHead.current]) if (el) el.style.display = 'none'
    }
    // While paused nothing ticks, so it's redrawn when the view changes.
  }, [playing, pausedAt, playing ? null : view, playing ? null : width])

  if (error) return <p className="flex h-[248px] items-center justify-center text-sm text-red-400">Couldn’t load the sound: {error}</p>
  if (!wave) return <div className="h-[248px] animate-pulse rounded-md bg-slate-900" />

  const len = view.end - view.start
  const xOf = (sec: number): number => ((sec - view.start) / len) * width
  const handleAt = (px: number): Handle | null => {
    const ds = Math.abs(px - xOf(trim.start))
    const de = Math.abs(px - xOf(trim.end))
    if (Math.min(ds, de) > GRAB_PX) return null
    return ds < de ? 'start' : 'end'
  }
  const pxAt = (e: React.PointerEvent): number => e.clientX - canvas.current!.getBoundingClientRect().left
  const trimmed = trim.start > 0.001 || trim.end < duration - 0.001
  // Zoom slider: 0 shows the whole file, 1 the closest view, in equal steps of magnification.
  const zoomRange = Math.log(duration / Math.min(MIN_VIEW_SEC, duration)) || 1
  const moveMap = (e: React.PointerEvent): void => {
    const r = map.current!.getBoundingClientRect()
    showSpan(((e.clientX - r.left) / r.width) * duration - len / 2, len)
  }
  const endDrag = (): void => {
    const d = drag.current
    drag.current = null
    if (!d || d.kind === 'press') return
    if (d.moved) saveSoon(0)
  }

  return (
    <>
      <div ref={box} className="relative select-none overflow-hidden rounded-md bg-slate-900">
        <canvas
          ref={canvas}
          className="block w-full cursor-pointer touch-none"
          style={{ height: RULER_PX + WAVE_PX }}
          aria-label="Waveform. Drag the yellow handles to trim, click to move the playhead, drag to move along, scroll to zoom."
          onPointerDown={(e) => {
            if (e.button !== 0) return
            const h = handleAt(pxAt(e))
            if (h) setActive(h)
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { kind: h ?? 'press', x: pxAt(e), view, moved: false }
          }}
          onPointerMove={(e) => {
            const px = pxAt(e)
            const d = drag.current
            if (!d) {
              e.currentTarget.style.cursor = handleAt(px) ? 'ew-resize' : 'pointer'
              return
            }
            if (!d.moved && Math.abs(px - d.x) < 3) return
            d.moved = true
            if (d.kind === 'press') {
              e.currentTarget.style.cursor = 'grabbing'
              return showSpan(d.view.start - ((px - d.x) / width) * len, len)
            }
            // Past the edge of the timeline, bring more of the file into view.
            if (px < 0) showSpan(view.start + (px / width) * len * 0.2, len)
            else if (px > width) showSpan(view.start + ((px - width) / width) * len * 0.2, len)
            const v = now.current.view
            place(d.kind, v.start + (clamp(px, 0, width) / width) * len)
          }}
          onPointerUp={(e) => {
            const d = drag.current
            endDrag()
            if (!d) return
            if (d.kind === 'press') {
              if (!d.moved) park(clamp(view.start + (pxAt(e) / width) * len, 0, duration))
            } else if (d.moved) {
              // Hear the result right away: from the new start, or the run-up to the new end.
              if (d.kind === 'start') play(now.current.trim.start)
              else playEnd()
            }
          }}
          onPointerCancel={endDrag}
        />
        <canvas
          ref={map}
          className="mt-px block w-full cursor-pointer touch-none border-t border-slate-800"
          style={{ height: MAP_PX }}
          aria-label="The whole sound. Click or drag to move the view."
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            moveMap(e)
          }}
          onPointerMove={(e) => e.buttons & 1 && moveMap(e)}
        />
        <div ref={head} className="pointer-events-none absolute left-0 hidden w-px bg-white" style={{ top: RULER_PX, height: WAVE_PX }} />
        <div ref={mapHead} className="pointer-events-none absolute bottom-0 left-0 hidden w-px bg-white" style={{ height: MAP_PX }} />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
        <div className="flex items-center gap-1">
          <button onClick={toggle} className={`${btn} w-20`} title="Play on the cue output, or pause where it is (Space)">{playing ? '❚❚ Pause' : '▶ Play'}</button>
          <button onClick={() => play(now.current.trim.start)} className={btn} title="Play from the trimmed start (Enter)">⏮ From start</button>
          <button onClick={playEnd} className={btn} title="Listen to the last 2 seconds before the end">▶ End</button>
        </div>
        {(['start', 'end'] as const).map((h) => (
          <div key={h} className="flex items-center gap-1">
            <button
              onClick={() => closeUp(h)}
              className={`${btn} ${active === h ? 'ring-1 ring-amber-400' : ''}`}
              title={`Zoom in on the ${h}. The arrow keys then move it.`}
            >
              {h === 'start' ? '[ Start' : 'End ]'}
            </button>
            <FineTime
              label={h === 'start' ? 'Start time' : 'End time'}
              value={trim[h]}
              onCommit={(sec) => {
                place(h, sec)
                saveSoon(0)
              }}
            />
            <button
              onClick={() => {
                const sec = playhead()
                if (sec === null) return
                place(h, sec)
                saveSoon(0)
              }}
              disabled={!playing && pausedAt === null}
              className={btn}
              title={`Put the ${h} where the playhead is (${h === 'start' ? 'I' : 'O'})`}
            >
              Set here
            </button>
            {h === 'start' && (
              <button
                onClick={() => {
                  if (autoStart === undefined) return
                  place('start', autoStart)
                  saveSoon(0)
                }}
                disabled={autoStart === undefined}
                className={btn}
                title={
                  autoStart === undefined
                    ? 'Still measuring this sound'
                    : autoStart > 0
                      ? `Start just before the sound gets audible (${autoStart.toFixed(3)} s)`
                      : 'This sound starts at once: Auto puts the start at 0'
                }
              >
                ✨ Auto
              </button>
            )}
          </div>
        ))}
        <label className="flex items-center gap-1" title="Fade out just before the end">
          End fade
          <NumberInput className="w-16 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100" min={0} step={50} value={audio.endFadeMs ?? 0} onCommit={onFade} />
          ms
        </label>
        <span className="tabular-nums">
          Plays {(trim.end - trim.start).toFixed(2)} s of {duration.toFixed(2)} s
        </span>
        {trimmed && (
          <button
            onClick={() => {
              setTrim({ start: 0, end: duration })
              now.current.trim = { start: 0, end: duration }
              saveSoon(0)
            }}
            className="rounded-md px-2 py-1 hover:bg-slate-800 hover:text-slate-100"
          >
            Reset trim
          </button>
        )}
        <div className="ml-auto flex items-center gap-1" role="group" aria-label="Zoom">
          <button onClick={() => zoomBy(2)} className={btn} title="Zoom out (−)" aria-label="Zoom out">−</button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={Math.log(duration / len) / zoomRange}
            onChange={(e) => zoomBy((duration * Math.exp(-Number(e.target.value) * zoomRange)) / len)}
            onPointerUp={(e) => e.currentTarget.blur()} // give the arrow keys back to the handles
            className="w-40 accent-sky-400"
            aria-label="Zoom"
          />
          <button onClick={() => zoomBy(0.5)} className={btn} title="Zoom in (+)" aria-label="Zoom in">+</button>
          <button onClick={() => showSpan(0, duration)} className={btn} title="Show the whole sound (0)">Fit</button>
        </div>
        <p className="basis-full text-[11px] text-slate-500">
          Click to move the playhead, Space to play and pause, Enter to play from the start. Scroll to zoom, drag to move along. ← → move the highlighted handle 10 ms (Shift 100 ms, Option 1 ms). ↑ ↓ change sound.
        </p>
      </div>
    </>
  )
}

const TICKS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]

/** Size a canvas for the screen's pixel density and clear it. */
function fit(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1
  c.width = w * dpr
  c.height = h * dpr
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  return g
}

/** One column per pixel from min/max pairs: accent inside [sx, ex], grey outside. */
function drawWave(g: CanvasRenderingContext2D, range: Float32Array, top: number, height: number, sx: number, ex: number): void {
  const mid = top + height / 2
  const half = height / 2 - 2
  const accent = cssColor('--accent')
  const dim = cssColor('--color-slate-600')
  for (let i = 0; i < range.length / 2; i++) {
    const y0 = mid - clamp(range[i * 2 + 1], -1, 1) * half
    const y1 = mid - clamp(range[i * 2], -1, 1) * half
    g.fillStyle = i + 0.5 >= sx && i + 0.5 <= ex ? accent : dim
    g.fillRect(i, y0, 1, Math.max(1, y1 - y0))
  }
}

/** A time to the millisecond, saved on Enter or when leaving the field. */
function FineTime({ label, value, onCommit }: { label: string; value: number; onCommit: (sec: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      className="w-24 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
      value={draft ?? fine(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const sec = draft === null ? null : parseTime(draft)
        setDraft(null)
        if (sec !== null) onCommit(sec)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      aria-label={label}
    />
  )
}
