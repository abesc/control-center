import type { LyricsSettings, PixelLayout } from '@shared/types'
import { type BitmapFont, PIXEL_FONTS } from './fonts.generated'

/**
 * Text for the LED wall: bitmap fonts drawn on the exact pixel grid, Hebrew and
 * English in the right order (a small version of the Unicode bidi algorithm),
 * and lyrics laid out as one big line, two small lines, or a scrolling line.
 */

// ---- direction ----------------------------------------------------------------

type Kind = 'R' | 'L' | 'N'

function kind(ch: string): Kind {
  const c = ch.codePointAt(0)!
  if ((c >= 0x5d0 && c <= 0x5f4) || (c >= 0xfb1d && c <= 0xfb4f) || (c >= 0x600 && c <= 0x6ff)) return 'R'
  // Letters and digits run left to right (numbers stay readable inside Hebrew).
  if (/[\p{L}\p{N}]/u.test(ch)) return 'L'
  return 'N'
}

/** Vowel points and cantillation marks: they don't fit at 16 px, so they're dropped unless asked for. */
const HEBREW_MARKS = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g

export function cleanLine(text: string, keepMarks: boolean): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return keepMarks ? s : s.replace(HEBREW_MARKS, '')
}

/** Right to left when the first letter is Hebrew (or when the song says so). */
export function isRtl(text: string, direction: 'auto' | 'rtl' | 'ltr'): boolean {
  if (direction !== 'auto') return direction === 'rtl'
  for (const ch of text) {
    const k = kind(ch)
    if (k !== 'N') return k === 'R'
  }
  return false
}

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

/**
 * The characters of one line in the order they're drawn, left to right.
 * Runs of the other direction keep their own order; spaces and punctuation
 * between two runs of the same direction join them, otherwise they follow the line.
 */
export function visualOrder(text: string, rtl: boolean): string[] {
  const chars = [...text]
  const kinds = chars.map(kind)
  const base: Kind = rtl ? 'R' : 'L'
  // Neutrals take the direction of the letters on both sides when those agree, else the line's.
  const resolved = kinds.map((k, i) => {
    if (k !== 'N') return k
    let before: Kind = base
    for (let j = i - 1; j >= 0; j--) if (kinds[j] !== 'N') { before = kinds[j]; break }
    let after: Kind = base
    for (let j = i + 1; j < kinds.length; j++) if (kinds[j] !== 'N') { after = kinds[j]; break }
    return before === after ? before : base
  })
  // Embedding levels: even runs left to right, odd right to left.
  const levels = resolved.map((k) => (rtl ? (k === 'R' ? 1 : 2) : k === 'R' ? 1 : 0))
  const order = chars.map((_, i) => i)
  for (let level = Math.max(0, ...levels); level >= 1; level--) {
    for (let i = 0; i < order.length; ) {
      if (levels[order[i]] < level) {
        i++
        continue
      }
      let j = i
      while (j < order.length && levels[order[j]] >= level) j++
      const run = order.slice(i, j).reverse()
      order.splice(i, run.length, ...run)
      i = j
    }
  }
  return order.map((i) => (levels[i] % 2 === 1 && MIRROR[chars[i]] ? MIRROR[chars[i]] : chars[i]))
}

// ---- drawing ----------------------------------------------------------------

/** A run of text as pixel columns (bit 0 the top row). */
export interface TextStrip {
  cols: number[]
  height: number
}

function glyphCols(font: BitmapFont, ch: string): number[] | null {
  const hex = (font.glyphs as Record<number, string>)[ch.codePointAt(0)!]
  if (hex === undefined) return null
  const cols: number[] = []
  for (let i = 0; i < hex.length; i += 4) cols.push(parseInt(hex.slice(i, i + 4), 16))
  return cols
}

/** Draws characters already in visual order, one pixel apart; a space is about a third of the height. */
export function drawText(chars: string[], fontId: keyof typeof PIXEL_FONTS): TextStrip {
  const font = PIXEL_FONTS[fontId] as BitmapFont
  const space = Math.max(2, Math.round(font.height / 4))
  const cols: number[] = []
  for (const ch of chars) {
    if (ch === ' ') {
      while (cols.length && cols[cols.length - 1] === 0) cols.pop()
      for (let i = 0; i < space + 1; i++) cols.push(0)
      continue
    }
    const g = glyphCols(font, ch) ?? glyphCols(font, '?')!
    if (!g.length) continue
    cols.push(...g, 0)
  }
  while (cols.length && cols[cols.length - 1] === 0) cols.pop()
  return { cols, height: font.height }
}

