import type { ThemeSettings } from '@shared/types'

function luminance(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16) || 0
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) // sRGB to linear
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Apply the theme's colors to the page (see index.css for how they're used). */
export function applyTheme(theme: ThemeSettings): void {
  const root = document.documentElement.style
  const light = luminance(theme.background) > 0.4
  root.setProperty('--bg', theme.background)
  root.setProperty('--fg', light ? '#0f172a' : '#f1f5f9')
  root.setProperty('--accent', theme.accent)
  // Unset, tiles fall back to their normal grays and white (see MinimalTile).
  if (theme.accentText) {
    root.setProperty('--tile-text', theme.accent)
    root.setProperty('--tile-badge', '25%')
  } else {
    root.removeProperty('--tile-text')
    root.removeProperty('--tile-badge')
  }
  root.setProperty('color-scheme', light ? 'light' : 'dark')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.background)
}

/** A CSS variable's current value, for drawing on a canvas. */
export function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'
}
