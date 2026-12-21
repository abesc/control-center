import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { boardOf } from '@shared/paths'
import {
  type AppSettings,
  type AppState,
  type Board,
  type BoardSettings,
  type IntegrationSettings,
  type CueList,
  type Scene,
  type Song,
  type Tile,
  DEFAULT_BOARD,
  DEFAULT_SETTINGS,
  TILE_COLORS
} from '@shared/types'

interface PersistedData {
  /** 2: tiles may use secondClick 'default'. */
  version: 2
  settings: AppSettings
  tiles: Record<string, Tile>
  boards: Record<string, BoardSettings>
  scenes: Scene[]
  cueLists: CueList[]
  songs: Song[]
  activeCueListId: string | null
  /** Never sent to the renderer or the remote. */
  secrets: Secrets
}

export interface SpotifySecrets {
  clientId: string
  accessToken: string
  refreshToken: string
  expiresAt: number
  user: string | null
}

interface Secrets {
  spotify?: SpotifySecrets
  /** Brave Search API key for tile images. */
  braveKey?: string
  /** Freesound.org API key for finding sounds. */
  freesoundKey?: string
}

function mergeIntegrations(base: IntegrationSettings, patch?: Partial<IntegrationSettings>): IntegrationSettings {
  return {
    ...base,
    ...patch,
    dmx: { ...base.dmx, ...patch?.dmx },
    soundSync: { ...base.soundSync, ...patch?.soundSync },
    music: { ...base.music, ...patch?.music },
    flashSafe: { ...base.flashSafe, ...patch?.flashSafe },
    pixels: { ...base.pixels, ...patch?.pixels },
    lyrics: { ...base.lyrics, ...patch?.lyrics },
    wall: { ...base.wall, ...patch?.wall },
    freeshow: { ...base.freeshow, ...patch?.freeshow },
    spotify: { ...base.spotify, ...patch?.spotify }
  }
}

/**
 * Settings on top of a base, one level deep for the grouped settings, so a
 * file written by an older (or newer) version still gets every field.
 */
export function mergeSettings(base: AppSettings, raw?: Partial<AppSettings>): AppSettings {
  // Earlier versions had one "stop-all fade" (default 400 ms). A changed value carries over to Fade All.
  const legacyFade = (raw as { stopAllFadeMs?: number } | undefined)?.stopAllFadeMs
  const { stopAllFadeMs: _old, ...rest } = (raw ?? {}) as Partial<AppSettings> & { stopAllFadeMs?: number }
  return {
    ...base,
    ...(legacyFade !== undefined && legacyFade !== 400 && rest.fadeAllMs === undefined ? { fadeAllMs: legacyFade } : {}),
    ...rest,
    remote: { ...base.remote, ...raw?.remote },
    integrations: mergeIntegrations(base.integrations, raw?.integrations),
    normalize: { ...base.normalize, ...raw?.normalize },
    photoTile: { ...base.photoTile, ...raw?.photoTile },
    mono: { ...base.mono, ...raw?.mono },
    clicks: { ...base.clicks, ...raw?.clicks, modifiers: { ...base.clicks.modifiers, ...raw?.clicks?.modifiers } },
    theme: { ...base.theme, ...raw?.theme },
    tileDisplay: { ...base.tileDisplay, ...raw?.tileDisplay },
    playingHighlight: { ...base.playingHighlight, ...raw?.playingHighlight },
    midi: { ...base.midi, ...raw?.midi }
  }
}

/** Tiles, boards, scenes, cue lists and songs: everything about the board layout except settings. */
export interface Layout {
  tiles: Record<string, Tile>
  boards: Record<string, BoardSettings>
  scenes: Scene[]
  cueLists: CueList[]
  songs: Song[]
}

export interface FileInfo {
  path: string
  fingerprint: string
  size: number
  mtimeMs: number
}

/** Files above this size default to fading out on a second click (music beds). */
const LONG_FILE_BYTES = 5 * 1024 * 1024

/**
 * Owns everything Control Center remembers: settings, per-file tile settings and
 * per-folder board settings. Audio files themselves are never modified.
 */
