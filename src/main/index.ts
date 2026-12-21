import { randomUUID } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import type { AppSettings, AppState, BoardSettings, CueList, DeviceAction, FreesoundResult, PixelCommand, PixelLive, FreesoundSearch, ImageResult, PlaybackState, RemoteCommand, Scene, ServerMessage, Song, SoundFrame, Tile } from '@shared/types'
import { errorText, Integrations } from './integrations'
import { FreeShowFollower } from './integrations/freeshow'
import { memeQuery, queryFromTitle, saveFromBytes, saveFromClipboard, saveFromUrl, saveImage, searchImages, thumbnails } from './images'
import { fineTuneStatus, runningApps, setAppVolume, toggleAppMute } from './finetune'
import { downloadFreesound, searchFreesound, soundCredit, soundFileName } from './freesound'
import { Library } from './library'
import { extractProfile, listSounds, PROFILE_FORMAT, type ProfileManifest, type ProfileParts, readManifest, writeProfile } from './profile'
import { RemoteServer } from './remote'
import { type Layout, Store, storeFile } from './store'
import { Updates } from './updates'
import { WindowPlaces } from './windowPlaces'

// CC_USER_DATA points the app at a separate settings folder (testing, or a second profile).
if (process.env.CC_USER_DATA) app.setPath('userData', process.env.CC_USER_DATA)

