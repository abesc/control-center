import type { FreeShowSettings, FreeShowStatus } from '@shared/types'

/** How often to ask FreeShow for its live slide. It has no event for slide changes. */
const POLL_MS = 500
/** After a failed try, wait longer, so an unreachable FreeShow isn't hammered. */
const RETRY_MS = 2000

/**
 * Follows FreeShow: asks its REST API (`get_output_slide_text`, POST to the port
 * after its WebSocket one, 5506 by default) for the text of the live slide, and
 * reports each change. FreeShow answers `{ action, data: "line 1\nline 2" }`, with
 * '' when its output is clear (from FreeShow's src/electron/utils/api.ts and
 * src/frontend/components/actions/apiGet.ts).
 */
export class FreeShowFollower {
  private settings: FreeShowSettings | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private status: FreeShowStatus = { enabled: false, connected: false, error: null, text: '' }

  constructor(
    /** The live slide's text changed; null when following stops. */
    private readonly onText: (text: string | null) => void,
    private readonly onStatus: (status: FreeShowStatus) => void
  ) {}

  getStatus(): FreeShowStatus {
    return this.status
  }

  apply(settings: FreeShowSettings): void {
    const before = this.settings
    this.settings = settings
    const changed = !before || before.enabled !== settings.enabled || before.host !== settings.host || before.port !== settings.port || before.key !== settings.key
    if (!changed) return
    if (!settings.enabled) return this.stop()
    this.setStatus({ enabled: true, connected: false, error: null, text: '' })
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // A request already on its way reschedules itself when it's done.
    if (!this.running) void this.poll()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const was = this.status.enabled
    this.setStatus({ enabled: false, connected: false, error: null, text: '' })
    if (was) this.onText(null)
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.poll(), ms)
  }

  private async poll(): Promise<void> {
    const s = this.settings
    if (!s?.enabled) return
    this.running = true
    let ok = false
    try {
      const host = s.host.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || '127.0.0.1'
      const url = `http://${host.includes(':') ? host : `${host}:${s.port || 5506}`}/`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(s.key ? { Authorization: `Bearer ${s.key}` } : {}) },
        body: JSON.stringify({ action: 'get_output_slide_text' }),
        signal: AbortSignal.timeout(1500)
      })
      if (res.status === 401) throw new Error('FreeShow wants the API password (set it here to match FreeShow)')
      if (!res.ok && res.status !== 204) throw new Error(`FreeShow answered ${res.status}`)
      const body = res.status === 204 ? null : ((await res.json()) as { data?: unknown })
      const text = typeof body?.data === 'string' ? body.data.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join(' ') : ''
      // Settings may have changed (or following stopped) while waiting.
      if (this.settings !== s || !s.enabled) return
      ok = true
      if (text !== this.status.text || !this.status.connected) {
        this.setStatus({ enabled: true, connected: true, error: null, text })
        this.onText(text)
      }
    } catch (err) {
      if (this.settings !== s || !s.enabled) return
      const msg = err instanceof Error && err.name === 'TimeoutError' ? `No answer from FreeShow at ${s.host}` : err instanceof Error ? err.message : String(err)
      const reachable = /fetch failed|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND/.test(msg) ? `Can't reach FreeShow at ${s.host}:${s.port} (is its API on? FreeShow → Settings → Connections)` : msg
      if (this.status.connected || this.status.error !== reachable) {
        // Lost FreeShow: take its slide off the wall rather than freeze on it.
        if (this.status.text) this.onText('')
        this.setStatus({ enabled: true, connected: false, error: reachable, text: '' })
      }
    } finally {
      this.running = false
      if (this.settings?.enabled) this.schedule(ok ? POLL_MS : RETRY_MS)
    }
  }

  private setStatus(status: FreeShowStatus): void {
    this.status = status
    this.onStatus(status)
  }
}
