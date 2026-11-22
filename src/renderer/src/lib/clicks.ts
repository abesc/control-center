import type { ClickMode, ClickSettings } from '@shared/types'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Labels for the modifier settings, in this platform's terms. Control-click is its own row only on a Mac. */
export const MODIFIER_LABELS: Partial<Record<keyof ClickSettings['modifiers'], string>> = isMac
  ? { primary: '⌘ Command-click', shift: '⇧ Shift-click', alt: '⌥ Option-click', control: '⌃ Control-click', right: 'Right-click' }
  : { primary: 'Ctrl-click', shift: 'Shift-click', alt: 'Alt-click', right: 'Right-click' }

/**
 * Which click mode a pointer event asks for. When several modifiers are held,
 * the order is right-click, then Control (Mac), then ⌘/Ctrl, then Shift, then Option/Alt.
 */
export function clickModeFor(e: React.PointerEvent, clicks: ClickSettings): ClickMode {
  const m = clicks.modifiers
  // A Mac's Control-click is its own click (default: open the tile editor), not a right-click.
  // Checked first because some browsers report it as button 2.
  if (isMac && e.ctrlKey) return m.control
  if (e.button === 2) return m.right
  if (isMac ? e.metaKey : e.ctrlKey) return m.primary
  if (e.shiftKey) return m.shift
  if (e.altKey) return m.alt
  return 'default'
}
