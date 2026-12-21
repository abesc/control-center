import { type PixelLayout, type PixelTestPattern, pixelCount } from '@shared/types'

export const TEST_PATTERNS: { id: PixelTestPattern; name: string; hint: string }[] = [
  {
    id: 'first',
    name: 'First pixels',
    hint: 'Pixel 1 red, 2 green, 3 blue, the last one white. On a strip the red one should be its first LED; on a wall, the top-left corner. If red shows as green, the LED color order in WLED is wrong.'
  },
  { id: 'dot', name: 'Moving dot', hint: 'One dot runs through every pixel in order: up a standing strip, and along each row of a wall from left to right, top to bottom.' },
  { id: 'orientation', name: 'Corners + arrow', hint: 'Wall: red top-left, green top-right, blue bottom-left, white bottom-right, and a yellow arrow pointing up. Strip: red at the start fading to blue, white at the far end.' },
  { id: 'colors', name: 'Red, green, blue, white', hint: 'The whole device steps through the colors. White at full draws the most power, so the brightness limit applies.' }
]

/** How long the moving dot takes to cross a device. */
function dotPeriodMs(n: number): number {
  return Math.max(4000, (n / 60) * 1000)
}

function set(out: Uint8Array, i: number, r: number, g: number, b: number): void {
  if (i < 0 || i * 3 + 2 >= out.length) return
  out[i * 3] = r
  out[i * 3 + 1] = g
  out[i * 3 + 2] = b
}

/** A test pattern at full brightness, RGB in logical order (strips from the first LED; walls row by row from the top left). */
export function renderTest(pattern: PixelTestPattern, l: PixelLayout, tMs: number): Uint8Array {
  const n = pixelCount(l)
  const out = new Uint8Array(n * 3)
  const w = l.kind === 'matrix' ? l.width : n
  const h = l.kind === 'matrix' ? l.height : 1
  switch (pattern) {
    case 'first':
      set(out, 0, 255, 0, 0)
      set(out, 1, 0, 255, 0)
      set(out, 2, 0, 0, 255)
      set(out, n - 1, 255, 255, 255)
      break
    case 'dot': {
      const pos = ((tMs % dotPeriodMs(n)) / dotPeriodMs(n)) * n
      const head = Math.floor(pos)
      for (let k = 0; k < 4; k++) {
        const v = Math.round(255 * (1 - k / 4))
        set(out, head - k, v, v, v)
      }
      break
    }
    case 'orientation':
      if (l.kind === 'strip') {
        for (let i = 0; i < n; i++) {
          const f = n > 1 ? i / (n - 1) : 0
          set(out, i, Math.round(255 * (1 - f) * 0.6), 0, Math.round(255 * f * 0.6))
        }
        set(out, n - 1, 255, 255, 255)
      } else {
        const s = Math.max(1, Math.floor(Math.min(w, h) / 6))
        const corner = (x0: number, y0: number, r: number, g: number, b: number): void => {
          for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) set(out, (y0 + y) * w + x0 + x, r, g, b)
        }
        corner(0, 0, 255, 0, 0)
        corner(w - s, 0, 0, 255, 0)
        corner(0, h - s, 0, 0, 255)
        corner(w - s, h - s, 255, 255, 255)
        // An arrow pointing up, centred: a triangle head over a shaft.
        const cx = Math.floor(w / 2)
        const top = Math.max(0, Math.floor(h * 0.15))
        const headRows = Math.max(2, Math.floor(h * 0.3))
        for (let r = 0; r < headRows; r++) for (let x = cx - r; x <= cx + r; x++) if (x >= 0 && x < w) set(out, (top + r) * w + x, 255, 200, 0)
        for (let y = top + headRows; y < h - Math.max(1, Math.floor(h * 0.1)); y++) {
          set(out, y * w + cx, 255, 200, 0)
          if (w >= 16) set(out, y * w + cx - 1, 255, 200, 0)
        }
      }
      break
    case 'colors': {
      const c = [
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
        [255, 255, 255]
      ][Math.floor(tMs / 1500) % 4]
      for (let i = 0; i < n; i++) set(out, i, c[0], c[1], c[2])
      break
    }
  }
  return out
}
