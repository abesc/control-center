import { createHash, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { type AppState, type ClientMessage, type LyricsCommand, type LyricsLive, type PlaybackState, type RemoteCommand, type ServerMessage, type WallCommand, cueLabel, formatCountdown } from '@shared/types'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json'
}

export interface RemoteHooks {
  /** Built renderer folder (production), or null in dev. */
  staticDir: string | null
  /** Dev server URL to redirect the remote page to, in dev. */
  devUrl: string | null
  imagesDir: string
  /** '' turns the password off. */
  getPassword: () => string
  /** State for remote clients, with secrets removed. */
  getState: () => AppState
  getPlayback: () => PlaybackState
  /** What's on the lyric wall now. */
  getLyrics: () => LyricsLive | null
  /** What the wall extras show now, as tablets get it. */
  getWall: () => Extract<ServerMessage, { type: 'wall' }>
  command: (cmd: RemoteCommand) => void
  setMasterVolume: (volume: number) => void
  setBoardVolume: (boardId: string, volume: number) => void
}

/**
 * HTTP + WebSocket server for the tablet remote and for Bitfocus Companion.
 *
 *   GET  /                    tablet web UI
 *   WS   /ws                  live state, playback and commands
 *   GET|POST /api/trigger/:id fire a tile (Companion "HTTP request" action)
 *   GET|POST /api/fade-all    fade everything out (Fade All time from settings)
 *   GET|POST /api/stop-all    cut everything at once
 *   GET|POST /api/go          cue list: fire the standby cue of the active list
 *   GET|POST /api/cue/next    move standby down one (skip a cue)
 *   GET|POST /api/cue/previous move standby up one
 *   GET|POST /api/lyrics/next      lyric wall: next line (previous, blank, stop the same way)
 *   GET|POST /api/lyrics/song/:id  put a song up, dark before its first line; ?line=n shows line n
 *   GET|POST /api/wall/message?text=…   a message on the wall (over lyrics)
 *   GET|POST /api/wall/clock | /api/wall/scoreboard | /api/wall/loop | /api/wall/clear
 *   GET|POST /api/wall/countdown?sec=n  (or ?min=n) start a countdown; /api/wall/countdown/pause toggles it, /api/wall/countdown/add?sec=n
 *   GET|POST /api/score/:team/add?n=1   scoreboard (team: 1-based number or name); /set?n=… sets it, /api/score/reset sets all to 0
 *   GET  /api/state           boards, tiles, the active cue list, songs and the lyric wall as JSON
 *
 * Everything except the page itself needs the password: as ?key= on the URL
 * or the X-Control-Key header. WebSocket clients with a wrong key are closed
 * with code 4001.
 */
export class RemoteServer {
  private http: Server | null = null
  private wss: WebSocketServer | null = null
  private port = 0

  constructor(private readonly hooks: RemoteHooks) {}

