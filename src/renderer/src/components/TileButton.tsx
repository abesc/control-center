import { ACTION_ICONS, type PlayingHighlight, type Tile, type TileDisplay, type TilePlayback, highlightShadow } from '@shared/types'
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
  /** Width of one grid cell, so text and emoji scale with zoom. */
  cellPx: number
  playback?: TilePlayback
  cuePlaying?: boolean
  selected?: boolean
  editing?: boolean
  onPress: (e: React.PointerEvent) => void
  dragProps?: React.HTMLAttributes<HTMLButtonElement> & { draggable?: boolean }
}

export function fileNameOf(tile: Tile): string {
  return tile.path ? (tile.path.split('/').pop() ?? '').replace(/\.[^.]+$/, '') : ''
}

export function TileButton({ tile, display, highlight, cellPx, playback, cuePlaying, selected, editing, onPress, dragProps }: Props) {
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
        editing ? 'cursor-grab' : 'cursor-pointer'
      ].join(' ')}
      style={{ backgroundColor: tile.color, boxShadow: playing ? highlightShadow(highlight) : undefined, zIndex: playing ? 1 : undefined }}
      title={tile.path || tile.title}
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