// ---- lyrics layout ------------------------------------------------------------

export interface PlacedText {
  strip: TextStrip
  /** Top row on the wall. */
  y: number
  rtl: boolean
}

/** What a lyric line becomes on a wall of this size: fixed lines, or one line that scrolls. */
export interface LyricLayout {
  lines: PlacedText[]
  scroll: boolean
}

function wrapTwo(words: string[], fits: (s: string) => boolean): [string, string] | null {
  // The most balanced split that fits: lyrics read better as two similar lines than a full one and a word.
  let best: [string, string] | null = null
  let bestDiff = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    if (fits(a) && fits(b)) {
      const diff = Math.abs(a.length - b.length)
      if (diff < bestDiff) {
        best = [a, b]
        bestDiff = diff
      }
    }
  }
  return best
}

export function layoutLyric(text: string, opts: LyricsSettings, direction: 'auto' | 'rtl' | 'ltr', wall: PixelLayout): LyricLayout {
  const W = wall.width
  const H = wall.kind === 'matrix' ? wall.height : 1
  const line = cleanLine(text, opts.keepMarks)
  if (!line) return { lines: [], scroll: false }
  const rtl = isRtl(line, direction)
  const big = (s: string): TextStrip => drawText(visualOrder(s, rtl), opts.font)
  const small = (s: string): TextStrip => drawText(visualOrder(s, rtl), opts.smallFont)
  const middle = (h: number): number => Math.max(0, Math.floor((H - h) / 2))

  const one = big(line)
  if (opts.layout !== 'two' && one.cols.length <= W) return { lines: [{ strip: one, y: middle(one.height), rtl }], scroll: false }

  if (opts.layout !== 'one') {
    const h = (PIXEL_FONTS[opts.smallFont] as BitmapFont).height
    if (2 * h <= H) {
      const single = small(line)
      // Two-line mode with a line short enough for one small line.
      if (opts.layout === 'two' && single.cols.length <= W) return { lines: [{ strip: single, y: middle(h), rtl }], scroll: false }
      const pair = wrapTwo(line.split(' '), (s) => small(s).cols.length <= W)
      if (pair) {
        const top = middle(2 * h)
        return { lines: [{ strip: small(pair[0]), y: top, rtl }, { strip: small(pair[1]), y: top + h, rtl }], scroll: false }
      }
    }
  }
  // Neither fits: one big line that scrolls.
  return { lines: [{ strip: one, y: middle(one.height), rtl }], scroll: true }
}

const SCROLL_HOLD_MS = 900

/**
 * Lights the text into an RGB frame (row-major, top left first). A scrolling line starts
 * with its beginning in view (the right end for Hebrew), holds, scrolls in the reading
 * direction until its end is in view, holds, and starts again.
 */
export function drawLyric(out: Uint8Array, wall: PixelLayout, lay: LyricLayout, rgb: [number, number, number], align: 'center' | 'start', speed: number, tMs: number): void {
  const W = wall.width
  const H = wall.kind === 'matrix' ? wall.height : 1
  for (const { strip, y, rtl } of lay.lines) {
    const len = strip.cols.length
    let x0: number
    if (lay.scroll) {
      const travel = len - W
      const moveMs = (travel / Math.max(4, speed)) * 1000
      const cycle = SCROLL_HOLD_MS * 2 + moveMs
      const t = tMs % cycle
      const moved = t < SCROLL_HOLD_MS ? 0 : t < SCROLL_HOLD_MS + moveMs ? ((t - SCROLL_HOLD_MS) / moveMs) * travel : travel
      // Left to right reading starts at x 0 and moves left; right to left starts at the right end and moves right.
      x0 = rtl ? -travel + Math.round(moved) : -Math.round(moved)
    } else if (align === 'start') x0 = rtl ? W - len : 0
    else x0 = Math.floor((W - len) / 2)
    for (let c = 0; c < len; c++) {
      const x = x0 + c
      if (x < 0 || x >= W) continue
      const bits = strip.cols[c]
      if (!bits) continue
      for (let r = 0; r < strip.height; r++) {
        if (!((bits >> r) & 1)) continue
        const yy = y + r
        if (yy < 0 || yy >= H) continue
        const i = (yy * W + x) * 3
        out[i] = rgb[0]
        out[i + 1] = rgb[1]
        out[i + 2] = rgb[2]
      }
    }
  }
}

