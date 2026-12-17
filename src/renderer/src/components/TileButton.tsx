import { useMemo } from 'react'
import { ACTION_ICONS, type PhotoTileSettings, type PlayingHighlight, type Tile, type TileDisplay, type TilePlayback, type TileStyle, highlightShadow, playLengthSec } from '@shared/types'
import { WAVE_CHARS } from '@/audio/loudness'
import { formatHotkey } from '@/lib/hotkeys'
import { imageUrl } from '@/lib/media'

const SPAN: Record<Tile['tileSize'], string> = {
  '1x1': '',
  '2x1': 'col-span-2',
  '1x2': 'row-span-2',
  '2x2': 'col-span-2 row-span-2'
}

interface Props {
  tile: Tile
  display: TileDisplay
  highlight: PlayingHighlight
  /** 'minimal': one surface color, waveform, title top-left. 'photo': the same, over the picture. Only the drawing differs. */
  tileStyle: TileStyle
  photoTile: PhotoTileSettings
  /** Width of one grid cell, so text and emoji scale with zoom. */
  cellPx: number
  playback?: TilePlayback
  cuePlaying?: boolean
  selected?: boolean
  editing?: boolean
  onPress: (e: React.PointerEvent) => void
  /** MIDI mapping mode: the pad this tile answers to ('' = none yet). Undefined hides the badge. */
  midiBadge?: string
  /** MIDI mapping mode: this tile is waiting for a pad press. */
  armed?: boolean
  /** Being dragged to a new place: shown faded where it will land. */
  dimmed?: boolean
  dragProps?: React.HTMLAttributes<HTMLButtonElement> & { draggable?: boolean }
}

export function fileNameOf(tile: Tile): string {
  return tile.path ? (tile.path.split('/').pop() ?? '').replace(/\.[^.]+$/, '') : ''
}

