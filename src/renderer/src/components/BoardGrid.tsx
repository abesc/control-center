import { useEffect, useRef, useState } from 'react'
import { type Board, type PlaybackState, type PlayingHighlight, type Tile, type TileDisplay, type TileSpacing, TILE_GAP_RATIO } from '@shared/types'
import { TileButton } from './TileButton'
import { looksLikeImageDrag } from '@/lib/imageDrop'

/** Gaps never get thinner than this or wider than that, whatever the zoom. */
const MIN_GAP_PX = 4
const MAX_GAP_PX = 32
/** Row height as a share of column width. Minimal tiles are wider than tall, like a clip strip. */
const ROW_RATIO = { colorful: 0.78, minimal: 0.62 }

interface Props {
  board: Board
  tiles: Record<string, Tile>
  playback: PlaybackState
  cuePlayback?: PlaybackState
  /** Fixed column count (desktop zoom), or a minimum tile width in px (tablet zoom). */
  columns: number | { minTilePx: number }
  displayDefaults: TileDisplay
  highlight: PlayingHighlight
  tileStyle: 'colorful' | 'minimal'
  spacing: TileSpacing
  editing?: boolean
  selectedId?: string | null
  onPress: (tileId: string, e: React.PointerEvent) => void
  onReorder?: (order: string[]) => void
  /** MIDI mapping mode: label each tile with its pad, and mark the one waiting. */
  midiMapping?: { labelFor: (tile: Tile) => string; armedId: string | null }
  /** Edit mode: a picture dragged in from a browser or the desktop, dropped on a tile. */
  onDropImage?: (tileId: string, dt: DataTransfer) => void
}

export function BoardGrid({ board, tiles, playback, cuePlayback, columns, displayDefaults, highlight, tileStyle, spacing, editing, selectedId, onPress, onReorder, onDropImage, midiMapping }: Props) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [imageOver, setImageOver] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const ids = board.tileIds.filter((id) => tiles[id])

  // Measure the grid so rows keep their shape at every zoom level.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The gap is a share of the tile width: width = cols·cell + (cols−1)·ratio·cell.
  const ratio = TILE_GAP_RATIO[spacing]
  const cols =
    typeof columns === 'number'
      ? columns
      : Math.max(1, Math.floor((width + ratio * columns.minTilePx) / (columns.minTilePx * (1 + ratio))))
  const rawCell = width ? width / (cols + (cols - 1) * ratio) : 140
  const gapPx = Math.round(Math.min(MAX_GAP_PX, Math.max(MIN_GAP_PX, rawCell * ratio)))
  const cellPx = width ? (width - gapPx * (cols - 1)) / cols : 140
  const rowPx = Math.max(56, Math.round(cellPx * ROW_RATIO[tileStyle]))

  const drop = (targetId: string): void => {
    if (!dragId || dragId === targetId || !onReorder) return
    const order = ids.filter((id) => id !== dragId)
    order.splice(order.indexOf(targetId), 0, dragId)
    onReorder(order)
  }

  return (
    <div ref={ref}>
      {!ids.length ? (
        <p className="p-8 text-center text-slate-400">This board has no sounds yet.</p>
      ) : (
        <div
          className="grid grid-flow-row-dense"
          style={{ gap: gapPx, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${rowPx}px` }}
        >
          {ids.map((id) => (
            <TileButton
              key={id}
              tile={tiles[id]}
              display={tiles[id].display ?? displayDefaults}
              highlight={highlight}
              tileStyle={tileStyle}
              midiBadge={midiMapping ? midiMapping.labelFor(tiles[id]) : undefined}
              armed={midiMapping?.armedId === id}
              cellPx={cellPx}
              playback={playback[id]}
              cuePlaying={!!cuePlayback?.[id]}
              selected={selectedId === id || imageOver === id}
              editing={editing}
              onPress={(e) => onPress(id, e)}
              dragProps={
                editing && onReorder
                  ? {
                      draggable: true,
                      onDragStart: () => setDragId(id),
                      onDragEnd: () => setDragId(null),
                      onDragOver: (e) => {
                        e.preventDefault()
                        // Not one of our tiles being moved: a picture from outside.
                        if (!dragId && onDropImage && looksLikeImageDrag(e.dataTransfer)) {
                          e.dataTransfer.dropEffect = 'copy'
                          setImageOver(id)
                        }
                      },
                      onDragLeave: () => setImageOver((cur) => (cur === id ? null : cur)),
                      onDrop: (e) => {
                        e.preventDefault()
                        setImageOver(null)
                        if (dragId) drop(id)
                        else onDropImage?.(id, e.dataTransfer)
                      }
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  )
}
