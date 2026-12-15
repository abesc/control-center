import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type Board, type PhotoTileSettings, type PlaybackState, type PlayingHighlight, type Tile, type TileDisplay, type TileSpacing, type TileStyle, TILE_GAP_RATIO } from '@shared/types'
import { TileButton } from './TileButton'
import { looksLikeImageDrag } from '@/lib/imageDrop'

/** Gaps never get thinner than this or wider than that, whatever the zoom. */
const MIN_GAP_PX = 4
const MAX_GAP_PX = 32
/** Row height as a share of column width. Minimal tiles are wider than tall, like a clip strip. */
const ROW_RATIO = { colorful: 0.78, minimal: 0.62, photo: 0.62 }
/** How long tiles take to slide into their new places while dragging. */
const SLIDE_MS = 180

/** Move one item to another's position (the usual list reorder). */
function arrayMove(list: string[], fromId: string, toId: string): string[] {
  const from = list.indexOf(fromId)
  const to = list.indexOf(toId)
  if (from < 0 || to < 0 || from === to) return list
  const next = list.slice()
  next.splice(from, 1)
  next.splice(to, 0, fromId)
  return next
}

/** Drag data type for a tile dragged into the cue list. */
export const CUE_TILE_MIME = 'application/x-cc-tile'
/** Drag type for a tile moved in Edit mode, so the sidebar can take it. */
export const BOARD_TILE_MIME = 'application/x-cc-board-tile'

interface Props {
  board: Board
  tiles: Record<string, Tile>
  playback: PlaybackState
  cuePlayback?: PlaybackState
  /** Fixed column count (desktop zoom), or a minimum tile width in px (tablet zoom). */
  columns: number | { minTilePx: number }
  displayDefaults: TileDisplay
  highlight: PlayingHighlight
  tileStyle: TileStyle
  photoTile: PhotoTileSettings
  spacing: TileSpacing
  editing?: boolean
  selectedId?: string | null
  /** Keep the selected tile on screen when something other than a click picks it (the trim timeline's Next). */
  followSelected?: boolean
  onPress: (tileId: string, e: React.PointerEvent) => void
  onReorder?: (order: string[]) => void
  /** Edit mode: show hidden tiles (faded) so they can be unhidden. */
  showHidden?: boolean
  /**
   * Filled with a function to call just before the layout changes shape (Edit
   * mode on or off, editor panel opening): tiles then glide to their new spots.
   */
  morphRef?: React.MutableRefObject<(() => void) | null>
  /** MIDI mapping mode: label each tile with its pad, and mark the one waiting. */
  midiMapping?: { labelFor: (tile: Tile) => string; armedId: string | null }
  /** Edit mode: a picture dragged in from a browser or the desktop, dropped on a tile. */
  onDropImage?: (tileId: string, dt: DataTransfer) => void
  /** Tiles drag into the cue list (and don't play) while this is on. */
  cueDrag?: boolean
}

