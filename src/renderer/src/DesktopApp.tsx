import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Tile } from '@shared/types'
import type { UpdateStatus } from '../../preload/api'
import { BoardGrid } from '@/components/BoardGrid'
import { HelpDialog } from '@/components/HelpDialog'
import { Tour } from '@/components/Tour'
import { FreesoundDialog } from '@/components/FreesoundDialog'
import { CueListPanel } from '@/components/CueListPanel'
import { LightsDock } from '@/components/LightsDock'
import { ScenesDialog } from '@/components/ScenesDialog'
import { SettingsDialog, type SettingsTab } from '@/components/SettingsDialog'
import { Sidebar } from '@/components/Sidebar'
import { TileEditor } from '@/components/TileEditor'
import { TrimDock } from '@/components/TrimDock'
import { MoreMenu } from '@/components/MoreMenu'
import { VolumeSlider } from '@/components/VolumeSlider'
import { NowPlaying } from '@/components/NowPlaying'
import { clickModeFor } from '@/lib/clicks'
import { comboFromEvent, isTypingTarget } from '@/lib/hotkeys'
import { imageFrom, type IncomingImage } from '@/lib/imageDrop'
import { TOURS, type TourName } from '@/lib/tour'
import { useHeaderFit } from '@/lib/useHeaderFit'
import { useDesktop } from '@/lib/useDesktop'
import { usePixelEngine } from '@/lib/pixels/usePixels'
import { LiveEffectContext, SongsContext } from '@/components/ActionEditor'
import { TrackContext, type TrackControl } from '@/components/LyricsPanel'
import { useLyricFollow } from '@/lib/useLyricFollow'
import { shortMidi, useMidi } from '@/lib/useMidi'

const MIN_COLUMNS = 2
const MAX_COLUMNS = 16