/** How long a laid-out line takes to scroll through once, holds included; 0 when it fits. */
export function scrollCycleMs(lay: LyricLayout, wall: PixelLayout, speed: number): number {
  if (!lay.scroll) return 0
  const travel = Math.max(0, ...lay.lines.map((l) => l.strip.cols.length)) - wall.width
  return SCROLL_HOLD_MS * 2 + (travel / Math.max(4, speed)) * 1000
}

function blit(out: Uint8Array, W: number, H: number, strip: TextStrip, x0: number, y0: number, rgb: [number, number, number], clipFrom = 0, clipTo = W): void {
  for (let c = 0; c < strip.cols.length; c++) {
    const x = x0 + c
    if (x < Math.max(0, clipFrom) || x >= Math.min(W, clipTo)) continue
    const bits = strip.cols[c]
    for (let r = 0; r < strip.height; r++) {
      const y = y0 + r
      if (!((bits >> r) & 1) || y < 0 || y >= H) continue
      const i = (y * W + x) * 3
      out[i] = rgb[0]
      out[i + 1] = rgb[1]
      out[i + 2] = rgb[2]
    }
  }
}

export interface ScoreCell {
  team: number
  /** Left edge and width of the team's column, top and height of its row. */
  x: number
  y: number
  w: number
  h: number
  strip: TextStrip
  /** False when the score is wider than its column (its edges get cut off). */
  fits: boolean
  bar: boolean
}

/**
 * Where each team's score goes: one column per team, or, with 4 or more teams on a wall
 * tall enough for two rows of the small font, two rows (top row first, the longer one),
 * so each column is wide enough for two digits.
 */
export function scoreboardLayout(
  wall: PixelLayout,
  teams: { score: number }[],
  fonts: { big: keyof typeof PIXEL_FONTS; small: keyof typeof PIXEL_FONTS }
): ScoreCell[] {
  const W = wall.width
  const H = wall.kind === 'matrix' ? wall.height : 1
  const n = teams.length
  if (!n) return []
  const twoRows = n >= 4 && Math.floor(H / 2) >= drawText(['8'], fonts.small).height
  const top = twoRows ? Math.ceil(n / 2) : n
  const rows = twoRows ? [teams.slice(0, top), teams.slice(top)] : [teams]
  const cw = Math.floor(W / top)
  const rh = twoRows ? Math.floor(H / 2) : H
  const cells: ScoreCell[] = []
  rows.forEach((row, r) => {
    const pad = Math.floor((W - cw * row.length) / 2)
    row.forEach((t, i) => {
      const digits = String(Math.round(t.score)).split('')
      let strip = drawText(digits, fonts.big)
      if (strip.cols.length > cw - 1 || strip.height > rh) strip = drawText(digits, fonts.small)
      cells.push({
        team: r * top + i,
        x: pad + i * cw,
        y: r * rh,
        w: cw,
        h: rh,
        strip,
        fits: strip.cols.length <= Math.max(1, cw - 1) && strip.height <= rh,
        bar: strip.height <= rh - 2
      })
    })
  })
  return cells
}

/** The scoreboard: each team's score in its color, with a line under it when there's room. */
export function drawScoreboard(
  out: Uint8Array,
  wall: PixelLayout,
  teams: { color: string; score: number }[],
  fonts: { big: keyof typeof PIXEL_FONTS; small: keyof typeof PIXEL_FONTS },
  hex: (c: string) => [number, number, number]
): void {
  const W = wall.width
  const H = wall.kind === 'matrix' ? wall.height : 1
  for (const c of scoreboardLayout(wall, teams, fonts)) {
    const rgb = hex(teams[c.team].color)
    const room = c.bar ? c.h - 2 : c.h
    blit(out, W, H, c.strip, c.x + Math.floor((c.w - c.strip.cols.length) / 2), c.y + Math.max(0, Math.floor((room - c.strip.height) / 2)), rgb, c.x, c.x + c.w)
    if (c.bar) for (let x = c.x + 1; x < c.x + c.w - 1; x++) blit(out, W, H, { cols: [1], height: 1 }, x, c.y + c.h - 1, rgb)
  }
}
