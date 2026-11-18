/** True in the desktop window, false in the tablet remote. */
export const isDesktop = typeof window !== 'undefined' && !!window.cc

/**
 * Host of the Control Center server, for the remote. In dev the remote page is
 * served by Vite, and the server address arrives as ?ws=host:port.
 */
export const serverHost = isDesktop ? '' : (new URLSearchParams(location.search).get('ws') ?? location.host)

function encodePath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/')
}

/** URL of a library audio file (desktop only; the remote never plays audio). */
export function mediaUrl(relPath: string): string {
  return `cc-media://library/${encodePath(relPath)}`
}

const KEY_STORAGE = 'cc-remote-key'

/** The remote password, remembered on this tablet. */
export function getRemoteKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

export function setRemoteKey(key: string): void {
  try {
    localStorage.setItem(KEY_STORAGE, key)
  } catch {
    /* private mode: the key lasts until the page reloads */
  }
  sessionKey = key
}

let sessionKey = getRemoteKey()

export function currentRemoteKey(): string {
  return sessionKey
}

/** URL of a tile image in the app's image store. */
export function imageUrl(name: string): string {
  const file = encodeURIComponent(name)
  if (isDesktop) return `cc-media://images/${file}`
  return `${location.protocol}//${serverHost}/images/${file}?key=${encodeURIComponent(sessionKey)}`
}
