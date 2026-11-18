import type { ClickMode, ClickSettings } from '@shared/types'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Labels for the modifier settings, in this platform's terms. */
export const MODIFIER_LABELS: Record<keyof ClickSettings['modifiers'], string> = isMac
  ? { primary: '⌘ Command-click', shift: '⇧ Shift-click', alt: '⌥ Option-click', right: 'Right-click (or Control-click)' }
  : { primary: 'Ctrl-click', shift: 'Shift-click', alt: 'Alt-click', right: 'Right-click' }

/**
 * Which click mode a pointer event asks for. When several modifiers are held,
 * the order is right-click, then ⌘/Ctrl, then Shift, then Option/Alt.
 */
export function clickModeFor(e: React.PointerEvent, clicks: ClickSettings): ClickMode {
  const m = clicks.modifiers
  // On a Mac, Control-click is the traditional right-click.
  if (e.button === 2 || (isMac && e.ctrlKey && e.button === 0)) return m.right
  if (isMac ? e.metaKey : e.ctrlKey) return m.primary
  if (e.shiftKey) return m.shift
  if (e.altKey) return m.alt
  return 'default'
}