export function DesktopApp() {
  const {
    api, state, playback, cuePlayback, trigger, stopAll, errors, dismissError, leveling,
    getWaveform, getWaveView, previewFrom, previewPosition, stopPreview, seek, togglePause, stopTile, stopFlash, cues, audio
  } = useDesktop()
  // Draws and streams pixels for WLED devices with a pixel layout; keeps running when the dock is closed.
  const pixelEngine = usePixelEngine(api, state, audio)
  // Tap-timed songs follow their tracks; the Lyrics panel times them on the cue output.
  useLyricFollow(audio, pixelEngine, state?.songs ?? [])
  const track = useMemo<TrackControl>(
    () => ({ play: (tileId) => previewFrom(tileId, 0), position: previewPosition, stop: stopPreview }),
    [previewFrom, previewPosition, stopPreview]
  )
  const liveEffect = useCallback(() => pixelEngine.getLive().effects, [pixelEngine])
  const fadeBtn = useRef<HTMLButtonElement>(null)
  const stopBtn = useRef<HTMLButtonElement>(null)
  // Flash the button that just ran, so it's clear the keypress (or pad, or tablet) worked.
  useEffect(() => {
    if (!stopFlash.n) return
    const btn = stopFlash.hard ? stopBtn.current : fadeBtn.current
    btn?.animate(
      [
        { filter: 'brightness(2.2)', boxShadow: '0 0 0 4px #ffffff, 0 0 24px 6px rgba(255,255,255,0.6)', transform: 'scale(1.08)' },
        { filter: 'brightness(1)', boxShadow: '0 0 0 0 transparent', transform: 'scale(1)' }
      ],
      { duration: 500, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
  }, [stopFlash])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Edit mode's trim timeline: clicking a tile loads it there instead of in the tile editor.
  const [trimOn, setTrimOn] = useState(false)
  const trimming = editing && trimOn
  useEffect(() => {
    if (!editing) setTrimOn(false)
  }, [editing])
  const [settingsOpen, setSettingsOpen] = useState<false | SettingsTab>(false)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void api.updateStatus().then(setUpdate)
    return api.onUpdate(setUpdate)
  }, [api])
  const updateShown = !!update && ['available', 'downloading', 'ready'].includes(update.phase)
  const headerRef = useHeaderFit(updateShown)
  const [scenesOpen, setScenesOpen] = useState(false)
  const [freesoundOpen, setFreesoundOpen] = useState(false)
  // Called just before Edit mode or the editor panel opens or closes, so tiles glide instead of jumping.
  const morphRef = useRef<(() => void) | null>(null)
  const morph = useCallback(() => morphRef.current?.(), [])
  const [showHiddenTiles, setShowHiddenTiles] = useState(true)
  // The board list on the left; remembered on this computer.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('cc-sidebar') !== 'closed'
    } catch {
      return true
    }
  })
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      try {
        localStorage.setItem('cc-sidebar', open ? 'closed' : 'open')
      } catch {
        /* storage unavailable: it just won't be remembered */
      }
      return !open
    })
  }, [])
  // The cue list panel on the right; remembered on this computer.
  const [cuesOpen, setCuesOpen] = useState(() => {
    try {
      return localStorage.getItem('cc-cues') === 'open'
    } catch {
      return false
    }
  })
  const toggleCues = useCallback(() => {
    setCuesOpen((open) => {
      try {
        localStorage.setItem('cc-cues', open ? 'closed' : 'open')
      } catch {
        /* storage unavailable */
      }
      return !open
    })
  }, [])
  // Live DMX faders under the board; remembered on this computer.
  const [lightsOpen, setLightsOpen] = useState(() => {
    try {
      return localStorage.getItem('cc-lights') === 'open'
    } catch {
      return false
    }
  })
  // Lights popped out into its own window: the header button brings that window forward instead.
  const [lightsWindow, setLightsWindow] = useState(false)
  useEffect(
    () =>
      api.onLightsWindow((open) => {
        setLightsWindow(open)
        if (open) setLightsOpen(false)
      }),
    [api]
  )
  useEffect(() => api.onDockLights(() => setLightsOpen(true)), [api])
  const toggleLights = useCallback(() => {
    if (lightsWindow) return void api.openLightsWindow()
    setLightsOpen((open) => {
      try {
        localStorage.setItem('cc-lights', open ? 'closed' : 'open')
      } catch {
        /* storage unavailable */
      }
      return !open
    })
  }, [api, lightsWindow])
  // Cue list drag mode: tiles drag into the list instead of playing.
  const [cueDrag, setCueDrag] = useState(false)
  const recording = useRef(false)
  // MIDI mapping mode: click a tile, press a pad, repeat.
  const [mapping, setMapping] = useState(false)
  const [autoAdvance, setAutoAdvance] = useState(false)
  const autoAdvanceRef = useRef(autoAdvance)
  autoAdvanceRef.current = autoAdvance
  const boardRef = useRef<Board | undefined>(undefined)
  const learnRef = useRef<(t: { kind: 'tile'; tileId: string } | null) => void>(() => {})
  const onTileLearned = useCallback((tileId: string) => {
    if (!autoAdvanceRef.current) return
    const ids = boardRef.current?.tileIds ?? []
    const next = ids[ids.indexOf(tileId) + 1]
    if (next) learnRef.current({ kind: 'tile', tileId: next })
  }, [])
  const cueCommand = useCallback((cmd: 'go' | 'previous') => (cmd === 'go' ? cues.go() : cues.step(-1)), [cues.go, cues.step])
  const midi = useMidi({ api, state, playback, trigger, stopAll, cueCommand, onTileLearned })
  learnRef.current = midi.learn
  const [imageBusy, setImageBusy] = useState<string | null>(null)

  /** Put a dropped or pasted picture on a tile. */
  const applyImage = useCallback(
    async (tileId: string, incoming: IncomingImage | null) => {
      if (!incoming) return setImagesResult('That wasn’t an image. Drag the picture itself, or copy it (Copy Image).')
      setImageBusy(tileId)
      const err = incoming.kind === 'bytes'
        ? await api.imageFromBytes(tileId, incoming.bytes, incoming.type)
        : await api.imageFromUrl(tileId, incoming.url)
      setImageBusy(null)
      setImagesResult(err)
    },
    [api]
  )

  // ⌘V / Ctrl+V in edit mode puts the clipboard's picture on the selected tile.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      if (!editing || !selectedId || isTypingTarget(e.target) || !e.clipboardData) return
      e.preventDefault()
      void imageFrom(e.clipboardData).then((img) => (img ? applyImage(selectedId, img) : void api.pasteImage(selectedId).then(setImagesResult)))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [editing, selectedId, applyImage, api])
  const [imagesProgress, setImagesProgress] = useState<{ done: number; total: number; title: string } | null>(null)
  const [imagesResult, setImagesResult] = useState<string | null>(null)
  useEffect(() => api.onImagesProgress(setImagesProgress), [api])

  const boards = state?.boards ?? []
  const board: Board | undefined = boards.find((b) => b.id === activeId) ?? boards.find((b) => !b.hidden) ?? boards[0]
  boardRef.current = board
  const selected: Tile | undefined = selectedId ? state?.tiles[selectedId] : undefined

  /** The trim timeline, on the selected tile if there is one. */
  const openTrim = (): void => {
    setImagesResult(null)
    morph()
    setTrimOn(true)
  }

  const copyTile = async (tileId: string, boardId: string): Promise<void> => {
    const title = state?.tiles[tileId]?.title
    const to = boards.find((b) => b.id === boardId)?.label
    const r = await api.copyTile(tileId, boardId)
    if (r.error) return setImagesResult(`Couldn’t copy “${title}”: ${r.error}`)
    const done = `Copied “${title}” to ${to}.`
    setImagesResult(done)
    setTimeout(() => setImagesResult((cur) => (cur === done ? null : cur)), 5000)
  }

  // Zoom: fewer columns = bigger tiles. Stored per board.
  const zoom = useCallback(
    (delta: number) => {
      if (!board) return
      const columns = Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, board.columns - delta))
      if (columns !== board.columns) void api.updateBoard(board.id, { columns })
    },
    [api, board]
  )

  // Pinch on a trackpad (or Ctrl+scroll) zooms the board.
  const pinch = useRef(0)
  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!e.ctrlKey) return
      pinch.current += e.deltaY
      if (Math.abs(pinch.current) > 40) {
        zoom(pinch.current < 0 ? 1 : -1)
        pinch.current = 0
      }
    },
    [zoom]
  )

  // Hotkeys work on every board, not only the one on screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (recording.current || isTypingTarget(e.target) || e.repeat) return
      if (e.metaKey || e.ctrlKey) {
        if (e.code === 'Equal' || e.code === 'NumpadAdd') return (e.preventDefault(), zoom(1))
        if (e.code === 'Minus' || e.code === 'NumpadSubtract') return (e.preventDefault(), zoom(-1))
        if (e.code === 'Digit0') return (e.preventDefault(), board && void api.updateBoard(board.id, { columns: 6 }))
        if (e.code === 'Backslash') return (e.preventDefault(), toggleSidebar())
      }
      // Esc: Stop All (instant cut). ` (the key left of 1): Fade All.
      if (e.code === 'Escape') {
        e.preventDefault()
        return stopAll(true)
      }
      if (e.code === 'Backquote' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        return stopAll(false)
      }
      // Space is GO while the cue list is open (tiles keep Space while it's closed).
      if (cuesOpen && e.code === 'Space' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        return cues.go()
      }
      const combo = comboFromEvent(e)
      if (!combo || !state) return
      const matches = Object.values(state.tiles).filter((t) => t.hotkey === combo)
      if (!matches.length) return
      e.preventDefault()
      matches.forEach((t) => trigger(t.id))
    }
    // Keep Space from also clicking whichever button has focus.
    const onKeyUp = (e: KeyboardEvent): void => {
      if (cuesOpen && e.code === 'Space' && !isTypingTarget(e.target)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [state, trigger, stopAll, zoom, board, api, toggleSidebar, cuesOpen, cues.go])

  const onPress = useCallback(
    (tileId: string, e: React.PointerEvent) => {
      if (editing) {
        if (trimming) setImagesResult(null)
        return setSelectedId(tileId)
      }
      // Drag mode: the press may be the start of a drag into the cue list, so don't play.
      if (cueDrag) return
      if (mapping) {
        const armed = midi.learning?.kind === 'tile' && midi.learning.tileId === tileId
        return midi.learn(armed ? null : { kind: 'tile', tileId })
      }
      if (!state) return
      const mode = clickModeFor(e, state.settings.clicks)
      if (mode === 'edit') {
        morph()
        setEditing(true)
        return setSelectedId(tileId)
      }
      trigger(tileId, mode)
    },
    [editing, trigger, state, mapping, midi, selectedId, morph, cueDrag, trimming]
  )

  // ---- walkthrough ----
  const [helpOpen, setHelpOpen] = useState(false)
  const [tour, setTour] = useState<{ name: TourName; index: number } | null>(null)
  // What was open before the tour, to put back afterwards.
  const beforeTour = useRef({ cues: false, lights: false, sidebar: true })
  const tourStep = tour ? TOURS[tour.name][tour.index] : null
  const startTour = (name: TourName): void => {
    if (!tour) beforeTour.current = { cues: cuesOpen, lights: lightsOpen, sidebar: sidebarOpen }
    setHelpOpen(false)
    setScenesOpen(false)
    setFreesoundOpen(false)
    setMapping(false)
    setCueDrag(false)
    setTrimOn(false)
    midi.learn(null)
    setTour({ name, index: 0 })
  }
  const endTour = (): void => {
    setTour(null)
    setSettingsOpen(false)
    setEditing(false)
    setSelectedId(null)
    setCuesOpen(beforeTour.current.cues)
    setLightsOpen(beforeTour.current.lights)
    setSidebarOpen(beforeTour.current.sidebar)
  }
  // Arrange the app for each step. These don't touch the remembered open/closed panels.
  useEffect(() => {
    if (!tourStep) return
    const show = tourStep.show ?? {}
    setSettingsOpen(show.settings ?? false)
    setEditing(!!show.editing)
    setSelectedId(show.editTile ? (boardRef.current?.tileIds[0] ?? null) : null)
    setCuesOpen(!!show.cues)
    setLightsOpen(!!show.lights)
    if (show.sidebar) setSidebarOpen(true)
  }, [tourStep])
  // First launch: once there's a sound library, and its tiles are in, show people around.
  const firstRun = useRef(false)
  const libraryPath = state?.settings.libraryPath
  const hasTiles = boards.some((b) => b.tileIds.length > 0)
  useEffect(() => {
    if (!state) return
    if (!libraryPath) firstRun.current = true
    else if (firstRun.current) {
      // A moment for the folder scan; an empty folder still gets the tour.
      const id = setTimeout(() => {
        firstRun.current = false
        startTour('app')
      }, hasTiles ? 600 : 3000)
      return () => clearTimeout(id)
    }
    return
  }, [!state, libraryPath, hasTiles])

  const loadEffects = useCallback(async (deviceId: string) => (await api.wledEffects(deviceId)).effects ?? null, [api])

  const onRecordingChange = useCallback((r: boolean) => (recording.current = r), [])
  const updateSelected = useCallback(
    (patch: Partial<Tile>) => selectedId && void api.updateTile(selectedId, patch),
    [api, selectedId]
  )

  if (!state) return <div className="flex h-full items-center justify-center text-slate-500">Loading…</div>

  const playingCount = Object.keys(playback).length

  const toggleMapping = (): void => {
    setMapping((m) => !m)
    setEditing(false)
    midi.learn(null)
  }

  // Header controls that move to the ⋯ menu when the window is narrow, so each is drawn in both places.
  const boardVolume = (className: string, trackClass?: string) =>
    board && (
      <VolumeSlider
        label={board.label}
        value={board.volume}
        onChange={(v) => void api.updateBoard(board.id, { volume: v })}
        className={className}
        labelClass="w-20"
        trackClass={trackClass}
      />
    )
  const cueVolume = (className: string, labelClass?: string) => (
    <VolumeSlider
      label="🎧 Cue"
      value={state.settings.cueVolume}
      onChange={(v) => void api.updateSettings({ cueVolume: v })}
      className={className}
      labelClass={labelClass}
    />
  )
  const tileSize = (className: string) => (
    <div className={`flex items-center gap-1 ${className}`} role="group" aria-label="Tile size">
      <span className="mr-1 whitespace-nowrap text-xs text-slate-300">Tiles</span>
      <button onClick={() => zoom(-1)} className="h-7 w-7 rounded-md bg-slate-800 text-sm hover:bg-slate-700" title="Smaller tiles (⌘−)" aria-label="Smaller tiles">−</button>
      <button onClick={() => zoom(1)} className="h-7 w-7 rounded-md bg-slate-800 text-sm hover:bg-slate-700" title="Bigger tiles (⌘+)" aria-label="Bigger tiles">+</button>
    </div>
  )

  return (
    <SongsContext.Provider value={state.songs}>
    <LiveEffectContext.Provider value={liveEffect}>
    <TrackContext.Provider value={track}>
    <div className="flex h-full flex-col">
      {/* One row that never wraps. As the window narrows, useHeaderFit gives things up in order; Master, Fade All and Stop All stay. */}
      <header ref={headerRef} className="group/bar flex h-12 shrink-0 flex-nowrap items-center gap-4 border-b border-slate-800 bg-slate-950 px-4 data-[fit~=compact]:gap-2">
        <button
          onClick={toggleSidebar}
          className={`-ml-1 h-7 w-7 shrink-0 rounded-md text-base hover:bg-slate-800 ${sidebarOpen ? 'text-slate-300' : 'bg-slate-800 text-slate-100'}`}
          title={sidebarOpen ? 'Hide the board list (⌘\\)' : 'Show the board list (⌘\\)'}
          aria-label={sidebarOpen ? 'Hide the board list' : 'Show the board list'}
          aria-expanded={sidebarOpen}
        >
          ☰
        </button>
        <h1 className="shrink-0 group-data-[fit~=title]/bar:hidden whitespace-nowrap text-sm font-bold tracking-wide text-slate-100">CONTROL CENTER</h1>
        <div className="flex shrink-0 items-center gap-2">
          <button data-tour="settings" onClick={() => setSettingsOpen('General')} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 group-data-[fit~=compact]/bar:px-2" title="Settings" aria-label="Settings">
            <span className="group-data-[fit~=compact]/bar:hidden">Settings</span>
            <span className="hidden group-data-[fit~=compact]/bar:inline">⚙️</span>
          </button>
          <button
            data-tour="help"
            onClick={() => setHelpOpen(true)}
            className="h-8 w-8 rounded-md bg-slate-800 text-sm hover:bg-slate-700 group-data-[fit~=compact]/bar:hidden"
            title="Help: tours and keyboard shortcuts"
            aria-label="Help"
          >
            ?
          </button>
          {update && updateShown && (
            <button
              onClick={() => setSettingsOpen('Updates')}
              className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm text-sky-300 ring-1 ring-inset ring-sky-700 hover:bg-slate-800"
              title={`Control Center ${update.latest} is out. Click to see it; nothing installs by itself.`}
            >
              ⬆<span className="group-data-[fit~=compact]/bar:hidden"> Update</span>
            </button>
          )}
          <button
            onClick={() => {
              morph()
              setEditing((x) => !x)
              setSelectedId(null)
              setMapping(false)
              setCueDrag(false)
              midi.learn(null)
            }}
            className={`w-24 rounded-md py-1.5 text-center text-sm group-data-[fit~=compact]/bar:w-16 ${editing ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
          >
            {editing ? <>Done<span className="group-data-[fit~=compact]/bar:hidden"> editing</span></> : 'Edit'}
          </button>
        </div>

        <div className="flex flex-1 items-center gap-4 group-data-[fit~=compact]/bar:gap-2">
          <div data-tour="volumes" className="flex shrink-0 items-center gap-4">
            {board && boardVolume('group-data-[fit~=board]/bar:hidden', 'w-28 group-data-[fit~=short]/bar:w-16')}
            <VolumeSlider
              label="Master"
              value={state.settings.masterVolume}
              onChange={(v) => void api.updateSettings({ masterVolume: v })}
              trackClass="w-28 group-data-[fit~=short]/bar:w-16"
            />
          </div>
          {cueVolume('shrink-0 group-data-[fit~=cue]/bar:hidden')}
          {board && tileSize('shrink-0 group-data-[fit~=size]/bar:hidden')}
          <MoreMenu>
            {(close) => (
              <>
                {board && boardVolume('hidden group-data-[fit~=board]/bar:flex')}
                {cueVolume('', 'w-20')}
                {board && tileSize('hidden group-data-[fit~=size]/bar:flex')}
                <div className="hidden flex-col gap-1 border-t border-slate-700 pt-2 group-data-[fit~=compact]/bar:flex">
                  {[
                    { text: '🎹 Map MIDI pads', run: toggleMapping },
                    { text: '🎬 Scenes', run: () => setScenesOpen(true) },
                    { text: '❔ Help', run: () => setHelpOpen(true) }
                  ].map((item) => (
                    <button
                      key={item.text}
                      onClick={() => {
                        close()
                        item.run()
                      }}
                      className="rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-800"
                    >
                      {item.text}
                    </button>
                  ))}
                </div>
              </>
            )}
          </MoreMenu>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={toggleMapping}
            className={`h-8 w-9 group-data-[fit~=compact]/bar:hidden rounded-md text-base ${mapping ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
            title="Map MIDI pads to tiles"
            aria-label="Map MIDI pads to tiles"
            aria-pressed={mapping}
          >
            🎹
          </button>
          <button
            onClick={toggleCues}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${cuesOpen ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
            title="Cue list: line up sounds and lights, then GO (Space)"
            aria-label="Cues"
            aria-pressed={cuesOpen}
          >
            ▶<span className="group-data-[fit~=labels]/bar:hidden"> Cues</span>
          </button>
          <div data-tour="lights" className="flex items-center gap-2">
            <button
              onClick={toggleLights}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${lightsOpen || lightsWindow ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
              title="Live faders for your DMX lights"
              aria-label="Lights"
              aria-pressed={lightsOpen || lightsWindow}
            >
              💡<span className="group-data-[fit~=labels]/bar:hidden"> Lights</span>
            </button>
            <button
              onClick={() => setScenesOpen(true)}
              title="Scenes: save and recall lighting looks"
              aria-label="Scenes"
              className="group-data-[fit~=compact]/bar:hidden whitespace-nowrap rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700"
            >
              🎬<span className="group-data-[fit~=labels]/bar:hidden"> Scenes</span>
            </button>
          </div>
          <div data-tour="stops" className="flex items-center gap-2">
            <button
              ref={fadeBtn}
              onClick={() => stopAll(false)}
              title={`Fade everything out over ${(state.settings.fadeAllMs / 1000).toFixed(1)} s (\` key). Change the time in Settings → General.`}
              className={`w-28 group-data-[fit~=compact]/bar:w-20 whitespace-nowrap rounded-md py-1.5 text-center text-sm font-bold text-white ${playingCount ? 'bg-amber-600 hover:bg-amber-500' : 'bg-amber-900/60 hover:bg-amber-800'}`}
            >
              FADE ALL
            </button>
            <button
              ref={stopBtn}
              onClick={() => stopAll(true)}
              title="Cut everything at once (Esc)"
              className={`w-32 group-data-[fit~=compact]/bar:w-28 whitespace-nowrap rounded-md py-1.5 text-center text-sm font-bold text-white ${playingCount ? 'bg-red-600 hover:bg-red-500' : 'bg-red-900/70 hover:bg-red-800'}`}
            >
              STOP ALL{playingCount > 0 && ` (${playingCount})`}
            </button>
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (boards.length > 0 || state.settings.libraryPath) && (
          <Sidebar
            boards={boards}
            activeId={board?.id ?? null}
            onSelect={setActiveId}
            onCreate={async (name) => {
              const id = await api.createBoard(name)
              if (id !== null) setActiveId(id)
            }}
            editing={editing && !trimming}
            onReorder={(ids) => void api.reorderBoards(ids)}
            onCopyTile={(tileId, boardId) => void copyTile(tileId, boardId)}
          />
        )}

        <main
          data-tour="board"
          className="min-w-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]"
          onWheel={onWheel}
          // In Edit mode, a click on empty space (not a tile or a control) leaves Edit mode.
          onPointerDown={(e) => {
            if (!editing || trimming || e.button !== 0) return
            const t = e.target as HTMLElement
            if (t.closest('button, input, select, textarea, label, a')) return
            morph()
            setEditing(false)
            setSelectedId(null)
          }}
        >
          {!state.settings.libraryPath ? (
            <Welcome onChoose={() => void api.chooseLibrary()} onStarter={() => api.installStarter()} />
          ) : !board ? (
            <EmptyLibrary path={state.settings.libraryPath} onOpen={() => void api.reveal()} />
          ) : (
            <>
              {mapping && (
                <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-sky-700 bg-slate-900 px-4 py-3 text-sm">
                  <span className="font-semibold text-slate-100">🎹 MIDI mapping</span>
                  {midi.devices.length ? (
                    <span className="text-slate-300">
                      {midi.learning?.kind === 'tile'
                        ? `Press a pad or key for “${state.tiles[midi.learning.tileId]?.title ?? ''}”.`
                        : 'Click a tile, then press a pad or key on your controller.'}
                    </span>
                  ) : (
                    <span className="text-amber-400">No MIDI controller connected. Plug one in, or turn on MIDI in Settings → MIDI.</span>
                  )}
                  <label className="flex items-center gap-2 text-slate-300" title="After each pad, move to the next tile on this board automatically">
                    <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} className="accent-sky-400" />
                    Auto-advance to the next tile
                  </label>
                  {midi.learning?.kind === 'tile' && state.tiles[midi.learning.tileId]?.midi && (
                    <button
                      onClick={() => {
                        const id = midi.learning?.kind === 'tile' ? midi.learning.tileId : null
                        if (id) void api.updateTile(id, { midi: undefined })
                        midi.learn(null)
                      }}
                      className="rounded-md px-3 py-1 text-slate-300 hover:bg-slate-800"
                    >
                      Clear this tile’s pad
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMapping(false)
                      midi.learn(null)
                    }}
                    className="ml-auto rounded-md bg-sky-600 px-4 py-1 font-medium text-white hover:bg-sky-500"
                  >
                    Done
                  </button>
                </div>
              )}
              {cueDrag && !editing && (
                <div className="mb-4 flex items-center gap-4 rounded-lg border border-sky-700 bg-slate-900 px-4 py-3 text-sm">
                  <span className="font-semibold text-slate-100">✋ Drag cues</span>
                  <span className="text-slate-300">Drag tiles into the cue list on the right. Tiles don’t play while this is on.</span>
                  <button onClick={() => setCueDrag(false)} className="ml-auto rounded-md bg-sky-600 px-4 py-1 font-medium text-white hover:bg-sky-500">
                    Done
                  </button>
                </div>
              )}
              <BoardGrid
                board={board}
                tiles={state.tiles}
                playback={playback}
                cuePlayback={cuePlayback}
                columns={board.columns}
                displayDefaults={state.settings.tileDisplay}
                highlight={state.settings.playingHighlight}
                tileStyle={state.settings.tileStyle}
                photoTile={state.settings.photoTile}
                spacing={state.settings.tileSpacing}
                editing={editing}
                cueDrag={cueDrag && cuesOpen}
                selectedId={selectedId}
                followSelected={editing} // the dock below may cover the tile just clicked
                onPress={onPress}
                // No reordering while trimming, so a click that slips can't move a tile.
                onReorder={trimming ? undefined : (order) => void api.updateBoard(board.id, { order })}
                morphRef={morphRef}
                showHidden={editing && showHiddenTiles}
                midiMapping={
                  mapping
                    ? {
                        labelFor: (t) => (t.midi ? shortMidi(t.midi) : ''),
                        armedId: midi.learning?.kind === 'tile' ? midi.learning.tileId : null
                      }
                    : undefined
                }
                onDropImage={(tileId, dt) => {
                  setSelectedId(tileId)
                  void imageFrom(dt).then((img) => applyImage(tileId, img))
                }}
              />
            </>
          )}
        </main>

        {cuesOpen && (
          <CueListPanel state={state} api={api} playback={playback} cues={cues} loadEffects={loadEffects} cueDrag={cueDrag} onCueDrag={setCueDrag} onClose={toggleCues} />
        )}
      </div>

      {editing && !trimming && selected && (
        <TileEditor
          tile={selected}
          tiles={state.tiles}
          integrations={state.settings.integrations}
          scenes={state.scenes}
          level={state.settings.normalize}
          clicks={state.settings.clicks}
          displayDefaults={state.settings.tileDisplay}
          onSearchImages={(q) => api.searchImages(q)}
          imageSearch={state.imageSearch}
          imageBusy={imageBusy === selected.id}
          onImageUrl={(url) => applyImage(selected.id, { kind: 'url', url })}
          onPasteImage={async () => setImagesResult(await api.pasteImage(selected.id))}
          onDropImage={(dt) => void imageFrom(dt).then((img) => applyImage(selected.id, img))}
          onUseImage={(r) => api.useImage(selected.id, r)}
          midi={midi}
          playback={playback[selected.id]}
          cuePlayback={cuePlayback[selected.id]}
          getWaveform={getWaveform}
          onPreviewFrom={(sec) => previewFrom(selected.id, sec)}
          onStopPreview={() => stopPreview(selected.id)}
          loadEffects={loadEffects}
          onChange={updateSelected}
          onChooseImage={() => void api.chooseTileImage(selected.id)}
          onReveal={() => void api.reveal(selected.id)}
          onPreview={() => trigger(selected.id, 'preview')}
          onTestAction={(action) => api.testAction(action)}
          otherBoards={boards.filter((b) => b.id !== board?.id).map((b) => ({ id: b.id, label: b.group ? `${b.group} / ${b.label}` : b.label }))}
          onCopyTo={(boardId) => void copyTile(selected.id, boardId)}
          onTrim={openTrim}
          onDelete={() => {
            void api.deleteTile(selected.id)
            setSelectedId(null)
          }}
          onClose={() => {
            morph()
            setEditing(false)
            setSelectedId(null)
          }}
          onRecordingChange={onRecordingChange}
        />
      )}

      {editing && !trimming && board && state.settings.libraryPath && (
        <BoardSettingsBar
          board={board}
          hiddenTileIds={new Set(board.tileIds.filter((id) => state.tiles[id]?.hidden))}
          showHidden={showHiddenTiles}
          onShowHidden={setShowHiddenTiles}
          canDelete={board.tileIds.every((id) => state.tiles[id]?.boardId !== undefined)}
          onChange={(p) => void api.updateBoard(board.id, p)}
          onTrim={openTrim}
          onFreesound={() => setFreesoundOpen(true)}
          onAddTile={async () => setSelectedId(await api.createTile(board.id))}
          imagesProgress={imagesProgress}
          onFindImages={async (replaceFound) => {
            const r = await api.autoFillImages(board.id, replaceFound)
            setImagesResult(r.error ? r.error : `Added ${r.found} image${r.found === 1 ? '' : 's'}${r.none ? `; no match for ${r.none}` : ''}.`)
          }}
          imageSearch={state.imageSearch}
          imagesResult={imagesResult}
          onDelete={() => {
            void api.deleteBoard(board.id)
            setSelectedId(null)
            setActiveId(null)
          }}
        />
      )}

      {trimming && board && (
        <TrimDock
          tileIds={board.tileIds.filter((id) => state.tiles[id] && (showHiddenTiles || !state.tiles[id].hidden))}
          tiles={state.tiles}
          selectedId={selectedId}
          cuePlayback={cuePlayback}
          api={api}
          getWaveView={getWaveView}
          onPreviewFrom={previewFrom}
          onStopPreview={stopPreview}
          previewPosition={previewPosition}
          onSelect={(id) => {
            setImagesResult(null)
            setSelectedId(id)
          }}
          onPasteImage={async (id) => setImagesResult(await api.pasteImage(id))}
          imageMessage={imagesResult}
          onClose={() => {
            morph()
            setTrimOn(false)
          }}
        />
      )}

      {lightsOpen && !trimming && !(editing && selected) && <LightsDock state={state} api={api} onClose={toggleLights} pixels={pixelEngine} />}

      {board && <NowPlaying tiles={state.tiles} playback={playback} onSeek={seek} onPauseResume={togglePause} onStop={stopTile} />}

      {/* Floats over the board so it never shifts the layout. A single re-measure (after a trim) isn't worth showing. */}
      {leveling && leveling.total > 1 && (
        <div
          className="pointer-events-none fixed bottom-[4.5rem] right-4 z-30 rounded-full bg-slate-900/90 px-3 py-1 text-xs text-slate-300 shadow ring-1 ring-slate-700"
          title="Measuring each sound's loudness once, so they all play at the same level"
        >
          Measuring loudness {leveling.done}/{leveling.total}…
        </div>
      )}

      {errors.length > 0 && (
        <div className="fixed bottom-[4.5rem] left-1/2 z-40 flex -translate-x-1/2 flex-col gap-2">
          {errors.map(({ id, msg }) => (
            <div key={id} className="flex items-center gap-3 rounded-lg bg-red-950 px-4 py-2 text-sm text-red-100 shadow-lg ring-1 ring-red-800">
              <span>{msg}</span>
              <button onClick={() => dismissError(id)} className="text-red-300 hover:text-white" aria-label="Dismiss">✕</button>
            </div>
          ))}
        </div>
      )}

      {freesoundOpen && board && (
        <FreesoundDialog state={state} api={api} board={board} onAdded={setSelectedId} onClose={() => setFreesoundOpen(false)} />
      )}
      {scenesOpen && <ScenesDialog state={state} api={api} loadEffects={loadEffects} onClose={() => setScenesOpen(false)} />}
      {settingsOpen && <SettingsDialog state={state} api={api} midi={midi} audio={audio} initialTab={settingsOpen} update={update} playing={playingCount > 0} touring={!!tour} onClose={() => (tour ? endTour() : setSettingsOpen(false))} />}
      {helpOpen && <HelpDialog onTour={startTour} onClose={() => setHelpOpen(false)} />}
      {tour && tourStep && (
        <Tour
          step={tourStep}
          index={tour.index}
          count={TOURS[tour.name].length}
          onBack={tour.index > 0 ? () => setTour({ ...tour, index: tour.index - 1 }) : null}
          onNext={() => {
            if (tour.index < TOURS[tour.name].length - 1) setTour({ ...tour, index: tour.index + 1 })
            else if (tour.name === 'app') setTour({ name: 'settings', index: 0 })
            else endTour()
          }}
          onClose={endTour}
          nextLabel={tour.index < TOURS[tour.name].length - 1 ? 'Next' : tour.name === 'app' ? 'Tour the settings' : 'Done'}
          alternative={tour.name === 'app' && tour.index === TOURS.app.length - 1 ? { label: 'Finish', run: endTour } : undefined}
        />
      )}
    </div>
    </TrackContext.Provider>
    </LiveEffectContext.Provider>
    </SongsContext.Provider>
  )
}

interface BoardBarProps {
  board: Board
  hiddenTileIds: Set<string>
  showHidden: boolean
  onShowHidden: (v: boolean) => void
  imagesProgress: { done: number; total: number; title: string } | null
  imagesResult: string | null
  onFindImages: (replaceFound: boolean) => void
  imageSearch: 'brave' | 'wikimedia'
  /** True when the board has no sound files, only custom tiles. */
  canDelete: boolean
  onChange: (p: Partial<Board>) => void
  onAddTile: () => void
  /** Search Freesound.org for a sound to add. */
  onFreesound: () => void
  /** Open the trim timeline. */
  onTrim: () => void
  onDelete: () => void
}

function BoardSettingsBar({ board, hiddenTileIds, showHidden, onShowHidden, canDelete, onChange, onAddTile, onFreesound, onTrim, onDelete, imagesProgress, imagesResult, onFindImages, imageSearch }: BoardBarProps) {
  const [replaceFound, setReplaceFound] = useState(false)
  const hiddenCount = board.tileIds.filter((id) => hiddenTileIds.has(id)).length
  const [name, setName] = useState(board.name ?? '')
  const [tags, setTags] = useState(board.tags.join(', '))
  useEffect(() => {
    setName(board.name ?? '')
    setTags(board.tags.join(', '))
  }, [board.id, board.name, board.tags])
  const input = 'rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm'

  return (
    <section className="cc-dock-in flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-t border-slate-800 bg-slate-950 px-4 py-2 text-xs text-slate-400" aria-label="Edit board">
      <label className="flex items-center gap-1.5">
        Board
        <input
          className={`${input} w-28`}
          value={name}
          placeholder={board.id.split('/').pop() || 'Library'}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => onChange({ name: name.trim() || null })}
        />
      </label>
      <label className="flex items-center gap-1.5">
        Tags
        <input
          className={`${input} w-28`}
          title="Separate tags with commas"
          value={tags}
          placeholder="color war, music"
          onChange={(e) => setTags(e.target.value)}
          onBlur={() => onChange({ tags: [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))] })}
        />
      </label>
      <label className="flex items-center gap-1.5">
        Columns · {board.columns}
        <input type="range" min={2} max={16} value={board.columns} onChange={(e) => onChange({ columns: Number(e.target.value) })} className="w-20 accent-sky-400" />
      </label>
      <button
        onClick={() => onChange({ hidden: !board.hidden })}
        className="rounded-md bg-slate-800 whitespace-nowrap px-2.5 py-1 text-sm text-slate-100 hover:bg-slate-700"
        title="Hidden boards stay out of the sidebar and the tablet. Their sounds still work from hotkeys and MIDI."
      >
        {board.hidden ? 'Unhide board' : 'Hide board'}
      </button>
      {hiddenCount > 0 && (
        <label className="flex items-center gap-1 text-slate-400" title="Hidden tiles show faded while this is on, so you can unhide them">
          <input type="checkbox" checked={showHidden} onChange={(e) => onShowHidden(e.target.checked)} className="accent-sky-400" />
          show {hiddenCount} hidden tile{hiddenCount === 1 ? '' : 's'}
        </label>
      )}
      <button onClick={onAddTile} title="A tile with no sound, for lights, outlets or Spotify" className="rounded-md bg-slate-800 whitespace-nowrap px-2.5 py-1 text-sm text-slate-100 hover:bg-slate-700">
        + Add tile
      </button>
      <button onClick={onFreesound} title="Search Freesound.org for free sounds and add them to this board" className="rounded-md bg-slate-800 whitespace-nowrap px-2.5 py-1 text-sm text-slate-100 hover:bg-slate-700">
        🔎 Find sounds
      </button>
      <button
        onClick={onTrim}
        className="rounded-md bg-slate-800 whitespace-nowrap px-2.5 py-1 text-sm text-slate-100 hover:bg-slate-700"
        title="Open a wide timeline, then click tiles one after another to trim them"
      >
        ✂ Trim sounds
      </button>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onFindImages(replaceFound)}
          disabled={!!imagesProgress}
          className="rounded-md bg-slate-800 whitespace-nowrap px-2.5 py-1 text-sm text-slate-100 hover:bg-slate-700 disabled:opacity-60"
          title={imageSearch === 'brave' ? 'Search “meme + tile name” with Brave for each tile' : 'Wikimedia Commons (add a Brave key in Settings → Appearance for meme pictures)'}
        >
          {imagesProgress ? `Finding images ${imagesProgress.done + 1}/${imagesProgress.total}…` : '🖼 Find images'}
        </button>
        <label className="flex items-center gap-1 text-slate-400" title="Also replace pictures an earlier automatic lookup chose. Pictures you added yourself are never replaced.">
          <input type="checkbox" checked={replaceFound} onChange={(e) => setReplaceFound(e.target.checked)} className="accent-sky-400" />
          redo earlier picks
        </label>
      </div>
      {canDelete && (
        <button onClick={onDelete} className="rounded-md whitespace-nowrap px-2.5 py-1 text-sm text-red-300 hover:bg-red-950">
          Delete board
        </button>
      )}
      {/* One line that gives way to the latest result, so the bar keeps its height. */}
      <p className={`min-w-24 flex-1 truncate text-right ${imagesResult ? 'text-slate-300' : 'text-slate-500'}`} title={imagesResult ?? undefined}>
        {(!imagesProgress && imagesResult) || 'Click a tile to edit it, drag to reorder.'}
      </p>
    </section>
  )
}

