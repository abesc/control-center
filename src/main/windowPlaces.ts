import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BrowserWindow, type Rectangle, screen } from 'electron'

/**
 * Where the extra windows (Lights, pixel preview) were, and whether they were
 * open, so they come back on the same screen and spot. Kept in its own file:
 * it belongs to this computer and its screens, so profiles don't carry it.
 */
type Place = { bounds?: Rectangle; open?: boolean }
type Places = Record<string, Place>

export class WindowPlaces {
  private places: Places = {}
  private timer: NodeJS.Timeout | null = null
  /** Windows closing because the app is quitting stay "open" for next time. */
  quitting = false

  constructor(private readonly file: string) {
    try {
      this.places = JSON.parse(readFileSync(file, 'utf8')) as Places
    } catch {
      this.places = {}
    }
  }

  static in(dir: string): WindowPlaces {
    return new WindowPlaces(join(dir, 'window-places.json'))
  }

  wasOpen(name: string): boolean {
    return !!this.places[name]?.open
  }

  /** Saved bounds, if they still land on a connected screen (a monitor may have been unplugged). */
  bounds(name: string): Rectangle | undefined {
    const b = this.places[name]?.bounds
    if (!b) return undefined
    const visible = screen.getAllDisplays().some(({ workArea: a }) => {
      const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x)
      const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y)
      return w >= 100 && h >= 60
    })
    return visible ? b : undefined
  }

  /** Follow a window: its place as it moves or resizes, and open/closed. */
  track(name: string, win: BrowserWindow): void {
    this.set(name, { open: true })
    const save = (): void => {
      if (!win.isDestroyed() && !win.isMinimized() && !win.isFullScreen()) this.set(name, { bounds: win.getNormalBounds() })
    }
    win.on('moved', save)
    win.on('resized', save)
    win.on('close', () => {
      save()
      if (!this.quitting) this.set(name, { open: false })
      this.flush()
    })
  }

  private set(name: string, patch: Place): void {
    this.places[name] = { ...this.places[name], ...patch }
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 500)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      writeFileSync(this.file, JSON.stringify(this.places, null, 2))
    } catch {
      /* not remembered this time */
    }
  }
}