protocol.registerSchemesAsPrivileged([
  { scheme: 'cc-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
])

if (!app.requestSingleInstanceLock()) app.quit()
// Windows groups taskbar entries and notifications by this id; match the installer's appId.
if (process.platform === 'win32') app.setAppUserModelId('org.moshava.controlcenter')
// Remote triggers arrive without a user gesture; let them play.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const imagesDir = join(app.getPath('userData'), 'images')
const store = new Store(storeFile(app.getPath('userData')))
const places = WindowPlaces.in(app.getPath('userData'))
const library = new Library(store)
// Coming back to the app (say from the Finder, after deleting sounds): make sure every tile's file is still there.
app.on('browser-window-focus', () => library.recheck())
let playback: PlaybackState = {}
let win: BrowserWindow | null = null
/** The pixel preview popped out into its own window, e.g. for a second screen. */
let pixelWin: BrowserWindow | null = null
/** The whole Lights panel (faders and pixels) popped out into its own window. */
let lightsWin: BrowserWindow | null = null
const updates = new Updates((s) => win?.webContents.send('update', s))

function reportError(msg: string): void {
  console.error(msg)
  win?.webContents.send('error', msg)
}

const integrations = new Integrations(store, reportError, (status) => {
  win?.webContents.send('pixels:status', status)
  pixelWin?.webContents.send('pixels:status', status)
  lightsWin?.webContents.send('pixels:status', status)
}, { command: pixelCommand, live: () => pixelLive })

/** What the pixel engine last reported as live, for the remote and scene capture. */
let pixelLive: PixelLive = { test: null, lyrics: null, effects: [], wall: null }

/** What tablets get about the wall: a countdown as time left, since their clocks may differ. */
function wallMessage(): Extract<ServerMessage, { type: 'wall' }> {
  const w = pixelLive.wall
  return w?.kind === 'countdown' ? { type: 'wall', live: w, leftMs: w.endsAt !== null ? Math.max(0, w.endsAt - Date.now()) : w.leftMs } : { type: 'wall', live: w }
}

/** Lyrics and effects run in the desktop window's pixel engine, like the Lights window's commands. */
function pixelCommand(cmd: PixelCommand): void {
  win?.webContents.send('pixels:control', { type: 'command', cmd })
}

/** Following FreeShow: its live slide goes to the desktop window's pixel engine. */
const freeshow = new FreeShowFollower(
  (text) => pixelCommand({ type: 'freeshowText', text }),
  (status) => {
    win?.webContents.send('freeshow:status', status)
    lightsWin?.webContents.send('freeshow:status', status)
  }
)

/** The state remote clients see: the same, minus the passwords. */
function remoteState(): AppState {
  const state = store.snapshot(remote.urls())
  const ints = { ...state.settings.integrations, freeshow: { ...state.settings.integrations.freeshow, key: '' } }
  return { ...state, settings: { ...state.settings, remote: { ...state.settings.remote, password: '' }, integrations: ints } }
}

const remote = new RemoteServer({
  staticDir: process.env.ELECTRON_RENDERER_URL ? null : join(__dirname, '../renderer'),
  devUrl: process.env.ELECTRON_RENDERER_URL ?? null,
  imagesDir,
  getPassword: () => store.settings.remote.password,
  getState: remoteState,
  getPlayback: () => playback,
  getLyrics: () => pixelLive.lyrics,
  getWall: wallMessage,
  command: (cmd) => sendCommand(cmd),
  setMasterVolume: (volume) => store.updateSettings({ masterVolume: volume }),
  setBoardVolume: (boardId, volume) => store.updateBoard(boardId, { volume })
})

function sendCommand(cmd: RemoteCommand): void {
  // Audio plays in the desktop window, so remote commands are forwarded there.
  if (cmd.type === 'lyrics' || cmd.type === 'wall') pixelCommand(cmd.cmd)
  else if (cmd.type === 'score') {
    try {
      integrations.score(cmd.team, cmd.delta, cmd.set)
    } catch (err) {
      reportError(errorText(err))
    }
  }
  else win?.webContents.send('remote:command', cmd)
}

store.onChange(() => {
  const state = store.snapshot(remote.urls())
  win?.webContents.send('state', state)
  // The popped-out Lights and preview windows show settings too (devices, wall, lyrics look).
  lightsWin?.webContents.send('state', state)
  pixelWin?.webContents.send('state', state)
  remote.broadcast({ type: 'state', state: remoteState() })
  integrations.applySettings(store.settings)
  freeshow.apply(store.settings.integrations.freeshow)
})

async function applyRemoteSettings(): Promise<void> {
  const { enabled, port } = store.settings.remote
  try {
    if (enabled) await remote.start(port)
    else await remote.stop()
  } catch (err) {
    console.error('Remote server failed to start:', err)
    dialog.showErrorBox('Remote control', `Could not start the remote server on port ${port}.\n${String(err)}`)
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: store.settings.theme.background,
    title: 'Control Center',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // Keep audio timing steady while the window is in the background.
      backgroundThrottling: false
    }
  })
  // Closing the main window quits, so the extra windows it takes along should reopen next time.
  win.on('close', () => (places.quitting = true))
  // Bring back the windows that were popped out when the app last quit.
  win.webContents.once('did-finish-load', () => {
    // A reloaded window starts with an empty pixel engine: give it FreeShow's slide again.
    const fs = freeshow.getStatus()
    if (fs.enabled && fs.text) pixelCommand({ type: 'freeshowText', text: fs.text })
    if (places.wasOpen('lights')) openLightsWindow()
    if (places.wasOpen('pixels')) openPixelWindow()
  })
  win.on('closed', () => {
    win = null
    pixelWin?.close()
    lightsWin?.close()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function openLightsWindow(): void {
  if (lightsWin) return lightsWin.focus()
  lightsWin = new BrowserWindow({
    width: 1200,
    height: 560,
    ...places.bounds('lights'),
    minWidth: 640,
    minHeight: 300,
    backgroundColor: store.settings.theme.background,
    title: 'Control Center Lights',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, backgroundThrottling: false }
  })
  lightsWin.on('closed', () => {
    lightsWin = null
    win?.webContents.send('lights:popout', false)
  })
  places.track('lights', lightsWin)
  win?.webContents.send('lights:popout', true)
  if (process.env.ELECTRON_RENDERER_URL) void lightsWin.loadURL(`${process.env.ELECTRON_RENDERER_URL}/lights.html`)
  else void lightsWin.loadFile(join(__dirname, '../renderer/lights.html'))
}

function openPixelWindow(): void {
  if (pixelWin) return pixelWin.focus()
  pixelWin = new BrowserWindow({
    width: 1000,
    height: 420,
    ...places.bounds('pixels'),
    minWidth: 320,
    minHeight: 160,
    backgroundColor: '#000000',
    title: 'Control Center Pixels',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, backgroundThrottling: false }
  })
  pixelWin.on('closed', () => {
    pixelWin = null
    win?.webContents.send('pixels:popout', false)
  })
  places.track('pixels', pixelWin)
  win?.webContents.send('pixels:popout', true)
  if (process.env.ELECTRON_RENDERER_URL) void pixelWin.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pixels.html`)
  else void pixelWin.loadFile(join(__dirname, '../renderer/pixels.html'))
}

// ---- media protocol: cc-media://library/<path> and cc-media://images/<name> ---

const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
}

function resolveMedia(url: URL): string | null {
  const rel = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (url.host === 'library') return library.resolve(rel)
  if (url.host === 'images') {
    const full = normalize(join(imagesDir, rel))
    return full.startsWith(imagesDir + sep) ? full : null
  }
  return null
}

/** Serves files with Range support so long tracks can stream and seek. */
function serveFile(full: string, range: string | null): Response {
  const size = statSync(full).size
  const type = AUDIO_TYPES[extname(full).toLowerCase()] ?? 'application/octet-stream'
  const m = range?.match(/bytes=(\d*)-(\d*)/)
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    const body = Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream
    return new Response(body, {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*'
      }
    })
  }
  const body = Readable.toWeb(createReadStream(full)) as ReadableStream
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*'
    }
  })
}

// ---- IPC -------------------------------------------------------------------

function registerIpc(): void {
  ipcMain.handle('state:get', () => store.snapshot(remote.urls()))
  ipcMain.handle('playback:get', () => playback)

  ipcMain.handle('tile:update', (_e, id: string, patch: Partial<Tile>) => {
    const { id: _id, path: _path, fingerprint: _fp, boardId: _board, ...safe } = patch
    store.updateTile(id, safe)
  })

  ipcMain.handle('board:update', (_e, id: string, patch: Partial<BoardSettings>) => store.updateBoard(id, patch))

  ipcMain.handle('settings:update', async (_e, patch: Partial<AppSettings>) => {
    const before = store.settings
    store.updateSettings(patch)
    const after = store.settings
    if (after.libraryPath !== before.libraryPath) await library.start(after.libraryPath)
    const r1 = before.remote
    const r2 = after.remote
    // A new password restarts the server, which drops clients using the old one.
    if (r1.enabled !== r2.enabled || r1.port !== r2.port || r1.password !== r2.password) {
      await applyRemoteSettings()
      store.updateSettings({}) // re-broadcast so the new remote URLs show up
    }
  })

  ipcMain.handle('library:choose', async () => {
    if (!win) return
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose the sound library folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return
    store.updateSettings({ libraryPath: result.filePaths[0] })
    await library.start(result.filePaths[0])
  })

  ipcMain.handle('library:reveal', (_e, tileId?: string) => {
    const tile = tileId ? store.getTile(tileId) : undefined
    const full = tile ? library.resolve(tile.path) : null
    if (full) shell.showItemInFolder(full)
    else if (library.path) void shell.openPath(library.path)
  })

  ipcMain.handle('tile:chooseImage', async (_e, tileId: string) => {
    if (!win || !store.getTile(tileId)) return
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a tile image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
    })
    const src = result.filePaths[0]
    if (result.canceled || !src) return
    mkdirSync(imagesDir, { recursive: true })
    const name = `${randomUUID()}${extname(src).toLowerCase()}`
    copyFileSync(src, join(imagesDir, name))
    store.updateTile(tileId, { image: name })
  })

  // ---- custom tiles and boards ----
  ipcMain.handle('tile:create', (_e, boardId: string) => store.createCustomTile(boardId))
  ipcMain.handle('tile:copy', async (_e, id: string, boardId: string): Promise<{ id?: string; error?: string }> => {
    const tile = store.getTile(id)
    if (!tile) return { error: 'That tile is gone' }
    try {
      const file = tile.boardId === undefined ? await library.copyTo(tile.path, boardId) : undefined
      return { id: store.addTileCopy(tile, boardId, file) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })
  ipcMain.handle('tile:delete', (_e, id: string) => store.deleteCustomTile(id))
  ipcMain.handle('board:create', (_e, name: string) => {
    const id = name.replace(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '').trim()
    if (!id) return null
    // A real folder, so sound files can be dropped onto the new board.
    if (library.path) mkdirSync(join(library.path, id), { recursive: true })
    store.updateBoard(id, { created: true })
    return id
  })
  ipcMain.handle('board:reorder', (_e, ids: string[]) => store.reorderBoards(ids))
  ipcMain.handle('board:delete', (_e, id: string) => store.deleteBoard(id))

  // ---- device actions ----
  ipcMain.handle('tile:runActions', (_e, tileId: string) => {
    const tile = store.getTile(tileId)
    if (tile) void integrations.run(tile.actions)
  })
  ipcMain.handle('action:test', async (_e, action: DeviceAction) => {
    try {
      await integrations.runOne(action)
      return null
    } catch (err) {
      return errorText(err)
    }
  })

  // Device actions from a timed cue in a playing track.
  ipcMain.handle('actions:run', (_e, actions: DeviceAction[]) => void integrations.run(actions))
  ipcMain.on('pixels:frame', (_e, frames: Record<string, Uint8Array>) => {
    integrations.pixels.frame(frames)
    pixelWin?.webContents.send('pixels:frames', frames)
    lightsWin?.webContents.send('pixels:frames', frames)
  })
  ipcMain.on('pixels:release', (_e, ids: string[]) => {
    integrations.pixels.release(ids)
    // An empty frame tells the popout that device stopped.
    const stopped = Object.fromEntries(ids.map((id) => [id, new Uint8Array(0)]))
    pixelWin?.webContents.send('pixels:frames', stopped)
    lightsWin?.webContents.send('pixels:frames', stopped)
  })
  // The popped-out Lights window drives the pixel engine, which lives in the desktop window.
  ipcMain.on('pixels:control', (_e, msg: unknown) => win?.webContents.send('pixels:control', msg))
  ipcMain.on('pixels:live', (_e, live: PixelLive) => {
    lightsWin?.webContents.send('pixels:live', live)
    const was = pixelLive
    pixelLive = live
    if (JSON.stringify(was.lyrics) !== JSON.stringify(live.lyrics)) remote.broadcast({ type: 'lyrics', live: live.lyrics })
    if (JSON.stringify(was.wall) !== JSON.stringify(live.wall)) remote.broadcast(wallMessage())
  })
  ipcMain.handle('lights:popout', () => openLightsWindow())
  ipcMain.handle('lights:dock', () => {
    lightsWin?.close()
    win?.webContents.send('lights:dock')
  })
  // Stop All / Fade All keys pressed in another window.
  ipcMain.on('command:send', (_e, cmd: RemoteCommand) => sendCommand(cmd))
  ipcMain.handle('pixels:status', () => integrations.pixels.snapshot())
  ipcMain.handle('freeshow:status', () => freeshow.getStatus())
  ipcMain.handle('pixels:popout', () => openPixelWindow())
  ipcMain.on('soundsync:frame', (_e, frame: SoundFrame) => integrations.sendSoundFrame(frame))

  // ---- scenes ----
  ipcMain.handle('scene:create', (_e, name: string) => store.createScene(name))
  ipcMain.handle('scene:update', (_e, id: string, patch: Partial<Omit<Scene, 'id'>>) => store.updateScene(id, patch))
  ipcMain.handle('scene:delete', (_e, id: string) => store.deleteScene(id))
  ipcMain.handle('scene:capture', () => integrations.capture())
  ipcMain.handle('song:create', (_e, title: string) => store.createSong(title))
  ipcMain.handle('song:update', (_e, id: string, patch: Partial<Omit<Song, 'id'>>) => store.updateSong(id, patch))
  ipcMain.handle('song:delete', (_e, id: string) => store.deleteSong(id))

  // ---- live DMX faders ----
  ipcMain.handle('dmx:values', () => ({ base: integrations.dmx.current(), out: integrations.dmx.output() }))
  ipcMain.on('dmx:live', (_e, channels: { channel: number; value: number }[]) => {
    if (Array.isArray(channels)) integrations.dmx.set(channels, 0)
  })

  // ---- cue lists ----
  ipcMain.handle('cuelist:create', (_e, name: string) => store.createCueList(name))
  ipcMain.handle('cuelist:update', (_e, id: string, patch: Partial<Omit<CueList, 'id'>>) => store.updateCueList(id, patch))
  ipcMain.handle('cuelist:delete', (_e, id: string) => store.deleteCueList(id))
  ipcMain.handle('cuelist:setActive', (_e, id: string | null) => store.setActiveCueList(id))
  ipcMain.handle('wled:effects', async (_e, deviceId: string) => {
    try {
      return { effects: await integrations.effects(deviceId) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })

  // ---- Spotify ----
  ipcMain.handle('spotify:connect', async () => {
    try {
      await integrations.spotify.connect(store.settings.integrations.spotify.clientId)
      return null
    } catch (err) {
      return errorText(err)
    }
  })
  ipcMain.handle('spotify:disconnect', () => integrations.spotify.disconnect())
  ipcMain.handle('spotify:devices', async () => {
    try {
      return { devices: await integrations.spotify.devices() }
    } catch (err) {
      return { error: errorText(err) }
    }
  })

  // ---- tile images: search (Brave or Wikimedia), drop, paste ----
  const braveKey = (): string => store.imageSearchKey
  const setImage = (tileId: string, saved: { name: string; credit: string }, auto = false): void =>
    store.updateTile(tileId, { image: saved.name, imageCredit: saved.credit, imageAuto: auto })
  const attempt = async (fn: () => Promise<void> | void): Promise<string | null> => {
    try {
      await fn()
      return null
    } catch (err) {
      return errorText(err)
    }
  }

  ipcMain.handle('images:search', async (_e, query: string) => {
    try {
      const results = await searchImages(query, braveKey())
      return { results, thumbs: await thumbnails(results) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })
  ipcMain.handle('images:use', (_e, tileId: string, result: ImageResult) =>
    attempt(async () => setImage(tileId, await saveImage(result, imagesDir)))
  )
  ipcMain.handle('images:fromUrl', (_e, tileId: string, url: string) =>
    attempt(async () => setImage(tileId, await saveFromUrl(url, imagesDir)))
  )
  ipcMain.handle('images:fromBytes', (_e, tileId: string, bytes: Uint8Array, type: string) =>
    attempt(() => setImage(tileId, saveFromBytes(bytes, type, imagesDir)))
  )
  ipcMain.handle('images:paste', (_e, tileId: string) =>
    attempt(async () => setImage(tileId, await saveFromClipboard(imagesDir)))
  )
  ipcMain.handle('images:setKey', async (_e, key: string) => {
    const trimmed = key.trim()
    if (trimmed) {
      try {
        await searchImages('meme', trimmed, 1) // check the key works before saving it
      } catch (err) {
        return errorText(err)
      }
    }
    store.setImageSearchKey(trimmed)
    return null
  })

  let autoFillRunning = false
  /**
   * Find a picture for every tile on a board that lacks one. With replaceFound,
   * pictures that an earlier automatic lookup chose are replaced too; images
   * the user added themselves are never touched.
   */
  ipcMain.handle('images:autoFill', async (_e, boardId: string, replaceFound: boolean) => {
    if (autoFillRunning) return { error: 'Already finding images' }
    autoFillRunning = true
    const state = store.snapshot([])
    const board = state.boards.find((b) => b.id === boardId)
    const wasAuto = (t: Tile): boolean => !!t.imageAuto || !!t.imageCredit?.includes('commons.wikimedia.org')
    const todo = (board?.tileIds ?? [])
      .map((id) => state.tiles[id])
      .filter((t) => t && (!t.image || (replaceFound && wasAuto(t))))
    const key = braveKey()
    const pauseMs = key ? 1100 : 1000 // Brave's free plan allows about one request a second
    let found = 0
    let none = 0
    try {
      for (const [i, tile] of todo.entries()) {
        win?.webContents.send('images:progress', { done: i, total: todo.length, title: tile.title })
        const results = await searchImages(key ? memeQuery(tile.title) : queryFromTitle(tile.title), key, 5)
        let saved: { name: string; credit: string } | null = null
        for (const r of results) {
          try {
            saved = await saveImage(r, imagesDir)
            break
          } catch {
            /* try the next result */
          }
        }
        if (saved) {
          setImage(tile.id, saved, true)
          found++
        } else none++
        await new Promise((r) => setTimeout(r, pauseMs))
      }
      return { found, none }
    } catch (err) {
      return { error: errorText(err), found, none }
    } finally {
      autoFillRunning = false
      win?.webContents.send('images:progress', null)
    }
  })

  // ---- profiles: export and import ----
  const sendProgress = (p: unknown): void => win?.webContents.send('profile:progress', p)
  const referencedImages = (): { name: string; full: string }[] =>
    [...new Set(Object.values(store.exportLayout().tiles).map((t) => t.image).filter((n): n is string => !!n))]
      .map((name) => ({ name, full: join(imagesDir, name) }))
      .filter((i) => existsSync(i.full))

  ipcMain.handle('profile:info', () => {
    const sounds = listSounds(library.path)
    return { soundCount: sounds.length, soundBytes: sounds.reduce((a, s) => a + s.size, 0), imageCount: referencedImages().length, libraryPath: library.path }
  })

  ipcMain.handle('profile:export', async (_e, parts: ProfileParts) => {
    if (!win) return { canceled: true }
    const date = new Date().toISOString().slice(0, 10)
    const pick = await dialog.showSaveDialog(win, {
      title: 'Export profile',
      defaultPath: join(app.getPath('documents'), `Control Center profile ${date}.ccprofile`),
      filters: [{ name: 'Control Center profile', extensions: ['ccprofile'] }]
    })
    if (pick.canceled || !pick.filePath) return { canceled: true }
    try {
      const layout = store.exportLayout()
      const images = parts.images ? referencedImages() : []
      const sounds = parts.sounds && library.path ? listSounds(library.path).map((s) => ({ ...s, full: join(library.path!, s.rel) })) : []
      const manifest: ProfileManifest = {
        format: PROFILE_FORMAT,
        version: 1,
        created: new Date().toISOString(),
        appVersion: app.getVersion(),
        includes: { ...parts, images: images.length > 0, sounds: sounds.length > 0 },
        counts: {
          tiles: Object.keys(layout.tiles).length,
          boards: Object.keys(layout.boards).length,
          scenes: layout.scenes.length,
          images: images.length,
          sounds: sounds.length,
          soundBytes: sounds.reduce((a, s) => a + s.size, 0)
        }
      }
      await writeProfile(
        {
          dest: pick.filePath,
          manifest,
          settingsJson: parts.settings ? store.exportSettings() : undefined,
          layoutJson: parts.layout ? layout : undefined,
          images,
          sounds
        },
        sendProgress
      )
      return { path: pick.filePath, manifest }
    } catch (err) {
      return { error: errorText(err) }
    } finally {
      sendProgress(null)
    }
  })

  ipcMain.handle('profile:open', async () => {
    if (!win) return { canceled: true }
    const pick = await dialog.showOpenDialog(win, {
      title: 'Import profile',
      properties: ['openFile'],
      filters: [{ name: 'Control Center profile', extensions: ['ccprofile', 'zip'] }]
    })
    const path = pick.filePaths[0]
    if (pick.canceled || !path) return { canceled: true }
    try {
      return { path, manifest: await readManifest(path) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })

  // ---- Freesound.org ----
  ipcMain.handle('freesound:setKey', async (_e, key: string) => {
    const trimmed = key.trim()
    try {
      if (trimmed) await searchFreesound({ query: 'bell', license: 'cc0', maxSec: 0, page: 1 }, trimmed) // check it before saving
    } catch (err) {
      return errorText(err)
    }
    store.setFreesoundKey(trimmed)
    return null
  })
  ipcMain.handle('freesound:search', async (_e, search: FreesoundSearch) => {
    try {
      return await searchFreesound(search, store.freesoundKey)
    } catch (err) {
      return { error: errorText(err) }
    }
  })
  ipcMain.handle('freesound:preview', async (_e, r: FreesoundResult) => {
    try {
      return { bytes: await downloadFreesound(r) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })
  ipcMain.handle('freesound:add', async (_e, r: FreesoundResult, boardId: string) => {
    try {
      const name = soundFileName(r.name)
      const file = await library.save(await downloadFreesound(r), name, boardId)
      return { id: store.addDownloadedSound(file, name.replace(/\.mp3$/, ''), soundCredit(r)) }
    } catch (err) {
      return { error: errorText(err) }
    }
  })
  ipcMain.handle('freesound:open', (_e, page: string) => {
    const url = new URL(page)
    if (url.protocol === 'https:' && /(^|\.)freesound\.org$/.test(url.hostname)) void shell.openExternal(url.href)
  })

  // First launch: the sounds that come with the app, in a folder of their own.
  ipcMain.handle('starter:install', async (): Promise<{ error?: string }> => {
    if (store.settings.libraryPath) return { error: 'A sound library is already chosen.' }
    try {
      const source = join(__dirname, '../starter.ccprofile')
      const manifest = await readManifest(source)
      // Never mix with a folder that's already there.
      const base = join(process.env.CC_USER_DATA ?? app.getPath('music'), 'Control Center Sounds')
      let dir = base
      for (let n = 2; existsSync(dir); n++) dir = `${base} ${n}`
      store.backupTo(join(app.getPath('userData'), 'backups', `before-starter-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))
      const want: ProfileParts = { settings: false, layout: true, images: false, sounds: true }
      const got = await extractProfile(source, { want, imagesDir, soundsDir: dir }, manifest.counts.soundBytes, () => {})
      store.importProfile({ layout: got.layoutJson as Partial<Layout>, libraryPath: dir })
      await library.start(dir)
      return {}
    } catch (err) {
      return { error: `Couldn't add the starter sounds. ${errorText(err)}` }
    }
  })

  ipcMain.handle('profile:import', async (_e, path: string, want: ProfileParts) => {
    if (!win) return { canceled: true }
    try {
      const manifest = await readManifest(path)
      let soundsDir: string | null = null
      if (want.sounds && manifest.includes.sounds) {
        const pick = await dialog.showOpenDialog(win, {
          title: 'Where should the sound files go?',
          message: 'Choose or create a folder for the imported sounds. It becomes the sound library.',
          buttonLabel: 'Put sounds here',
          properties: ['openDirectory', 'createDirectory']
        })
        if (pick.canceled || !pick.filePaths[0]) return { canceled: true }
        soundsDir = pick.filePaths[0]
      }
      // Keep what's there now, in case the import isn't what was wanted.
      const backup = join(app.getPath('userData'), 'backups', `before-import-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
      store.backupTo(backup)

      const got = await extractProfile(path, { want, imagesDir, soundsDir }, want.sounds ? manifest.counts.soundBytes : 0, sendProgress)
      store.importProfile({
        settings: got.settingsJson as Partial<AppSettings> | undefined,
        layout: got.layoutJson as Partial<Layout> | undefined,
        libraryPath: soundsDir ?? undefined
      })
      const dropped = store.forgetMissingImages((name) => existsSync(join(imagesDir, name)))
      // Rescan, so imported tiles find their sound files by path or by content.
      await library.start(store.settings.libraryPath)
      await applyRemoteSettings()
      return { images: got.images, sounds: got.sounds, droppedImages: dropped, backup, libraryPath: store.settings.libraryPath }
    } catch (err) {
      return { error: errorText(err) }
    } finally {
      sendProgress(null)
    }
  })

  // ---- per-app volume through FineTune (macOS) ----
  ipcMain.handle('finetune:status', () => fineTuneStatus())
  ipcMain.handle('finetune:apps', () => runningApps())
  ipcMain.handle('finetune:setVolume', (_e, bundleId: string, percent: number) =>
    setAppVolume(bundleId, percent).then(() => null, (err) => errorText(err))
  )
  ipcMain.handle('finetune:toggleMute', (_e, bundleId: string) =>
    toggleAppMute(bundleId).then(() => null, (err) => errorText(err))
  )

  // ---- app updates ----
  ipcMain.handle('update:get', () => updates.get())
  ipcMain.handle('update:check', () => updates.check(true))
  ipcMain.handle('update:download', () => updates.download())
  ipcMain.handle('update:install', () => updates.install())

  ipcMain.on('playback:report', (_e, state: PlaybackState) => {
    playback = state
    remote.broadcast({ type: 'playback', playback })
  })
}

// ---- lifecycle -------------------------------------------------------------

app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore()
  win?.focus()
})

app.whenReady().then(async () => {
  protocol.handle('cc-media', (req) => {
    const full = resolveMedia(new URL(req.url))
    if (!full || !existsSync(full)) return new Response('Not found', { status: 404 })
    return serveFile(full, req.headers.get('range'))
  })

  // No View menu: ⌘+/⌘− zoom the tiles, not the page. The Mac menu keeps
  // Edit so copy and paste work in text fields; Windows needs no menu bar.
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null
  )
  registerIpc()
  createWindow()
  integrations.applySettings(store.settings)
  freeshow.apply(store.settings.integrations.freeshow)
  await library.start(store.settings.libraryPath)
  await applyRemoteSettings()
  store.updateSettings({}) // publish remote URLs once the server is up
  updates.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => app.quit())

app.on('before-quit', () => {
  places.quitting = true
  places.flush()
  store.flush()
  integrations.close()
  void library.stop()
  void remote.stop()
})