export function TileButton(props: Props) {
  const tile = props.tileStyle === 'colorful' ? <ColorfulTile {...props} /> : <MinimalTile {...props} />
  if (props.midiBadge === undefined) return tile
  // Mapping mode: wrap the tile so the badge and "waiting" ring sit on top of either style.
  return (
    <div className={`relative min-h-0 ${SPAN[props.tile.tileSize]} ${props.armed ? 'animate-pulse' : ''}`}>
      <div className="flex h-full [&>button]:h-full [&>button]:w-full">{tile}</div>
      <span
        className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full shadow-lg ${
          props.armed
            ? 'bg-sky-500 px-3 py-1 text-xs font-bold text-white'
            : props.midiBadge
              ? 'bg-emerald-600 px-3 py-1 text-xs font-bold text-white'
              : 'bg-black/55 px-2 py-0.5 text-[10px] text-slate-300/80'
        }`}
      >
        {props.armed ? 'Press a pad…' : props.midiBadge ? `🎹 ${props.midiBadge}` : 'No pad'}
      </span>
      {props.armed && <span className="pointer-events-none absolute inset-0 rounded-xl ring-4 ring-sky-400" />}
    </div>
  )
}

function ColorfulTile({ tile, display, highlight, cellPx, playback, cuePlaying, selected, editing, dimmed, onPress, dragProps }: Props) {
  const playing = !!playback && !playback.paused
  const paused = !!playback?.paused
  const audio = tile.actions.find((a) => a.type === 'audio')
  const loop = !!audio?.loop
  const trimStart = audio?.trimStartSec ?? 0
  // Cue times are in file seconds; the bar shows the trimmed part.
  const cueTimes = audio?.cues?.map((c) => c.atSec - trimStart) ?? []

  const fileName = fileNameOf(tile)
  const showImage = display.image && !!tile.image
  const showEmoji = display.emoji && !!tile.emoji
  const showTitle = display.title && !!tile.title
  // Don't print the same words twice when the name is still the file name.
  const showFile = display.fileName && !!fileName && !(showTitle && sameText(fileName, tile.title))
  const anyText = showTitle || showFile
  const big = tile.tileSize === '2x2' ? 1.5 : 1
  const titlePx = clamp(cellPx * 0.1 * big, 10, 30)
  const emojiPx = clamp(cellPx * (anyText ? 0.24 : 0.4) * big, 16, 96)

  return (
    <button
      type="button"
      // pointerdown, not click: fires as soon as the tile is touched, which matters on cue.
      onPointerDown={(e) => {
        if (e.button === 0 || e.button === 2) onPress(e)
      }}
      // Right-click is a tile action, not a menu.
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') e.preventDefault()
      }}
      className={[
        'group relative flex min-h-0 flex-col items-center overflow-hidden rounded-xl p-2',
        showImage && anyText ? 'justify-end' : 'justify-center',
        'select-none text-white shadow-md transition-[transform,box-shadow] duration-75 active:scale-[0.97]',
        'focus-visible:ring-2 focus-visible:ring-sky-300',
        SPAN[tile.tileSize],
        // Playing: the highlight from Settings → Appearance (box-shadow, below). Paused: amber.
        paused ? 'ring-4 ring-amber-300/80' : '',
        selected ? 'outline-dashed outline-2 outline-offset-2 outline-sky-400' : 'outline-none',
        editing ? 'cursor-grab' : 'cursor-pointer',
        dimmed ? 'opacity-40' : ''
      ].join(' ')}
      style={{ backgroundColor: tile.color, boxShadow: playing ? highlightShadow(highlight) : undefined, zIndex: playing ? 1 : undefined }}
      title={tile.path || tile.title}
      data-tile-id={tile.id}
      aria-label={tile.title}
      {...dragProps}
    >
      {showImage && (
        <img
          src={imageUrl(tile.image!)}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {showImage && anyText && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />}

      {showEmoji && (
        <span
          className={`leading-none drop-shadow ${showImage && anyText ? 'absolute left-1/2 top-[18%] -translate-x-1/2' : 'relative'}`}
          style={{ fontSize: emojiPx }}
        >
          {tile.emoji}
        </span>
      )}
      {showTitle && (
        <span className="relative mt-1 line-clamp-3 text-center font-semibold leading-tight drop-shadow" style={{ fontSize: titlePx }}>
          {tile.title}
        </span>
      )}
      {showFile && (
        <span
          className="relative mt-0.5 line-clamp-2 text-center leading-tight opacity-75 drop-shadow"
          style={{ fontSize: Math.max(9, titlePx * 0.75) }}
        >
          {fileName}
        </span>
      )}

      <div className="pointer-events-none absolute left-1.5 top-1.5 flex gap-1 text-[10px] font-bold">
        {tile.hotkey && <span className="rounded bg-black/50 px-1.5 py-0.5">{formatHotkey(tile.hotkey)}</span>}
        {loop && <span className="rounded bg-black/50 px-1.5 py-0.5">⟳</span>}
      </div>
      <div className="pointer-events-none absolute right-1.5 top-1.5 flex gap-1 text-[10px] font-bold">
        {cuePlaying && <span className="rounded bg-sky-500/80 px-1.5 py-0.5">🎧</span>}
        {paused && <span className="rounded bg-amber-400 px-1.5 py-0.5 text-black">PAUSED</span>}
        {playback && playback.voices > 1 && <span className="rounded bg-white px-1.5 py-0.5 text-black">×{playback.voices}</span>}
      </div>

      {tile.actions.some((a) => a.type !== 'audio') && (
        <div className="pointer-events-none absolute bottom-2 right-1.5 flex gap-0.5 text-[11px]">
          {[...new Set(tile.actions.flatMap((a) => (a.type === 'audio' ? [] : [ACTION_ICONS[a.type]])))].map((icon) => (
            <span key={icon}>{icon}</span>
          ))}
        </div>
      )}

      {playback && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/40">
          <div className="h-full" style={{ width: `${Math.min(100, playback.progress * 100)}%`, backgroundColor: paused ? '#fcd34d' : highlight.color }} />
          {playback.durationSec > 0 &&
            cueTimes
              .filter((t) => t >= 0 && t <= playback.durationSec)
              .map((t, i) => (
                <span key={i} className="absolute -top-1 h-2.5 w-0.5 bg-amber-300" style={{ left: `${(t / playback.durationSec) * 100}%` }} />
              ))}
        </div>
      )}
    </button>
  )
}

function sameText(a: string, b: string): boolean {
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  return norm(a) === norm(b)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** 00:04.0 style, like a media player. */
function clipLength(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`
}

/** Mirrored filled waveform as an SVG path in a 100×100 box. */
function waveformPath(wave: string | undefined, oldPeaks: number[] | undefined): string {
  const peaks = wave ? Array.from(wave, (c) => (WAVE_CHARS.indexOf(c) / 63) * 100) : (oldPeaks ?? [])
  if (peaks.length < 2) return ''
  const step = 100 / (peaks.length - 1)
  const top = peaks.map((p, i) => `${(i * step).toFixed(2)},${(50 - Math.max(1.5, p * 0.48)).toFixed(2)}`)
  const bottom = peaks.map((p, i) => `${(i * step).toFixed(2)},${(50 + Math.max(1.5, p * 0.48)).toFixed(2)}`).reverse()
  return `M${top.join('L')}L${bottom.join('L')}Z`
}

/**
 * Calm, uniform tiles: every tile shares one surface and the theme's accent, and
 * every element sits in the same place. The sound's waveform is the texture, and
 * the played part lights up in the highlight color. In the 'photo' style the
 * picture fills the tile behind the waveform, with white text whatever the theme.
 */
function MinimalTile({ tile, tileStyle, photoTile, display, highlight, cellPx, playback, cuePlaying, selected, editing, dimmed, onPress, dragProps }: Props) {
  const playing = !!playback && !playback.paused
  const paused = !!playback?.paused
  const audio = tile.actions.find((a) => a.type === 'audio')
  const measured = tile.loudness?.mtimeMs === tile.mtimeMs ? tile.loudness : undefined
  const path = useMemo(() => waveformPath(measured?.wave, measured?.peaks), [measured?.wave, measured?.peaks])
  const length = playLengthSec(tile)
  const fileName = fileNameOf(tile)
  const showFile = display.fileName && !!fileName && !(display.title && sameText(fileName, tile.title))
  const big = tile.tileSize === '2x2' ? 1.5 : 1
  const titlePx = clamp(cellPx * 0.078 * big, 10, 24)
  const smallPx = clamp(cellPx * 0.062, 9, 15)
  const clipId = `played-${tile.id}`
  const behind = tileStyle === 'photo' && display.image && !!tile.image
  const waveOpacity = behind ? photoTile.wave / 100 : 0.28
  const textShadow = behind ? '0 1px 2px rgb(0 0 0 / 0.95), 0 0 6px rgb(0 0 0 / 0.8)' : undefined
  const icons = [...new Set(tile.actions.flatMap((a) => (a.type === 'audio' ? [] : [ACTION_ICONS[a.type]])))]

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.button === 0 || e.button === 2) onPress(e)
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') e.preventDefault()
      }}
      className={[
        'relative min-h-0 select-none overflow-hidden rounded-lg border border-slate-800 text-left',
        behind ? 'bg-black' : 'bg-slate-900',
        'transition-[transform,box-shadow] duration-75 hover:border-slate-600 active:scale-[0.98]',
        'focus-visible:ring-2 focus-visible:ring-sky-300',
        SPAN[tile.tileSize],
        paused ? 'ring-2 ring-amber-300/80' : '',
        selected ? 'outline-dashed outline-2 outline-offset-2 outline-sky-400' : 'outline-none',
        editing ? 'cursor-grab' : 'cursor-pointer',
        dimmed ? 'opacity-40' : ''
      ].join(' ')}
      style={{ boxShadow: playing ? highlightShadow(highlight) : undefined, zIndex: playing ? 1 : undefined }}
      title={tile.path || tile.title}
      data-tile-id={tile.id}
      aria-label={tile.title}
      {...dragProps}
    >
      {behind && (
        <>
          <img
            src={imageUrl(tile.image!)}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{ opacity: photoTile.image / 100 }}
          />
          {/* Darker where the name and length sit, so they read over any picture. */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/60" />
        </>
      )}
      {path && (
        <svg className="pointer-events-none absolute inset-x-0 top-[24%] h-[52%] w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={path} fill="var(--accent)" opacity={waveOpacity} />
          {playback && (
            <>
              <clipPath id={clipId}>
                <rect x="0" y="0" width={Math.min(100, playback.progress * 100)} height="100" />
              </clipPath>
              <path d={path} fill={paused ? '#fcd34d' : highlight.color} opacity={behind ? 0.6 : 0.85} clipPath={`url(#${clipId})`} />
            </>
          )}
        </svg>
      )}

      <div className="pointer-events-none absolute inset-x-2 top-1.5" style={{ textShadow }}>
        {display.title && (
          <p className={`line-clamp-2 font-medium leading-tight ${behind ? 'text-white' : 'text-[var(--tile-text,var(--color-slate-100))]'}`} style={{ fontSize: titlePx }}>
            {tile.title}
          </p>
        )}
        {showFile && (
          <p className={`truncate leading-tight ${behind ? 'text-white/80' : 'text-slate-400'}`} style={{ fontSize: smallPx }}>
            {fileName}
          </p>
        )}
      </div>

      {behind ? null : display.image && tile.image ? (
        <img
          src={imageUrl(tile.image)}
          alt=""
          draggable={false}
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md object-cover shadow-md ring-1 ring-black/30"
          style={{ width: cellPx * 0.3 * big, height: cellPx * 0.3 * big }}
        />
      ) : (
        display.emoji &&
        tile.emoji && (
          <span
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 leading-none drop-shadow"
            style={{ fontSize: clamp(cellPx * 0.17 * big, 14, 64) }}
          >
            {tile.emoji}
          </span>
        )
      )}

      <div className="pointer-events-none absolute inset-x-2 bottom-1.5 flex items-end justify-between gap-1" style={{ fontSize: smallPx, textShadow }}>
        <span className={`flex min-w-0 items-center gap-0.5 ${behind ? 'text-white/90' : 'text-slate-400'}`}>
          {tile.hotkey && (
            <span
              className={`mr-0.5 shrink-0 rounded-full px-2.5 font-medium ${behind ? 'text-white' : 'text-[var(--tile-text,white)]'}`}
              style={{ backgroundColor: `color-mix(in oklab, var(--accent) ${behind ? '55%' : 'var(--tile-badge, 55%)'}, transparent)` }}
            >
              {formatHotkey(tile.hotkey)}
            </span>
          )}
          {audio?.loop && <span>⟳</span>}
          {icons.map((icon) => (
            <span key={icon}>{icon}</span>
          ))}
        </span>
        {length !== null && <span className={`shrink-0 tabular-nums ${behind ? 'text-white' : 'text-[var(--tile-text,var(--color-slate-300))]'}`}>{clipLength(length)}</span>}
      </div>

      <div className="pointer-events-none absolute right-1.5 top-1.5 flex gap-1 text-[10px] font-bold">
        {cuePlaying && <span className="rounded bg-sky-500/80 px-1.5 py-0.5 text-white">🎧</span>}
        {paused && <span className="rounded bg-amber-400 px-1.5 py-0.5 text-black">PAUSED</span>}
        {playback && playback.voices > 1 && <span className="rounded bg-white px-1.5 py-0.5 text-black">×{playback.voices}</span>}
      </div>
    </button>
  )
}
