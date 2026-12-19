import { useEffect, useRef } from 'react'
import { type PixelStatus, type WledDevice, pixelCount, pixelGrid } from '@shared/types'

type PixelDevice = WledDevice & { pixels: NonNullable<WledDevice['pixels']> }

interface Props {
  devices: WledDevice[]
  /** Calls back with each new frame per device; returns an unsubscribe. A null frame set means everything stopped. */
  subscribe: (cb: (frames: Map<string, Uint8Array> | null) => void) => () => void
  status?: Record<string, PixelStatus>
  className?: string
  /** Device names above the drawing. */
  labels?: boolean
  /** Each frame set holds every lit device (the engine's), rather than only the ones that changed (what was sent). */
  complete?: boolean
}

const GAP = 24
const LABEL = 18
/** Strips are this wide on screen at least, so a 120-LED stick isn't a hairline. */
const MIN_STRIP_PX = 12

/**
 * The rig as it looks right now: standing strips as bars, walls as dot grids,
 * side by side in settings order, each scaled to the height available. Drawn
 * from the same bytes that go to the network.
 */
export function PixelPreview({ devices, subscribe, status, className = '', labels = true, complete = false }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const frames = useRef(new Map<string, Uint8Array>())
  const list = devices.filter((d): d is PixelDevice => !!d.pixels)
  const key = list.map((d) => `${d.id}:${d.name}:${JSON.stringify(d.pixels)}`).join('|')

  useEffect(() => {
    const el = canvas.current!
    let raf = 0
    const draw = (): void => {
      raf = 0
      const dpr = window.devicePixelRatio || 1
      const W = el.clientWidth
      const H = el.clientHeight
      if (el.width !== Math.round(W * dpr) || el.height !== Math.round(H * dpr)) {
        el.width = Math.round(W * dpr)
        el.height = Math.round(H * dpr)
      }
      const g = el.getContext('2d')!
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.fillStyle = '#000'
      g.fillRect(0, 0, W, H)
      if (!list.length) return
      const top = labels ? LABEL : 0
      const avail = H - top - 4
      // Each device fills the height; then everything shrinks together if it's too wide.
      const sizes = list.map((d) => {
        const { cols, rows } = pixelGrid(d.pixels)
        const cell = avail / rows
        return { d, cols, rows, cellW: Math.max(cell, cols === 1 ? MIN_STRIP_PX : 0), cellH: cell }
      })
      const total = sizes.reduce((s, x) => s + x.cols * x.cellW, 0) + GAP * (list.length - 1)
      const k = Math.min(1, (W - 8) / total)
      let x0 = Math.max(4, (W - total * k) / 2)
      g.font = '11px ui-sans-serif, system-ui'
      g.textBaseline = 'top'
      for (const { d, cols, rows, cellW, cellH } of sizes) {
        const cw = cellW * k
        const ch = cellH * k
        const w = cols * cw
        const h = rows * ch
        const y0 = top + (avail - h) / 2
        if (labels) {
          const s = status?.[d.id]
          g.fillStyle = s?.reachable === false ? '#f87171' : s?.streaming ? '#4ade80' : '#94a3b8'
          g.textAlign = 'center'
          // Keep the name inside the canvas, even over a narrow strip at the edge.
          const tw = Math.min(g.measureText(d.name).width, W - 8)
          g.fillText(d.name, Math.min(W - 4 - tw / 2, Math.max(4 + tw / 2, x0 + w / 2)), 2, W - 8)
        }
        const rgb = frames.current.get(d.id)
        const n = pixelCount(d.pixels)
        const gap = Math.min(cw, ch) >= 5 ? 1 : 0
        const round = Math.min(cw, ch) >= 6
        for (let i = 0; i < n; i++) {
          // Logical order: a standing strip goes bottom to top; walls go row by row from the top left.
          let col: number
          let row: number
          if (d.pixels.kind === 'matrix') {
            col = i % cols
            row = Math.floor(i / cols)
          } else if (d.pixels.upright) {
            col = 0
            row = rows - 1 - i
          } else {
            col = i
            row = 0
          }
          const r = rgb ? rgb[i * 3] : 0
          const gg = rgb ? rgb[i * 3 + 1] : 0
          const b = rgb ? rgb[i * 3 + 2] : 0
          // Unlit pixels stay faintly visible, so the layout reads even when dark.
          g.fillStyle = r + gg + b ? `rgb(${r},${gg},${b})` : '#141418'
          const px = x0 + col * cw + gap / 2
          const py = y0 + row * ch + gap / 2
          if (round) {
            g.beginPath()
            g.roundRect(px, py, cw - gap, ch - gap, Math.min(cw, ch) / 3)
            g.fill()
          } else g.fillRect(px, py, cw - gap, ch - gap)
        }
        x0 += w + GAP * k
      }
    }
    const request = (): void => {
      if (!raf) raf = requestAnimationFrame(draw)
    }
    const unsubscribe = subscribe((next) => {
      if (next === null) frames.current.clear()
      else if (complete) frames.current = new Map(next)
      else for (const [id, rgb] of next) rgb.length ? frames.current.set(id, rgb) : frames.current.delete(id)
      request()
    })
    const observer = new ResizeObserver(request)
    observer.observe(el)
    request()
    return () => {
      unsubscribe()
      observer.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, subscribe, status, labels, complete])

  return <canvas ref={canvas} className={`block h-full w-full ${className}`} aria-label="Pixel preview" role="img" />
}