  async start(port: number): Promise<void> {
    await this.stop()
    const http = createServer((req, res) => this.handle(req, res))
    const wss = new WebSocketServer({ noServer: true })
    http.on('upgrade', (req, socket, head) => {
      if (req.url?.split('?')[0] !== '/ws') return socket.destroy()
      const key = new URL(req.url ?? '/', 'http://x').searchParams.get('key')
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (!this.authorized(key)) return ws.close(4001, 'Wrong password')
        this.onSocket(ws)
      })
    })
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject)
      http.listen(port, '0.0.0.0', () => resolve())
    })
    this.http = http
    this.wss = wss
    this.port = port
  }

  async stop(): Promise<void> {
    for (const c of this.wss?.clients ?? []) c.terminate()
    this.wss?.close()
    await new Promise<void>((r) => (this.http ? this.http.close(() => r()) : r()))
    this.http = null
    this.wss = null
    this.port = 0
  }

  get running(): boolean {
    return !!this.http
  }

  urls(): string[] {
    if (!this.port) return []
    const out: string[] = []
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list ?? []) {
        if (net.family === 'IPv4' && !net.internal) out.push(`http://${net.address}:${this.port}`)
      }
    }
    return out.length ? out : [`http://localhost:${this.port}`]
  }

  broadcast(msg: ServerMessage): void {
    if (!this.wss) return
    const data = JSON.stringify(msg)
    for (const c of this.wss.clients) if (c.readyState === c.OPEN) c.send(data)
  }

  private authorized(key: string | null | undefined): boolean {
    const password = this.hooks.getPassword()
    if (!password) return true
    // Compare digests so the check takes the same time whatever the input.
    const digest = (v: string): Buffer => createHash('sha256').update(v).digest()
    return timingSafeEqual(digest(key ?? ''), digest(password))
  }

  private onSocket(ws: WebSocket): void {
    ws.send(JSON.stringify({ type: 'state', state: this.hooks.getState() } satisfies ServerMessage))
    ws.send(JSON.stringify({ type: 'playback', playback: this.hooks.getPlayback() } satisfies ServerMessage))
    ws.send(JSON.stringify({ type: 'lyrics', live: this.hooks.getLyrics() } satisfies ServerMessage))
    ws.send(JSON.stringify(this.hooks.getWall() satisfies ServerMessage))
    ws.on('message', (raw) => {
      let msg: ClientMessage
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      switch (msg.type) {
        case 'trigger':
          if (typeof msg.tileId === 'string') this.hooks.command({ type: 'trigger', tileId: msg.tileId })
          break
        case 'stopAll':
          this.hooks.command({ type: 'stopAll', hard: !!msg.hard })
          break
        case 'seek':
          if (typeof msg.tileId === 'string' && Number.isFinite(msg.sec)) this.hooks.command({ type: 'seek', tileId: msg.tileId, sec: Number(msg.sec) })
          break
        case 'pauseResume':
        case 'stopTile':
          if (typeof msg.tileId === 'string') this.hooks.command({ type: msg.type, tileId: msg.tileId })
          break
        case 'go':
          this.hooks.command({ type: 'go' })
          break
        case 'cueStandby':
          if (Number.isInteger(msg.index)) this.hooks.command({ type: 'cueStandby', index: msg.index })
          break
        case 'cueStep':
          if (msg.delta === 1 || msg.delta === -1) this.hooks.command({ type: 'cueStep', delta: msg.delta })
          break
        case 'lyrics': {
          const cmd = checkLyrics(msg.cmd)
          if (cmd) this.hooks.command({ type: 'lyrics', cmd })
          break
        }
        case 'wall': {
          const cmd = checkWall(msg.cmd)
          if (cmd) this.hooks.command({ type: 'wall', cmd })
          break
        }
        case 'score': {
          const team = msg.team === null ? null : Number.isInteger(msg.team) ? (msg.team as number) : undefined
          if (team === undefined) break
          const delta = Number.isFinite(msg.delta) ? Number(msg.delta) : undefined
          const set = Number.isFinite(msg.set) ? Number(msg.set) : undefined
          if (delta !== undefined || set !== undefined) this.hooks.command({ type: 'score', team, delta, set })
          break
        }
        case 'setMasterVolume':
          this.hooks.setMasterVolume(clamp01(msg.volume))
          break
        case 'setBoardVolume':
          if (typeof msg.boardId === 'string') this.hooks.setBoardVolume(msg.boardId, clamp01(msg.volume))
          break
      }
    })
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = decodeURIComponent(url.pathname)

    const keyed = path.startsWith('/api/') || path.startsWith('/images/')
    const key = url.searchParams.get('key') ?? (req.headers['x-control-key'] as string | undefined)
    if (keyed && !this.authorized(key)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      return void res.end(JSON.stringify({ error: 'wrong or missing password (?key=…)' }))
    }

    if (path.startsWith('/api/')) return this.api(req, res, path, url)

    if (path === '/' || path === '/remote' || path === '/remote.html') {
      if (this.hooks.devUrl) {
        res.writeHead(302, { Location: `${this.hooks.devUrl}/remote.html?ws=${req.headers.host}` })
        return void res.end()
      }
      return this.file(res, this.hooks.staticDir, 'remote.html')
    }
    if (path.startsWith('/images/')) return this.file(res, this.hooks.imagesDir, path.slice('/images/'.length))
    return this.file(res, this.hooks.staticDir, path.slice(1))
  }

  private api(req: IncomingMessage, res: ServerResponse, path: string, url: URL): void {
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify(body))
    }
    if (req.method !== 'GET' && req.method !== 'POST') return json(405, { error: 'method not allowed' })

    const trigger = path.match(/^\/api\/trigger\/([^/]+)$/)
    if (trigger) {
      const tileId = trigger[1]
      if (!this.hooks.getState().tiles[tileId]) return json(404, { error: 'unknown tile' })
      this.hooks.command({ type: 'trigger', tileId })
      return json(200, { ok: true })
    }
    if (path === '/api/fade-all' || path === '/api/stop-all') {
      this.hooks.command({ type: 'stopAll', hard: path === '/api/stop-all' })
      return json(200, { ok: true })
    }
    if (path === '/api/go') {
      this.hooks.command({ type: 'go' })
      return json(200, { ok: true })
    }
    if (path === '/api/cue/next' || path === '/api/cue/previous') {
      this.hooks.command({ type: 'cueStep', delta: path === '/api/cue/next' ? 1 : -1 })
      return json(200, { ok: true })
    }
    const lyric = path.match(/^\/api\/lyrics\/(next|previous|blank|stop)$/)
    if (lyric) {
      const op = lyric[1]
      const cmd: LyricsCommand =
        op === 'next' || op === 'previous' ? { type: 'lyricsStep', delta: op === 'next' ? 1 : -1 } : op === 'blank' ? { type: 'lyricsBlank' } : { type: 'lyricsStop' }
      this.hooks.command({ type: 'lyrics', cmd })
      return json(200, { ok: true })
    }
    const song = path.match(/^\/api\/lyrics\/song\/([^/]+)$/)
    if (song) {
      const found = this.hooks.getState().songs.find((s) => s.id === song[1])
      if (!found) return json(404, { error: 'unknown song' })
      const line = Number(url.searchParams.get('line'))
      const index = Number.isInteger(line) && line >= 1 ? Math.min(line, found.lines.length) - 1 : -1
      this.hooks.command({ type: 'lyrics', cmd: { type: 'lyricsLoad', songId: found.id, index } })
      return json(200, { ok: true })
    }
    const wall = path.match(/^\/api\/wall\/(message|clock|scoreboard|loop|clear|countdown|countdown\/pause|countdown\/add)$/)
    if (wall) {
      const op = wall[1]
      const num = (k: string): number => Number(url.searchParams.get(k))
      let cmd: WallCommand
      if (op === 'message') {
        const text = (url.searchParams.get('text') ?? '').trim()
        if (!text) return json(400, { error: 'add ?text=' })
        cmd = { type: 'wallMessage', text }
      } else if (op === 'countdown') {
        const sec = url.searchParams.has('min') ? num('min') * 60 : num('sec')
        if (!Number.isFinite(sec) || sec <= 0) return json(400, { error: 'add ?sec= or ?min=' })
        cmd = { type: 'wallCountdown', sec }
      } else if (op === 'countdown/pause') cmd = { type: 'wallCountdownPause' }
      else if (op === 'countdown/add') {
        const sec = url.searchParams.has('min') ? num('min') * 60 : num('sec')
        if (!Number.isFinite(sec) || !sec) return json(400, { error: 'add ?sec= or ?min=' })
        cmd = { type: 'wallCountdownAdd', sec }
      } else if (op === 'clear') cmd = { type: 'wallClear' }
      else cmd = { type: 'wallShow', kind: op as 'clock' | 'scoreboard' | 'loop' }
      this.hooks.command({ type: 'wall', cmd })
      return json(200, { ok: true })
    }
    if (path === '/api/score/reset') {
      this.hooks.command({ type: 'score', team: null, set: 0 })
      return json(200, { ok: true })
    }
    const score = path.match(/^\/api\/score\/([^/]+)\/(add|set)$/)
    if (score) {
      const teams = this.hooks.getState().settings.integrations.wall.teams
      const key = decodeURIComponent(score[1])
      const byNumber = /^\d+$/.test(key) ? Number(key) - 1 : -1
      const team = byNumber >= 0 && byNumber < teams.length ? byNumber : teams.findIndex((t) => t.name.trim().toLowerCase() === key.trim().toLowerCase())
      if (team < 0) return json(404, { error: 'unknown team' })
      const n = url.searchParams.has('n') ? Number(url.searchParams.get('n')) : score[2] === 'add' ? 1 : NaN
      if (!Number.isFinite(n)) return json(400, { error: 'add ?n=' })
      this.hooks.command(score[2] === 'add' ? { type: 'score', team, delta: n } : { type: 'score', team, set: n })
      return json(200, { ok: true })
    }
    if (path === '/api/state') {
      const { boards, tiles, cueLists, activeCueListId, songs, settings } = this.hooks.getState()
      const live = this.hooks.getLyrics()
      const wallNow = this.hooks.getWall()
      const list = cueLists.find((l) => l.id === activeCueListId)
      return json(200, {
        boards: boards.map((b) => ({ id: b.id, label: b.label, tileIds: b.tileIds })),
        tiles: Object.values(tiles).map((t) => ({ id: t.id, title: t.title, path: t.path })),
        cueList: list
          ? { id: list.id, name: list.name, standby: list.standby, cues: list.cues.map((c) => ({ id: c.id, label: cueLabel(c, tiles) })) }
          : null,
        songs: songs.map((s) => ({ id: s.id, title: s.title, lines: s.lines.length })),
        lyrics: live
          ? { songId: live.songId, line: live.index + 1, blank: live.blank, text: songs.find((s) => s.id === live.songId)?.lines[live.index] ?? '' }
          : null,
        wall: wallNow.live
          ? {
              kind: wallNow.live.kind,
              ...(wallNow.live.kind === 'message' ? { text: wallNow.live.text } : {}),
              ...(wallNow.live.kind === 'countdown' ? { left: formatCountdown(wallNow.leftMs ?? 0), paused: wallNow.live.endsAt === null } : {})
            }
          : null,
        teams: settings.integrations.wall.teams
      })
    }
    json(404, { error: 'not found' })
  }

  private file(res: ServerResponse, dir: string | null, rel: string): void {
    const full = dir ? normalize(join(dir, rel)) : null
    if (!dir || !full || !full.startsWith(normalize(dir) + sep) || !existsSync(full) || !statSync(full).isFile()) {
      res.writeHead(404)
      return void res.end('Not found')
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(full).toLowerCase()] ?? 'application/octet-stream' })
    createReadStream(full).pipe(res)
  }
}

