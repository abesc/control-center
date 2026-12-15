const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'
])

/**
 * A layout-independent name for a key press, such as "KeyA", "Shift+Digit1"
 * or "F5". Returns null for a bare modifier key.
 */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_CODES.has(e.code)) return null
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean)
  return [...mods, e.code].join('+')
}

/** "Shift+Digit1" -> "⇧1" style label for a tile badge. */
export function formatHotkey(combo: string): string {
  const symbols: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' }
  return combo
    .split('+')
    .map((part) => symbols[part] ?? part.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num'))
    .join('')
}

/** Keys the app uses itself and that tiles can't take. */
export const RESERVED_HOTKEYS = new Set([
  // Stop All and Fade All
  'Escape', 'Backquote',
  // zoom
  'Meta+Equal', 'Meta+Minus', 'Meta+Digit0', 'Ctrl+Equal', 'Ctrl+Minus', 'Ctrl+Digit0',
  // board list
  'Meta+Backslash', 'Ctrl+Backslash'
])

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}
