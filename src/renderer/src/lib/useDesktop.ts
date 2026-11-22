import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { boardOf } from '@shared/paths'
import { type AppState, type ClickMode, type PlaybackState, type RemoteCommand, QUIET_CLICK_MODES } from '@shared/types'
import { AudioEngine } from '@/audio/engine'
import { measureTile, needsMeasuring } from '@/audio/leveler'
import { applyTheme } from './theme'

const POLL_MS = 100
const ERROR_TOAST_MS = 8000

/** State and audio for the desktop window. Audio only ever plays here. */
export function useDesktop() {
  const api = window.cc!
  const engine = useMemo(() => new AudioEngine(), [])
  const [state, setState] = useState<AppState | null>(null)
  const [playback, setPlayback] = useState<PlaybackState>({})
  const [cuePlayback, setCuePlayback] = useState<PlaybackState>({})
  const [errors, setErrors] = useState<{ id: number; msg: string }[]>([])
  const stateRef = useRef<AppState | null>(null)
  stateRef.current = state

  useEffect(() => {
    void api.getState().then(setState)
    return api.onState(setState)
  }, [api])

  useEffect(() => {
    let next = 0
    const add = (msg: string): void => {
      const id = next++
      setErrors((e) => [...e.filter((x) => x.msg !== msg).slice(-3), { id, msg }])
      setTimeout(() => setErrors((e) => e.filter((x) => x.id !== id)), ERROR_TOAST_MS)
    }
    const offEngine = engine.onError(add)
    const offMain = api.onError(add)
    return () => {
      offEngine()
      offMain()
    }
  }, [api, engine])

  // Keep the engine in sync with tiles and volumes.
  useEffect(() => {
    if (!state) return
    engine.setTiles(state.tiles)
    engine.setOutputVolume('main', state.settings.masterVolume)
    engine.setOutputVolume('cue', state.settings.cueVolume)
    for (const b of state.boards) engine.setBoardVolume(b.id, b.volume)
    void engine.preload(Object.values(state.tiles))
  }, [engine, state])

  const monoMain = !!state?.settings.mono.main
  const monoCue = !!state?.settings.mono.cue
  useEffect(() => engine.setMono('main', monoMain), [engine, monoMain])
  useEffect(() => engine.setMono('cue', monoCue), [engine, monoCue])

  const mainDevice = state?.settings.mainDeviceId
  const cueDevice = state?.settings.cueDeviceId
  useEffect(() => {
    if (mainDevice !== undefined) void engine.setDevice('main', mainDevice)
  }, [engine, mainDevice])
  useEffect(() => {
    if (cueDevice !== undefined) void engine.setDevice('cue', cueDevice)
  }, [engine, cueDevice])

  // Auto-level: measure each sound file's loudness once, in the background.
  const [leveling, setLeveling] = useState<{ done: number; total: number } | null>(null)
  const measuring = useRef(false)
  useEffect(() => {
    if (!state || measuring.current) return
    const queue = Object.values(state.tiles).filter(needsMeasuring)
    if (!queue.length) return
    measuring.current = true
    void (async () => {
      let done = 0
      setLeveling({ done, total: queue.length })
      for (const tile of queue) {
        const loudness = await measureTile(engine, tile)
        await api.updateTile(tile.id, { loudness })
        setLeveling({ done: ++done, total: queue.length })
        await new Promise((r) => setTimeout(r, 30)) // let playback breathe
      }
      measuring.current = false
      setLeveling(null)
    })()
  }, [api, engine, state])

  const level = state?.settings.normalize
  useEffect(() => {
    if (level) engine.setLevel(level)
  }, [engine, level?.enabled, level?.targetLufs])

  // Timed cues inside playing tracks fire device actions.
  useEffect(() => engine.onCue((_tileId, cue) => void api.runActionList(cue.actions)), [api, engine])

  // WLED sound sync: stream the analysis of what's playing to the strips.
  const sync = state?.settings.integrations.soundSync
  useEffect(() => {
    engine.setSoundFrameListener(sync?.enabled ? (frame) => api.sendSoundFrame(frame) : null, sync?.gain ?? 1)
  }, [api, engine, sync?.enabled, sync?.gain])

  // Poll playback for progress bars and report it to the remote.
  useEffect(() => {
    let lastMain = ''
    let lastCue = ''
    const tick = (): void => {
      const main = engine.playback('main')
      const mainJson = JSON.stringify(main)
      if (mainJson !== lastMain) {
        lastMain = mainJson
        setPlayback(main)
        api.reportPlayback(main)
      }
      const cue = engine.playback('cue')
      const cueJson = JSON.stringify(cue)
      if (cueJson !== lastCue) {
        lastCue = cueJson
        setCuePlayback(cue)
      }
    }
    const id = setInterval(tick, POLL_MS)
    const off = engine.onChange(tick)
    return () => {
      clearInterval(id)
      off()
    }
  }, [api, engine])

  /** Click or hotkey on a tile. 'preview' plays on the cue output (headphones). */
  const trigger = useCallback(
    (tileId: string, mode: ClickMode = 'default') => {
      const tile = stateRef.current?.tiles[tileId]
      if (!tile) return
      if (mode === 'preview') void engine.trigger(tileId, boardOf(tile), 'cue')
      else void engine.trigger(tileId, boardOf(tile), 'main', mode)
      // Stops and previews don't fire lights, outlets or Spotify.
      if (!QUIET_CLICK_MODES.has(mode) && tile.actions.some((a) => a.type !== 'audio')) void api.runActions(tileId)
    },
    [api, engine]
  )

  const theme = state?.settings.theme
  useEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme?.background, theme?.accent])

  const clicks = state?.settings.clicks
  useEffect(() => {
    if (clicks) engine.setClicks(clicks)
  }, [engine, clicks])

  /** Bumped on every Fade All / Stop All (key, click, MIDI or tablet) so the button can flash. */
  const [stopFlash, setStopFlash] = useState<{ hard: boolean; n: number }>({ hard: false, n: 0 })
  const stopAll = useCallback(
    (hard = false) => {
      engine.stopAll(hard ? 0 : (stateRef.current?.settings.fadeAllMs ?? 2000))
      setStopFlash((f) => ({ hard, n: f.n + 1 }))
    },
    [engine]
  )

  useEffect(
    () =>
      api.onRemoteCommand((cmd: RemoteCommand) => {
        if (cmd.type === 'trigger') trigger(cmd.tileId)
        else if (cmd.type === 'stopAll') stopAll(cmd.hard)
        else if (cmd.type === 'seek') engine.seek(cmd.tileId, cmd.sec)
        else if (cmd.type === 'pauseResume') engine.togglePause(cmd.tileId)
        else if (cmd.type === 'stopTile') engine.stopTile(cmd.tileId)
      }),
    [api, engine, trigger, stopAll]
  )

  const getWaveform = useCallback(
    (tileId: string) => {
      const tile = stateRef.current?.tiles[tileId]
      return tile ? engine.waveform(tile) : Promise.reject(new Error('unknown tile'))
    },
    [engine]
  )
  const seek = useCallback((tileId: string, sec: number) => engine.seek(tileId, sec), [engine])
  const togglePause = useCallback((tileId: string) => engine.togglePause(tileId), [engine])
  const stopTile = useCallback((tileId: string) => engine.stopTile(tileId), [engine])
  const previewFrom = useCallback((tileId: string, sec: number) => void engine.previewFrom(tileId, sec), [engine])
  const stopPreview = useCallback((tileId: string) => engine.stopPreview(tileId), [engine])

  const dismissError = useCallback((id: number) => setErrors((e) => e.filter((x) => x.id !== id)), [])

  return {
    api, state, playback, cuePlayback, trigger, stopAll, errors, dismissError, leveling,
    getWaveform, previewFrom, stopPreview, seek, togglePause, stopTile, stopFlash
  }
}