export class Store {
  private data: PersistedData
  private saveTimer: NodeJS.Timeout | null = null
  private emitTimer: NodeJS.Timeout | null = null
  private listeners = new Set<() => void>()

  constructor(private readonly file: string) {
    this.data = this.load()
  }

  private load(): PersistedData {
    const empty: PersistedData = {
      version: 2,
      settings: structuredClone(DEFAULT_SETTINGS),
      tiles: {},
      boards: {},
      scenes: [],
      cueLists: [],
      songs: [],
      activeCueListId: null,
      secrets: {}
    }
    if (!existsSync(this.file)) return empty
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedData> & { version?: number }
      if ((raw.version ?? 1) < 2) migrateV1(raw.tiles ?? {})
      return {
        version: 2,
        settings: mergeSettings(empty.settings, raw.settings),
        tiles: raw.tiles ?? {},
        boards: raw.boards ?? {},
        scenes: raw.scenes ?? [],
        cueLists: raw.cueLists ?? [],
        songs: raw.songs ?? [],
        activeCueListId: raw.activeCueListId ?? null,
        secrets: raw.secrets ?? {}
      }
    } catch (err) {
      // Keep the unreadable file for recovery instead of overwriting it.
      console.error('Could not read settings, starting fresh:', err)
      renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
      return empty
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flush(), 500)
    if (!this.emitTimer) {
      this.emitTimer = setTimeout(() => {
        this.emitTimer = null
        for (const l of this.listeners) l()
      }, 30)
    }
  }

  /** Write to disk now. Atomic: write a temp file, then rename over the old one. */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    renameSync(tmp, this.file)
  }

  get settings(): AppSettings {
    return this.data.settings
  }

  updateSettings(patch: Partial<AppSettings>): void {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      remote: { ...this.data.settings.remote, ...patch.remote },
      integrations: mergeIntegrations(this.data.settings.integrations, patch.integrations)
    }
    this.changed()
  }

  // ---- profiles (export / import) ------------------------------------------

  /** Settings to share: no secrets, and nothing that only fits this computer. */
  exportSettings(): Partial<AppSettings> {
    const { libraryPath: _lib, mainDeviceId: _main, cueDeviceId: _cue, ...rest } = this.data.settings
    return rest
  }

  exportLayout(): Layout {
    return { tiles: this.data.tiles, boards: this.data.boards, scenes: this.data.scenes, cueLists: this.data.cueLists, songs: this.data.songs }
  }

  /** The whole saved state, secrets included, for a local backup before an import. */
  backupTo(file: string): void {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(this.data, null, 2))
  }

  /**
   * Replace settings and/or layout from a profile. The library folder and audio
   * devices stay as they are on this computer unless a new library is given.
   */
  importProfile(parts: { settings?: Partial<AppSettings>; layout?: Partial<Layout>; libraryPath?: string }): void {
    if (parts.settings) {
      const keep = this.data.settings
      this.data.settings = {
        ...mergeSettings(DEFAULT_SETTINGS, parts.settings),
        libraryPath: keep.libraryPath,
        mainDeviceId: keep.mainDeviceId,
        cueDeviceId: keep.cueDeviceId
      }
    }
    if (parts.layout) {
      this.data.tiles = parts.layout.tiles ?? {}
      this.data.boards = parts.layout.boards ?? {}
      this.data.scenes = parts.layout.scenes ?? []
      this.data.cueLists = parts.layout.cueLists ?? []
      this.data.songs = parts.layout.songs ?? []
      this.data.activeCueListId = this.data.cueLists[0]?.id ?? null
    }
    if (parts.libraryPath) this.data.settings.libraryPath = parts.libraryPath
    this.changed()
  }

  /** Drop references to tile images that aren't on disk (e.g. a layout imported without its images). */
  forgetMissingImages(exists: (name: string) => boolean): number {
    let n = 0
    for (const t of Object.values(this.data.tiles)) {
      if (t.image && !exists(t.image)) {
        t.image = null
        t.imageCredit = undefined
        t.imageAuto = undefined
        n++
      }
    }
    if (n) this.changed()
    return n
  }

  get songs(): Song[] {
    return this.data.songs
  }

  get scenes(): Scene[] {
    return this.data.scenes
  }

  createScene(name: string): string {
    const id = randomUUID()
    const color = TILE_COLORS[(this.data.scenes.length + 7) % TILE_COLORS.length]
    this.data.scenes.push({ id, name, color, actions: [] })
    this.changed()
    return id
  }

  updateScene(id: string, patch: Partial<Omit<Scene, 'id'>>): void {
    this.data.scenes = this.data.scenes.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc))
    this.changed()
  }

  deleteScene(id: string): void {
    this.data.scenes = this.data.scenes.filter((sc) => sc.id !== id)
    this.changed()
  }

  createSong(title: string): string {
    const id = randomUUID()
    this.data.songs.push({ id, title, lines: [], direction: 'auto' })
    this.changed()
    return id
  }

  updateSong(id: string, patch: Partial<Omit<Song, 'id'>>): void {
    this.data.songs = this.data.songs.map((s) => (s.id === id ? { ...s, ...patch } : s))
    this.changed()
  }

  deleteSong(id: string): void {
    this.data.songs = this.data.songs.filter((s) => s.id !== id)
    this.changed()
  }

  createCueList(name: string): string {
    const id = randomUUID()
    this.data.cueLists.push({ id, name, cues: [], standby: 0 })
    this.data.activeCueListId = id
    this.changed()
    return id
  }

  updateCueList(id: string, patch: Partial<Omit<CueList, 'id'>>): void {
    this.data.cueLists = this.data.cueLists.map((l) => {
      if (l.id !== id) return l
      const next = { ...l, ...patch }
      next.standby = Math.max(0, Math.min(next.cues.length, Math.round(next.standby)))
      return next
    })
    this.changed()
  }

  deleteCueList(id: string): void {
    this.data.cueLists = this.data.cueLists.filter((l) => l.id !== id)
    if (this.data.activeCueListId === id) this.data.activeCueListId = this.data.cueLists[0]?.id ?? null
    this.changed()
  }

  setActiveCueList(id: string | null): void {
    this.data.activeCueListId = id
    this.changed()
  }

  get imageSearchKey(): string {
    return this.data.secrets.braveKey ?? ''
  }

  setImageSearchKey(key: string): void {
    this.data.secrets.braveKey = key || undefined
    this.changed()
  }

  get freesoundKey(): string {
    return this.data.secrets.freesoundKey ?? ''
  }

  setFreesoundKey(key: string): void {
    this.data.secrets.freesoundKey = key || undefined
    this.changed()
  }

  /** Add a tile for a sound the app just saved, before the watcher reports the file. */
  addDownloadedSound(file: { path: string; size: number; mtimeMs: number }, title: string, credit: string): string {
    const tiles = Object.values(this.data.tiles).filter((t) => t.boardId === undefined)
    const id = tiles.find((t) => t.path === file.path)?.id ?? randomUUID()
    this.data.tiles[id] = { ...defaultTile(id, { ...file, fingerprint: '' }, tiles.length), title, soundCredit: credit }
    this.changed()
    return id
  }

  get spotifySecrets(): SpotifySecrets | undefined {
    return this.data.secrets.spotify
  }

  setSpotifySecrets(secrets: SpotifySecrets | undefined): void {
    this.data.secrets.spotify = secrets
    this.changed()
  }

  /** Remove a board's settings and custom tiles. Its folder on disk is left alone. */
  deleteBoard(id: string): void {
    for (const t of Object.values(this.data.tiles)) if (t.boardId === id) delete this.data.tiles[t.id]
    delete this.data.boards[id]
    this.changed()
  }

  /** A tile with no sound file, for device actions such as "Blackout". */
  createCustomTile(boardId: string): string {
    const id = randomUUID()
    const count = Object.keys(this.data.tiles).length
    this.data.tiles[id] = {
      id,
      path: '',
      boardId,
      fingerprint: '',
      size: 0,
      mtimeMs: 0,
      missing: false,
      title: 'New tile',
      emoji: '',
      image: null,
      color: TILE_COLORS[count % TILE_COLORS.length],
      tileSize: '1x1',
      hotkey: null,
      actions: []
    }
    this.changed()
    return id
  }

  /**
   * Add a copy of a tile to another board, with all its settings except the
   * hotkey and MIDI pad, which can only fire one tile. `file` is the copied
   * sound; custom tiles have none. If a tile remembered from a file that used to
   * have that path exists, the copy takes its place, so no two share a path.
   */
  addTileCopy(source: Tile, boardId: string, file?: { path: string; size: number; mtimeMs: number }): string {
    const old = file && Object.values(this.data.tiles).find((t) => t.boardId === undefined && t.path === file.path)
    const id = old?.id ?? randomUUID()
    const copy: Tile = { ...structuredClone(source), ...file, id, missing: false, hotkey: null, midi: undefined, hidden: undefined }
    if (file) {
      // Same sound, so the loudness measured for the original still holds.
      if (copy.loudness && source.loudness?.mtimeMs === source.mtimeMs) copy.loudness.mtimeMs = file.mtimeMs
    } else copy.boardId = boardId
    this.data.tiles[id] = copy
    this.changed()
    return id
  }

  /** Only custom tiles can be deleted; file tiles go away with their file. */
  deleteCustomTile(id: string): void {
    if (this.data.tiles[id]?.boardId === undefined) return
    delete this.data.tiles[id]
    this.changed()
  }

  getTile(id: string): Tile | undefined {
    return this.data.tiles[id]
  }

  updateTile(id: string, patch: Partial<Omit<Tile, 'id' | 'path' | 'fingerprint'>>): void {
    const tile = this.data.tiles[id]
    if (!tile) return
    this.data.tiles[id] = { ...tile, ...patch }
    this.changed()
  }

  updateBoard(id: string, patch: Partial<BoardSettings>): void {
    this.data.boards[id] = { ...DEFAULT_BOARD, ...this.data.boards[id], ...patch }
    this.changed()
  }

  /** Save the order of the board list, for the sidebar and the tablet. */
  reorderBoards(ids: string[]): void {
    ids.forEach((id, rank) => this.updateBoard(id, { rank }))
  }

  // ---- library reconciliation -------------------------------------------

  /**
   * A file appeared or changed. Match it to existing settings by path, then
   * by fingerprint against tiles whose file is gone (a rename or move), and
   * otherwise create a tile with defaults.
   */
  fileSeen(file: FileInfo, fileExists: (relPath: string) => boolean): void {
    const tiles = Object.values(this.data.tiles).filter((t) => t.boardId === undefined)
    let tile = tiles.find((t) => t.path === file.path)
    if (!tile) {
      // On a rename, the watcher may report the new path before the old one
      // disappears, so also accept a tile whose old path no longer exists.
      tile = tiles.find((t) => t.fingerprint === file.fingerprint && (t.missing || !fileExists(t.path)))
    }
    if (tile) {
      Object.assign(tile, { ...file, missing: false })
    } else {
      const id = randomUUID()
      this.data.tiles[id] = defaultTile(id, file, tiles.length)
    }
    this.changed()
  }

  fileGone(relPath: string): void {
    const tile = Object.values(this.data.tiles).find((t) => t.boardId === undefined && t.path === relPath && !t.missing)
    if (!tile) return
    tile.missing = true
    this.changed()
  }

  /**
   * Mark tiles whose files are gone as missing: a safety net for deletions the
   * folder watcher didn't report.
   */
  recheckFiles(exists: (relPath: string) => boolean): void {
    let gone = false
    for (const tile of Object.values(this.data.tiles)) {
      if (tile.boardId !== undefined || tile.missing || exists(tile.path)) continue
      tile.missing = true
      gone = true
    }
    if (gone) this.changed()
  }

  /** After a full scan, mark tiles whose files were not found as missing. */
  scanComplete(seenPaths: Set<string>): void {
    for (const tile of Object.values(this.data.tiles)) {
      if (tile.boardId === undefined && !tile.missing && !seenPaths.has(tile.path)) tile.missing = true
    }
    this.changed()
  }

  markAllMissing(): void {
    for (const tile of Object.values(this.data.tiles)) if (tile.boardId === undefined) tile.missing = true
    this.changed()
  }

  // ---- views ---------------------------------------------------------------

  snapshot(remoteUrls: string[]): AppState {
    const present = Object.values(this.data.tiles).filter((t) => !t.missing)
    const byFolder = new Map<string, Tile[]>()
    for (const tile of present) {
      const folder = boardOf(tile)
      if (!byFolder.has(folder)) byFolder.set(folder, [])
      byFolder.get(folder)!.push(tile)
    }

    for (const [id, b] of Object.entries(this.data.boards)) {
      if (b.created && !byFolder.has(id)) byFolder.set(id, [])
    }

    const boards: Board[] = [...byFolder.entries()]
      .sort(([a], [b]) => {
        const ra = this.data.boards[a]?.rank ?? Infinity
        const rb = this.data.boards[b]?.rank ?? Infinity
        return ra !== rb ? ra - rb : a.localeCompare(b)
      })
      .map(([id, folderTiles]) => {
        const settings = { ...DEFAULT_BOARD, ...this.data.boards[id] }
        const rank = new Map(settings.order.map((tileId, i) => [tileId, i]))
        const tileIds = folderTiles
          .sort((a, b) => {
            const ra = rank.get(a.id) ?? Infinity
            const rb = rank.get(b.id) ?? Infinity
            return ra !== rb ? ra - rb : a.title.localeCompare(b.title)
          })
          .map((t) => t.id)
        return {
          ...settings,
          id,
          label: settings.name || (id ? posix.basename(id) : 'Library'),
          group: id.includes('/') ? posix.dirname(id) : '',
          tileIds
        }
      })

    const tiles: Record<string, Tile> = {}
    for (const t of present) tiles[t.id] = t
    const spotify = this.data.secrets.spotify
    return {
      settings: this.data.settings,
      boards,
      tiles,
      remoteUrls,
      spotify: { connected: !!spotify, user: spotify?.user ?? null },
      scenes: this.data.scenes,
      cueLists: this.data.cueLists,
      songs: this.data.songs,
      activeCueListId: this.data.cueLists.some((l) => l.id === this.data.activeCueListId) ? this.data.activeCueListId : (this.data.cueLists[0]?.id ?? null),
      imageSearch: this.data.secrets.braveKey ? 'brave' : 'wikimedia',
      freesound: !!this.data.secrets.freesoundKey
    }
  }
}

