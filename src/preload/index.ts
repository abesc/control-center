import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from './api'

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: unknown, value: T): void => cb(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: DesktopApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (cb) => listen('state', cb),
  onRemoteCommand: (cb) => listen('remote:command', cb),
  onError: (cb) => listen('error', cb),
  updateTile: (id, patch) => ipcRenderer.invoke('tile:update', id, patch),
  createTile: (boardId) => ipcRenderer.invoke('tile:create', boardId),
  deleteTile: (id) => ipcRenderer.invoke('tile:delete', id),
  updateBoard: (id, patch) => ipcRenderer.invoke('board:update', id, patch),
  reorderBoards: (ids) => ipcRenderer.invoke('board:reorder', ids),
  copyTile: (id, boardId) => ipcRenderer.invoke('tile:copy', id, boardId),
  createBoard: (name) => ipcRenderer.invoke('board:create', name),
  deleteBoard: (id) => ipcRenderer.invoke('board:delete', id),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  chooseLibrary: () => ipcRenderer.invoke('library:choose'),
  reveal: (tileId) => ipcRenderer.invoke('library:reveal', tileId),
  chooseTileImage: (tileId) => ipcRenderer.invoke('tile:chooseImage', tileId),
  reportPlayback: (state) => ipcRenderer.send('playback:report', state),
  runActions: (tileId) => ipcRenderer.invoke('tile:runActions', tileId),
  testAction: (action) => ipcRenderer.invoke('action:test', action),
  runActionList: (actions) => ipcRenderer.invoke('actions:run', actions),
  sendSoundFrame: (frame) => ipcRenderer.send('soundsync:frame', frame),
  createScene: (name) => ipcRenderer.invoke('scene:create', name),
  updateScene: (id, patch) => ipcRenderer.invoke('scene:update', id, patch),
  deleteScene: (id) => ipcRenderer.invoke('scene:delete', id),
  dmxValues: () => ipcRenderer.invoke('dmx:values'),
  setDmxLive: (channels) => ipcRenderer.send('dmx:live', channels),
  createCueList: (name) => ipcRenderer.invoke('cuelist:create', name),
  updateCueList: (id, patch) => ipcRenderer.invoke('cuelist:update', id, patch),
  deleteCueList: (id) => ipcRenderer.invoke('cuelist:delete', id),
  setActiveCueList: (id) => ipcRenderer.invoke('cuelist:setActive', id),
  captureScene: () => ipcRenderer.invoke('scene:capture'),
  wledEffects: (deviceId) => ipcRenderer.invoke('wled:effects', deviceId),
  searchImages: (query) => ipcRenderer.invoke('images:search', query),
  useImage: (tileId, result) => ipcRenderer.invoke('images:use', tileId, result),
  autoFillImages: (boardId, replaceFound) => ipcRenderer.invoke('images:autoFill', boardId, replaceFound),
  imageFromUrl: (tileId, url) => ipcRenderer.invoke('images:fromUrl', tileId, url),
  imageFromBytes: (tileId, bytes, type) => ipcRenderer.invoke('images:fromBytes', tileId, bytes, type),
  pasteImage: (tileId) => ipcRenderer.invoke('images:paste', tileId),
  setImageSearchKey: (key) => ipcRenderer.invoke('images:setKey', key),
  onImagesProgress: (cb) => listen('images:progress', cb),
  profileInfo: () => ipcRenderer.invoke('profile:info'),
  exportProfile: (parts) => ipcRenderer.invoke('profile:export', parts),
  openProfile: () => ipcRenderer.invoke('profile:open'),
  importProfile: (path, parts) => ipcRenderer.invoke('profile:import', path, parts),
  onProfileProgress: (cb) => listen('profile:progress', cb),
  fineTuneStatus: () => ipcRenderer.invoke('finetune:status'),
  runningApps: () => ipcRenderer.invoke('finetune:apps'),
  setAppVolume: (bundleId, percent) => ipcRenderer.invoke('finetune:setVolume', bundleId, percent),
  toggleAppMute: (bundleId) => ipcRenderer.invoke('finetune:toggleMute', bundleId),
  updateStatus: () => ipcRenderer.invoke('update:get'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => listen('update', cb),
  spotifyConnect: () => ipcRenderer.invoke('spotify:connect'),
  spotifyDisconnect: () => ipcRenderer.invoke('spotify:disconnect'),
  spotifyDevices: () => ipcRenderer.invoke('spotify:devices')
}

contextBridge.exposeInMainWorld('cc', api)