function Welcome({ onChoose, onStarter }: { onChoose: () => void; onStarter: () => Promise<{ error?: string }> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const start = async (): Promise<void> => {
    setBusy(true)
    const r = await onStarter()
    setBusy(false)
    setError(r.error ?? null)
  }
  return (
    <div className="mx-auto mt-20 max-w-xl text-center">
      <h2 className="text-xl font-semibold text-slate-100">Welcome to Control Center</h2>
      <p className="mt-2 text-sm text-slate-400">Where should your sounds come from? You can change this later in Settings.</p>
      <div className="mt-6 grid grid-cols-2 gap-4 text-left">
        <div className="flex flex-col rounded-xl border border-slate-700 bg-slate-900 p-5">
          <h3 className="font-medium text-slate-100">Starter sounds</h3>
          <p className="mb-4 mt-1 flex-1 text-sm text-slate-400">
            36 free sounds for games and shows, on five boards. They’re copied to a Control Center Sounds folder in Music, and you can add your own.
          </p>
          <button disabled={busy} onClick={() => void start()} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60">
            {busy ? 'Adding sounds…' : 'Use the starter sounds'}
          </button>
        </div>
        <div className="flex flex-col rounded-xl border border-slate-700 bg-slate-900 p-5">
          <h3 className="font-medium text-slate-100">My own folder</h3>
          <p className="mb-4 mt-1 flex-1 text-sm text-slate-400">
            Pick a folder of sound files. Each subfolder becomes a board, and anything you drop in later shows up on its own.
          </p>
          <button disabled={busy} onClick={onChoose} className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-60">
            Choose folder…
          </button>
        </div>
      </div>
      {error && <p className="mt-4 text-sm text-red-300" role="alert">{error}</p>}
    </div>
  )
}

function EmptyLibrary({ path, onOpen }: { path: string; onOpen: () => void }) {
  return (
    <div className="mx-auto mt-24 max-w-md text-center">
      <h2 className="text-xl font-semibold text-slate-100">No sounds yet</h2>
      <p className="mt-2 break-all text-sm text-slate-400">Drop audio files into {path}. Make subfolders for separate boards.</p>
      <button onClick={onOpen} className="mt-6 rounded-lg bg-slate-800 px-5 py-2.5 text-sm hover:bg-slate-700">Open folder</button>
    </div>
  )
}
