import type {
  FreeShowStatus,
  AppSettings,
  AppState,
  BoardSettings,
  CueList,
  DeviceAction,
  FreesoundResult,
  FreesoundSearch,
  ImageResult,
  PixelStatus,
  PixelCommand,
  PixelLive,
  PlaybackState,
  RemoteCommand,
  Scene,
  Song,
  SoundFrame,
  Tile
} from '../shared/types'

export interface ProfileParts {
  settings: boolean
  layout: boolean
  images: boolean
  sounds: boolean
}

export interface ProfileManifestInfo {
  created: string
  appVersion: string
  includes: ProfileParts
  counts: { tiles: number; boards: number; scenes: number; images: number; sounds: number; soundBytes: number }
}

export interface SpotifyDeviceInfo {
  id: string
  name: string
  type: string
  is_active: boolean
}

export interface UpdateStatus {
  /** The version that's running. */
  current: string
  /** 'current' means up to date; 'ready' means the installer is downloaded and checked. */
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready'
  latest?: string
  sizeBytes?: number
  doneBytes?: number
  error?: string
}

/** The bridge the desktop window gets as `window.cc`. */
export interface DesktopApi {
  getState(): Promise<AppState>
  onState(cb: (state: AppState) => void): () => void
  onRemoteCommand(cb: (cmd: RemoteCommand) => void): () => void
  /** Errors from device actions (lights, outlets, Spotify). */
  onError(cb: (msg: string) => void): () => void
  updateTile(id: string, patch: Partial<Tile>): Promise<void>
  createTile(boardId: string): Promise<string>
  deleteTile(id: string): Promise<void>
  updateBoard(id: string, patch: Partial<BoardSettings>): Promise<void>
  /** All board ids, in the order to list them. */
  reorderBoards(ids: string[]): Promise<void>
  /** Copy a tile to another board; a sound tile's file is copied into that board's folder. */
  copyTile(id: string, boardId: string): Promise<{ id?: string; error?: string }>
  createBoard(name: string): Promise<string | null>
  deleteBoard(id: string): Promise<void>
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  chooseLibrary(): Promise<void>
  reveal(tileId?: string): Promise<void>
  chooseTileImage(tileId: string): Promise<void>
  reportPlayback(state: PlaybackState): void
  runActions(tileId: string): Promise<void>
  /** Runs one action now. Resolves to an error message, or null on success. */
  testAction(action: DeviceAction): Promise<string | null>
  /** Run actions now (timed cues). Errors arrive through onError. */
  runActionList(actions: DeviceAction[]): Promise<void>
  sendSoundFrame(frame: SoundFrame): void
  createSong(title: string): Promise<string>
  updateSong(id: string, patch: Partial<Omit<Song, 'id'>>): Promise<void>
  deleteSong(id: string): Promise<void>
  /** Pixel frames by WLED device id (RGB, logical order), drawn in the desktop window. */
  sendPixelFrames(frames: Record<string, Uint8Array>): void
  /** Stop streaming to these devices and hand them back to WLED's own looks. */
  releasePixels(ids: string[]): void
  pixelStatus(): Promise<Record<string, PixelStatus>>
  onPixelStatus(cb: (status: Record<string, PixelStatus>) => void): () => void
  /** Following FreeShow (Lyrics panel). */
  freeshowStatus(): Promise<FreeShowStatus>
  onFreeShowStatus(cb: (status: FreeShowStatus) => void): () => void
  /** The popout window gets every frame sent; an empty frame means that device was handed back. */
  onPixelFrames(cb: (frames: Record<string, Uint8Array> | null) => void): () => void
  openPixelWindow(): Promise<void>
  /** Whether the pixel popout window is open. */
  onPixelWindow(cb: (open: boolean) => void): () => void
  /** From the popped-out Lights window to the pixel engine in the desktop window. */
  sendPixelControl(msg: PixelControlMessage): void
  onPixelControl(cb: (msg: PixelControlMessage) => void): () => void
  /** What the desktop window's pixel engine is drawing, for the popped-out Lights window. */
  reportPixelLive(live: PixelLive): void
  onPixelLive(cb: (live: PixelLive) => void): () => void
  /** The whole Lights panel in its own window, and back into the desktop window. */
  openLightsWindow(): Promise<void>
  dockLights(): Promise<void>
  onLightsWindow(cb: (open: boolean) => void): () => void
  onDockLights(cb: () => void): () => void
  /** Run a command in the desktop window, as the remote does (Stop All and Fade All keys from other windows). */
  sendCommand(cmd: RemoteCommand): void
  createScene(name: string): Promise<string>
  updateScene(id: string, patch: Partial<Omit<Scene, 'id'>>): Promise<void>
  deleteScene(id: string): Promise<void>
  /** All 512 DMX values as they are now. */
  /** base: what faders and scenes set; out: what is sent (music mode on top). */
  dmxValues(): Promise<{ base: number[]; out: number[] }>
  /** Set DMX channels at once, from the live faders. */
  setDmxLive(channels: { channel: number; value: number }[]): void
  createCueList(name: string): Promise<string>
  updateCueList(id: string, patch: Partial<Omit<CueList, 'id'>>): Promise<void>
  deleteCueList(id: string): Promise<void>
  setActiveCueList(id: string | null): Promise<void>
  captureScene(): Promise<{ actions: Scene['actions']; errors: string[] }>
  wledEffects(deviceId: string): Promise<{ effects?: string[]; error?: string }>
  searchImages(query: string): Promise<{ results?: ImageResult[]; thumbs?: Record<string, string>; error?: string }>
  useImage(tileId: string, result: ImageResult): Promise<string | null>
  autoFillImages(boardId: string, replaceFound: boolean): Promise<{ found?: number; none?: number; error?: string }>
  imageFromUrl(tileId: string, url: string): Promise<string | null>
  imageFromBytes(tileId: string, bytes: Uint8Array, type: string): Promise<string | null>
  pasteImage(tileId: string): Promise<string | null>
  /** Save (or clear, with '') the Brave Search key. Resolves to an error message, or null. */
  setImageSearchKey(key: string): Promise<string | null>
  onImagesProgress(cb: (p: { done: number; total: number; title: string } | null) => void): () => void
  profileInfo(): Promise<{ soundCount: number; soundBytes: number; imageCount: number; libraryPath: string | null }>
  exportProfile(parts: ProfileParts): Promise<{ canceled?: boolean; error?: string; path?: string; manifest?: ProfileManifestInfo }>
  openProfile(): Promise<{ canceled?: boolean; error?: string; path?: string; manifest?: ProfileManifestInfo }>
  /** Save (or clear, with '') the Freesound key. Resolves to an error message, or null. */
  setFreesoundKey(key: string): Promise<string | null>
  searchFreesound(search: FreesoundSearch): Promise<{ results?: FreesoundResult[]; more?: boolean; error?: string }>
  previewFreesound(result: FreesoundResult): Promise<{ bytes?: Uint8Array<ArrayBuffer>; error?: string }>
  /** Save the sound into the board's folder and add its tile. */
  addFreesound(result: FreesoundResult, boardId: string): Promise<{ id?: string; error?: string }>
  /** Open a freesound.org page in the browser. */
  openFreesound(page: string): Promise<void>
  /** First launch: copy the sounds that come with the app into Music and use them as the library. */
  installStarter(): Promise<{ error?: string }>
  importProfile(
    path: string,
    parts: ProfileParts
  ): Promise<{ canceled?: boolean; error?: string; images?: number; sounds?: number; droppedImages?: number; backup?: string; libraryPath?: string | null }>
  onProfileProgress(cb: (p: { phase: 'export' | 'import'; doneBytes: number; totalBytes: number; file: string } | null) => void): () => void
  fineTuneStatus(): Promise<{ available: boolean; reason?: string; version?: string }>
  runningApps(): Promise<{ name: string; bundleId: string }[]>
  /** Resolves to an error message, or null. */
  setAppVolume(bundleId: string, percent: number): Promise<string | null>
  toggleAppMute(bundleId: string): Promise<string | null>
  updateStatus(): Promise<UpdateStatus>
  checkForUpdate(): Promise<void>
  downloadUpdate(): Promise<void>
  /** Opens the downloaded installer and quits the app. */
  installUpdate(): Promise<void>
  onUpdate(cb: (s: UpdateStatus) => void): () => void
  spotifyConnect(): Promise<string | null>
  spotifyDisconnect(): Promise<void>
  spotifyDevices(): Promise<{ devices?: SpotifyDeviceInfo[]; error?: string }>
}

declare global {
  interface Window {
    cc?: DesktopApi
  }
}

export type PixelControlMessage = { type: 'hello' } | { type: 'command'; cmd: PixelCommand }