export function BoardGrid({ board, tiles, playback, cuePlayback, columns, displayDefaults, highlight, tileStyle, photoTile, spacing, editing, selectedId, followSelected, onPress, onReorder, onDropImage, midiMapping, showHidden, morphRef, cueDrag }: Props) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [imageOver, setImageOver] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const ids = board.tileIds.filter((id) => tiles[id] && (showHidden || !tiles[id].hidden))
  const idsKey = ids.join('|')

  // While dragging, tiles are shown in the order they'd have if dropped now.
  // After a drop, that order is kept until the saved order comes back.
  const [preview, setPreview] = useState<string[] | null>(null)
  const [pending, setPending] = useState<string[] | null>(null)
  useEffect(() => {
    if (pending && pending.join('|') === idsKey) setPending(null)
  }, [idsKey, pending])
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(() => setPending(null), 2000) // never get stuck if the save doesn't come back
    return () => clearTimeout(t)
  }, [pending])
  const order = useMemo(() => {
    const base = (preview ?? pending ?? ids).filter((id) => tiles[id])
    return [...base, ...ids.filter((id) => !base.includes(id))] // tiles added meanwhile go at the end
  }, [preview, pending, idsKey, tiles])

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

  // Slide tiles from where they were to where they are now (FLIP): measure
  // layout positions, then animate each moved tile from its old spot.
  const gridRef = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, { x: number; y: number }>())
  const lastOrderKey = useRef('')
  const orderKey = order.join('|')
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const els = [...grid.children] as HTMLElement[]
    const next = new Map<string, { x: number; y: number }>()
    els.forEach((el, i) => next.set(order[i], { x: el.offsetLeft, y: el.offsetTop }))
    if (lastOrderKey.current && lastOrderKey.current !== orderKey) {
      els.forEach((el, i) => {
        const before = positions.current.get(order[i])
        const now = next.get(order[i])!
        if (!before) return
        const dx = before.x - now.x
        const dy = before.y - now.y
        if (dx || dy) {
          el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
            duration: SLIDE_MS,
            easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)'
          })
        }
      })
    }
    positions.current = next
    lastOrderKey.current = orderKey
  }, [orderKey, cols, gapPx, rowPx])

  useEffect(() => {
    const i = followSelected && selectedId ? order.indexOf(selectedId) : -1
    if (i >= 0) gridRef.current?.children[i]?.scrollIntoView({ block: 'nearest' })
  }, [followSelected, selectedId])

  /**
   * Which tile slot the pointer is over, by the grid's final layout (offsets
   * ignore the slide animation's transforms). Hit-testing what's on screen
   * instead would catch tiles sliding past the cursor and bounce back and forth.
   * Gaps between tiles return null, which leaves the order alone.
   */
  const slotAt = (clientX: number, clientY: number): string | null => {
    const grid = gridRef.current
    if (!grid) return null
    const box = grid.getBoundingClientRect()
    const x = clientX - box.left
    const y = clientY - box.top
    const els = [...grid.children] as HTMLElement[]
    for (let i = 0; i < els.length; i++) {
      const el = els[i]
      if (x >= el.offsetLeft && x < el.offsetLeft + el.offsetWidth && y >= el.offsetTop && y < el.offsetTop + el.offsetHeight) {
        return order[i]
      }
    }
    return null
  }

  // ---- layout morph: remember where tiles are on screen, then animate from there
  const morph = useRef<{ rects: Map<string, DOMRect>; at: number } | null>(null)
  if (morphRef) {
    morphRef.current = () => {
      const grid = gridRef.current
      if (!grid) return
      const rects = new Map<string, DOMRect>()
      ;([...grid.children] as HTMLElement[]).forEach((el, i) => rects.set(order[i], el.getBoundingClientRect()))
      morph.current = { rects, at: performance.now() }
    }
  }
  // Runs again when the width settles (the panel squeezes the grid a frame later),
  // always animating from the captured spots, so the motion ends exactly in place.
  useLayoutEffect(() => {
    const m = morph.current
    const grid = gridRef.current
    if (!m || !grid) return
    if (performance.now() - m.at > 500) {
      morph.current = null
      return
    }
    ;([...grid.children] as HTMLElement[]).forEach((el, i) => {
      el.getAnimations().forEach((a) => a.cancel())
      const first = m.rects.get(order[i])
      const last = el.getBoundingClientRect()
      if (!first) {
        // New on screen (e.g. hidden tiles appearing in Edit mode): fade in.
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
        return
      }
      const dx = first.left - last.left
      const dy = first.top - last.top
      const sx = first.width / (last.width || 1)
      const sy = first.height / (last.height || 1)
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return
      el.animate(
        [
          { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
          { transformOrigin: 'top left', transform: 'none' }
        ],
        { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
      )
    })
  }, [editing, width, cols, rowPx, gapPx, showHidden, orderKey])

  const commit = (): void => {
    if (dragId && preview && onReorder && preview.join('|') !== idsKey) {
      // Hidden tiles aren't on screen: keep them where they were and fill the visible slots in the new order.
      const queue = [...preview]
      const visible = new Set(preview)
      onReorder(board.tileIds.map((id) => (visible.has(id) ? queue.shift()! : id)))
      setPending(preview)
    }
    setPreview(null)
    setDragId(null)
  }

  return (
    <div ref={ref}>
      {!ids.length ? (
        <p className="p-8 text-center text-slate-400">This board has no sounds yet.</p>
      ) : (
        <div
          ref={gridRef}
          // relative: tile positions are measured from the grid, so a bar appearing above it doesn't count as movement
          className="relative grid grid-flow-row-dense"
          style={{ gap: gapPx, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${rowPx}px` }}
          // Dropping in a gap between tiles still counts.
          onDragOver={(e) => {
            if (!dragId || !preview) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            const over = slotAt(e.clientX, e.clientY)
            if (over && over !== dragId) {
              const next = arrayMove(preview, dragId, over)
              if (next !== preview) setPreview(next)
            }
          }}
          onDrop={(e) => {
            if (!dragId) return
            e.preventDefault()
            commit()
          }}
        >
          {order.map((id) => (
            <TileButton
              key={id}
              tile={tiles[id]}
              display={tiles[id].display ?? displayDefaults}
              highlight={highlight}
              tileStyle={tileStyle}
              photoTile={photoTile}
              midiBadge={midiMapping ? midiMapping.labelFor(tiles[id]) : undefined}
              armed={midiMapping?.armedId === id}
              cellPx={cellPx}
              playback={playback[id]}
              cuePlaying={!!cuePlayback?.[id]}
              selected={selectedId === id || imageOver === id}
              dimmed={dragId === id || !!tiles[id].hidden}
              editing={editing || cueDrag}
              onPress={(e) => onPress(id, e)}
              dragProps={
                editing && onReorder
                  ? {
                      draggable: true,
                      onDragStart: (e) => {
                        e.dataTransfer.effectAllowed = 'copyMove'
                        e.dataTransfer.setData(BOARD_TILE_MIME, id) // dropped on a board in the sidebar, it's copied there
                        setDragId(id)
                        setPreview(ids)
                      },
                      // Ended without a drop (Esc, or let go outside the board): put everything back.
                      onDragEnd: () => {
                        setDragId(null)
                        setPreview(null)
                      },
                      onDragOver: (e) => {
                        e.preventDefault()
                        // One of our tiles: the grid works out where it goes (see slotAt).
                        if (dragId) return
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
                        e.stopPropagation()
                        if (dragId) commit()
                        else onDropImage?.(id, e.dataTransfer)
                      }
                    }
                  : cueDrag
                    ? {
                        draggable: true,
                        onDragStart: (e) => {
                          e.dataTransfer.effectAllowed = 'copy'
                          e.dataTransfer.setData(CUE_TILE_MIME, id)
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