/** A lyrics command from a tablet, checked field by field. */
function checkLyrics(raw: unknown): LyricsCommand | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  switch (c.type) {
    case 'lyricsLoad':
      if (typeof c.songId !== 'string') return null
      return { type: 'lyricsLoad', songId: c.songId, ...(Number.isInteger(c.index) ? { index: c.index as number } : {}) }
    case 'lyricsStep':
      return c.delta === 1 || c.delta === -1 ? { type: 'lyricsStep', delta: c.delta } : null
    case 'lyricsBlank':
      return { type: 'lyricsBlank', ...(typeof c.blank === 'boolean' ? { blank: c.blank } : {}) }
    case 'lyricsStop':
      return { type: 'lyricsStop' }
  }
  return null
}

/** A wall command from a tablet, checked field by field. */
function checkWall(raw: unknown): WallCommand | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  switch (c.type) {
    case 'wallMessage':
      return typeof c.text === 'string' && c.text.trim() ? { type: 'wallMessage', text: c.text.slice(0, 300) } : null
    case 'wallShow':
      return c.kind === 'clock' || c.kind === 'scoreboard' || c.kind === 'loop' ? { type: 'wallShow', kind: c.kind } : null
    case 'wallCountdown':
      return Number.isFinite(c.sec) && (c.sec as number) > 0 ? { type: 'wallCountdown', sec: c.sec as number } : null
    case 'wallCountdownAdd':
      return Number.isFinite(c.sec) && c.sec !== 0 ? { type: 'wallCountdownAdd', sec: c.sec as number } : null
    case 'wallCountdownPause':
      return { type: 'wallCountdownPause' }
    case 'wallClear':
      return { type: 'wallClear' }
  }
  return null
}

function clamp01(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1
}