function defaultTile(id: string, file: FileInfo, index: number): Tile {
  const base = posix.basename(file.path).replace(/\.[^.]+$/, '')
  return {
    id,
    ...file,
    missing: false,
    title: base.replace(/[_]+/g, ' ').trim(),
    emoji: '',
    image: null,
    color: TILE_COLORS[index % TILE_COLORS.length],
    tileSize: '1x1',
    hotkey: null,
    actions: [
      {
        type: 'audio',
        secondClick: 'default',
        volume: 1,
        loop: false,
        fadeInMs: 0,
        fadeOutMs: 2000
      }
    ]
  }
}

/**
 * Version 1 gave every tile an explicit second-click picked by file size. Those
 * automatic values become 'default', so the new Settings → Clicks defaults
 * apply to them. A value that differs from the automatic one was the user's
 * choice and is kept.
 */
function migrateV1(tiles: Record<string, Tile>): void {
  for (const tile of Object.values(tiles)) {
    for (const a of tile.actions) {
      if (a.type !== 'audio') continue
      const auto = tile.size > LONG_FILE_BYTES ? 'fadeOut' : 'restart'
      if (a.secondClick === auto) a.secondClick = 'default'
    }
  }
}

export function storeFile(userData: string): string {
  return join(userData, 'control-center.json')
}
