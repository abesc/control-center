import { useEffect, useState } from 'react'
import {
  type AppState,
  type AppVolumeControl,
  type ClickMode,
  type ClickSettings,
  type SecondClick,
  CLICK_MODE_LABELS,
  LONG_SOUND_SEC,
  SECOND_CLICK_LABELS,
  THEME_PRESETS,
  HIGHLIGHT_PRESETS,
  type PlayingHighlight,
  highlightShadow,
  type TileDisplay,
  type TileStyle,
  type IntegrationSettings,
  type OutletDevice,
  type OutletKind,
  type WledDevice,
  type PixelLayout,
  type PixelStatus,
  DEFAULT_PIXEL_LAYOUT,
  OUTLET_KIND_LABELS,
  SPOTIFY_REDIRECT_URI
} from '@shared/types'
import type { DesktopApi, SpotifyDeviceInfo, UpdateStatus } from '../../../preload/api'
import { field, label } from './ActionEditor'
import { NumberInput, TextInput } from './Field'
import { VolumeSlider } from './VolumeSlider'
import { type AudioEngine, type OutputInfo, deviceRate } from '@/audio/engine'
import { ProfileTab } from './ProfileTab'
import { UpdatesTab } from './UpdatesTab'
import { MODIFIER_LABELS } from '@/lib/clicks'
import { describeMidi, type MidiLearnTarget } from '@/lib/useMidi'
import { sendAppVolume } from '@/lib/appVolume'
import { usePixelStatus } from '@/lib/pixels/usePixels'
import { pixelStatusText } from './PixelsPanel'

type MidiApi = { devices: string[]; error: string | null; learning: MidiLearnTarget | null; learn: (t: MidiLearnTarget | null) => void }

interface Props {
  state: AppState
  api: DesktopApi
  midi: MidiApi
  /** For the output quality lines. */
  audio: AudioEngine
  initialTab: Tab
  update: UpdateStatus | null
  /** A sound is playing, so the app shouldn't quit to install. */
  playing: boolean
  /** The tour is on: sit to the left, so its card fits beside the dialog. */
  touring: boolean
  onClose: () => void
}

const TABS = ['General', 'Appearance', 'Clicks', 'MIDI', 'Remote', 'Lighting', 'Outlets', 'Spotify', 'Profile', 'Updates'] as const
export type SettingsTab = (typeof TABS)[number]
type Tab = SettingsTab

const hint = 'mt-1 text-xs text-slate-500'
const smallBtn = 'rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700'

export function SettingsDialog({ state, api, midi, audio, initialTab, update, playing, touring, onClose }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab)
  useEffect(() => setTab(initialTab), [initialTab]) // the tour moves from tab to tab

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const integrations = state.settings.integrations
  const setIntegrations = (patch: Partial<IntegrationSettings>): void =>
    void api.updateSettings({ integrations: { ...integrations, ...patch } })

  return (
    <div className={`fixed inset-0 z-50 flex items-center bg-black/60 p-4 ${touring ? 'justify-start' : 'justify-center'}`} onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label="Settings"
        className="flex h-[min(720px,100%)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 pt-4">
          {/* Scrolls sideways if the window is too narrow for every tab; the close button stays put. */}
          <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto" role="tablist">
            {TABS.map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`shrink-0 whitespace-nowrap border-b-2 px-2 pb-3 text-sm ${tab === t ? 'border-sky-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
              >
                {t}
              </button>
            ))}
          </div>
          <button onClick={onClose} className="mb-3 shrink-0 rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Close">✕</button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
          {tab === 'General' && <GeneralTab state={state} api={api} audio={audio} />}
          {tab === 'Appearance' && <AppearanceTab state={state} api={api} />}
          {tab === 'Clicks' && <ClicksTab state={state} api={api} />}
          {tab === 'MIDI' && <MidiTab state={state} api={api} midi={midi} />}
          {tab === 'Remote' && <RemoteTab state={state} api={api} />}
          {tab === 'Lighting' && <LightingTab integrations={integrations} set={setIntegrations} api={api} />}
          {tab === 'Outlets' && <OutletsTab integrations={integrations} set={setIntegrations} api={api} />}
          {tab === 'Profile' && <ProfileTab api={api} />}
          {tab === 'Updates' && update && <UpdatesTab update={update} api={api} playing={playing} />}
          {tab === 'Spotify' && <SpotifyTab state={state} set={setIntegrations} api={api} />}
        </div>
      </div>
    </div>
  )
}

// ---- General -----------------------------------------------------------------

const kHz = (hz: number): string => `${(hz / 1000).toFixed(hz % 1000 ? 1 : 0)} kHz`

/**
 * How an output is really running: the rate the app mixes at (set when it opened),
 * the device's rate now, and dropouts since launch. Below 44.1 kHz sounds muffled.
 */
function OutputQuality({ audio, output, deviceId }: { audio: AudioEngine; output: 'main' | 'cue'; deviceId: string }) {
  const [info, setInfo] = useState<OutputInfo>(() => audio.outputInfo(output))
  const [device, setDevice] = useState<number | null>(null)
  useEffect(() => {
    const t = setInterval(() => setInfo(audio.outputInfo(output)), 1000)
    return () => clearInterval(t)
  }, [audio, output])
  useEffect(() => {
    let live = true
    const probe = (): void => void deviceRate(deviceId).then((r) => live && setDevice(r))
    probe()
    const t = setInterval(probe, 15000)
    navigator.mediaDevices.addEventListener('devicechange', probe)
    return () => {
      live = false
      clearInterval(t)
      navigator.mediaDevices.removeEventListener('devicechange', probe)
    }
  }, [deviceId])
  const low = info.sampleRate < 44100
  const drops = info.underruns ?? 0
  const bad = low || drops > 0
  return (
    <div className={`mt-2 rounded-md px-2.5 py-1.5 text-xs ${bad ? 'bg-amber-950/60 text-amber-200' : 'bg-slate-900 text-slate-400'}`} data-testid={`quality-${output}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className={low ? 'font-semibold' : 'text-slate-200'}>
          {low ? '⚠' : '✓'} Playing at {kHz(info.sampleRate)}
          {low ? ', below full quality' : ', full quality'}
        </span>
        {device !== null && device !== info.sampleRate && <span>device now at {kHz(device)} (converted on the way out)</span>}
        {info.underruns !== null && <span className={drops ? 'font-semibold' : ''}>{drops ? `${drops} dropout${drops === 1 ? '' : 's'} since opening` : 'no dropouts'}</span>}
        {info.state !== 'running' && <span>output {info.state}</span>}
      </div>
      {low && (
        <p className="mt-1">
          The output was in a low-quality mode when Control Center opened (a headset or call mode), so sounds will be muffled. Quit and reopen Control Center
          once the output is back to normal.
        </p>
      )}
      {!low && drops > 0 && <p className="mt-1">The computer couldn't keep up for a moment (clicks or gaps). Closing other busy apps helps.</p>}
    </div>
  )
}

function GeneralTab({ state, api, audio }: { state: AppState; api: DesktopApi; audio: AudioEngine }) {
  const { settings } = state
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])

  useEffect(() => {
    const load = (): void =>
      void navigator.mediaDevices.enumerateDevices().then((d) => setDevices(d.filter((x) => x.kind === 'audiooutput')))
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])

  const deviceSelect = (value: string, onChange: (id: string) => void) => (
    <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">System default</option>
      {devices
        .filter((d) => d.deviceId !== 'default' && d.deviceId !== '')
        .map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || d.deviceId.slice(0, 12)}</option>)}
    </select>
  )

  return (
    <>
      <section>
        <span className={label}>Sound library folder</span>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded bg-slate-900 px-2 py-1.5 text-xs text-slate-300">
            {settings.libraryPath ?? 'Not chosen'}
          </code>
          <button onClick={() => void api.chooseLibrary()} className={smallBtn}>Choose…</button>
        </div>
        <p className={hint}>Each subfolder becomes a board. Files dropped in appear automatically.</p>
      </section>
      <section>
        <span className={label}>Main output (the room)</span>
        {deviceSelect(settings.mainDeviceId, (id) => void api.updateSettings({ mainDeviceId: id }))}
        <OutputQuality audio={audio} output="main" deviceId={settings.mainDeviceId} />
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.mono.main}
            onChange={(e) => void api.updateSettings({ mono: { ...settings.mono, main: e.target.checked } })}
            className="accent-sky-400"
          />
          Mono: combine left and right
        </label>
        <p className={hint}>For a single speaker or a mono PA, so nothing panned to one side gets lost. Your files aren't changed.</p>
      </section>
      <section>
        <span className={label}>Cue output (headphones)</span>
        {deviceSelect(settings.cueDeviceId, (id) => void api.updateSettings({ cueDeviceId: id }))}
        <OutputQuality audio={audio} output="cue" deviceId={settings.cueDeviceId} />
        <VolumeSlider label="Volume" value={settings.cueVolume} onChange={(v) => void api.updateSettings({ cueVolume: v })} className="mt-2" />
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.mono.cue}
            onChange={(e) => void api.updateSettings({ mono: { ...settings.mono, cue: e.target.checked } })}
            className="accent-sky-400"
          />
          Mono
        </label>
        <p className={hint}>Previews play here without reaching the room: right-click a tile (set in the Clicks tab).</p>
      </section>
      <section>
        <span className={label}>Auto-level</span>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.normalize.enabled}
            onChange={(e) => void api.updateSettings({ normalize: { ...settings.normalize, enabled: e.target.checked } })}
            className="accent-sky-400"
          />
          Play every sound at the same average loudness
        </label>
        <div className="mt-2 flex items-center gap-3">
          <input
            type="range"
            min={-30}
            max={-8}
            step={1}
            value={settings.normalize.targetLufs}
            disabled={!settings.normalize.enabled}
            onChange={(e) => void api.updateSettings({ normalize: { ...settings.normalize, targetLufs: Number(e.target.value) } })}
            className="w-48 accent-sky-400"
            aria-label="Target loudness"
          />
          <span className="text-sm tabular-nums text-slate-300">{settings.normalize.targetLufs} LUFS</span>
        </div>
        <p className={hint}>
          Each file is measured once (EBU R128) and its gain set to reach the target. -16 suits most rooms; lower is quieter with more
          headroom. Boosts stop at +12 dB, or sooner if the loudest moment would clip. Turn it off per tile in the tile editor.
        </p>
      </section>
      <section>
        <span className={label}>Auto trim</span>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.autoTrim}
            onChange={(e) => void api.updateSettings({ autoTrim: e.target.checked })}
            className="accent-sky-400"
          />
          Trim the silence before new sounds start
        </label>
        <p className={hint}>
          When a new sound is first measured, its start moves to just before it gets audible (20 ms before it comes within 40 dB of its
          loudest moment). Sounds trimmed by hand are never changed. For sounds already on the board: ✂ Trim sounds → ✨ Auto-trim.
        </p>
      </section>
      <section>
        <span className={label}>Fade All time (ms)</span>
        <NumberInput min={0} step={100} className={field} value={settings.fadeAllMs} onCommit={(v) => void api.updateSettings({ fadeAllMs: v })} />
        <p className={hint}>
          Fade All (and the ` key) fades every sound out over this long. Stop All (and Esc) cuts at once. Lights are left as they are.
        </p>
      </section>
    </>
  )
}

// ---- Appearance ----------------------------------------------------------------

function AppearanceTab({ state, api }: { state: AppState; api: DesktopApi }) {
  const { theme, tileDisplay, photoTile } = state.settings
  const setTheme = (patch: Partial<typeof theme>): void => void api.updateSettings({ theme: { ...theme, ...patch } })
  const setDisplay = (patch: Partial<TileDisplay>): void => void api.updateSettings({ tileDisplay: { ...tileDisplay, ...patch } })

  return (
    <>
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Colors</h3>
        <div className="flex flex-wrap gap-2">
          {THEME_PRESETS.map((p) => {
            const active = p.theme.background === theme.background && p.theme.accent === theme.accent
            return (
              <button
                key={p.name}
                onClick={() => setTheme(p.theme)}
                className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${active ? 'border-sky-400' : 'border-slate-700 hover:border-slate-500'}`}
              >
                <span className="flex h-5 w-8 overflow-hidden rounded border border-slate-600">
                  <span className="flex-1" style={{ backgroundColor: p.theme.background }} />
                  <span className="w-2.5" style={{ backgroundColor: p.theme.accent }} />
                </span>
                {p.name}
              </button>
            )
          })}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <label className="flex items-center gap-3">
            <input type="color" value={theme.background} onChange={(e) => setTheme({ background: e.target.value })} className="h-9 w-12 cursor-pointer rounded bg-transparent" />
            <span className="text-sm">Background</span>
          </label>
          <label className="flex items-center gap-3">
            <input type="color" value={theme.accent} onChange={(e) => setTheme({ accent: e.target.value })} className="h-9 w-12 cursor-pointer rounded bg-transparent" />
            <span className="text-sm">Accent</span>
          </label>
        </div>
        <p className={hint}>Panels and text are worked out from the background, so light backgrounds work too. The tablet remote follows these colors.</p>
      </section>

      <PlayingSection state={state} api={api} />

      <ImageSearchSection state={state} api={api} />

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">Tile style</h3>
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Tile style">
          {(
            [
              ['colorful', 'Colorful', 'Each tile in its own color, pictures full size'],
              ['minimal', 'Minimal', 'One calm color, waveforms, everything in the same place'],
              ['photo', 'Photo + waveform', 'Like Minimal, with the picture filling the tile behind the waveform']
            ] as const
          ).map(([value, name, desc]) => (
            <button
              key={value}
              role="radio"
              aria-checked={state.settings.tileStyle === value}
              onClick={() => void api.updateSettings({ tileStyle: value })}
              className={`flex items-center gap-3 rounded-lg border p-3 text-left ${state.settings.tileStyle === value ? 'border-sky-400 bg-slate-900' : 'border-slate-700 hover:border-slate-500'}`}
            >
              <StylePreview style={value} />
              <span>
                <span className="block text-sm font-medium">{name}</span>
                <span className="block text-xs text-slate-400">{desc}</span>
              </span>
            </button>
          ))}
        </div>
        {state.settings.tileStyle === 'photo' && (
          <div className="grid grid-cols-2 gap-4">
            {(
              [
                ['image', 'Picture strength'],
                ['wave', 'Waveform strength']
              ] as const
            ).map(([key, text]) => (
              <label key={key} className="text-sm">
                {text} · {photoTile[key]}%
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={photoTile[key]}
                  onChange={(e) => void api.updateSettings({ photoTile: { ...photoTile, [key]: Number(e.target.value) } })}
                  className="mt-1 w-full accent-sky-400"
                />
              </label>
            ))}
          </div>
        )}
        {state.settings.tileStyle !== 'colorful' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={theme.accentText} onChange={(e) => setTheme({ accentText: e.target.checked })} className="accent-sky-400" />
            Accent-colored text
            <span className="text-xs text-slate-500">Names, lengths and shortcuts. Text over a picture stays white.</span>
          </label>
        )}
        <p className={hint}>Only the look changes. Tile colors, pictures and names are kept, so you can switch back any time.</p>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-300">Spacing</span>
          <div className="flex gap-1" role="radiogroup" aria-label="Tile spacing">
            {(['compact', 'normal', 'roomy'] as const).map((sp) => (
              <button
                key={sp}
                role="radio"
                aria-checked={state.settings.tileSpacing === sp}
                onClick={() => void api.updateSettings({ tileSpacing: sp })}
                className={`rounded-md px-3 py-1 text-sm capitalize ${state.settings.tileSpacing === sp ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
              >
                {sp}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">Space between tiles; it grows and shrinks with tile size.</span>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">What tiles show</h3>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['image', 'Picture'],
              ['emoji', 'Emoji'],
              ['title', 'Name'],
              ['fileName', 'File name']
            ] as const
          ).map(([key, text]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={tileDisplay[key]} onChange={(e) => setDisplay({ [key]: e.target.checked })} className="accent-sky-400" />
              {text}
            </label>
          ))}
        </div>
        <p className={hint}>
          The default for every tile. Any tile can show a different mix in its editor (Show on tile). Tile size: − / + in the top bar,
          ⌘+ / ⌘−, or pinch on the trackpad.
        </p>
      </section>
    </>
  )
}

// ---- MIDI --------------------------------------------------------------------

function MidiTab({ state, api, midi }: { state: AppState; api: DesktopApi; midi: MidiApi }) {
  const m = state.settings.midi
  const set = (patch: Partial<typeof m>): void => void api.updateSettings({ midi: { ...m, ...patch } })
  const learnRow = (
    target: 'stopAll' | 'fadeAll' | 'go' | 'cuePrevious' | 'lyricsNext' | 'lyricsPrevious' | 'lyricsBlank' | 'masterVolume' | 'cueVolume',
    text: string,
    needs: string
  ) => {
    const isLearning = midi.learning?.kind === target
    const b = m[target]
    return (
      <div className="grid grid-cols-[9rem_1fr_auto] items-center gap-2">
        <span className="text-sm">{text}</span>
        <button
          onClick={() => midi.learn(isLearning ? null : { kind: target })}
          disabled={!midi.devices.length}
          className={`${field} text-left disabled:opacity-50 ${isLearning ? 'border-sky-400 text-sky-300' : ''}`}
        >
          {isLearning ? `Move or press the ${needs}…` : b ? describeMidi(b) : 'None, click to learn'}
        </button>
        {b && !isLearning ? (
          <button onClick={() => set({ [target]: null })} className="px-1 text-slate-500 hover:text-slate-200" aria-label={`Clear ${text}`}>✕</button>
        ) : (
          <span />
        )}
      </div>
    )
  }
  const tilesMapped = Object.values(state.tiles).filter((t) => t.midi).length

  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={m.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="accent-sky-400" />
        Use USB MIDI controllers
      </label>
      {m.enabled && (
        <>
          <section>
            <span className={label}>Connected</span>
            {midi.error ? (
              <p className="text-sm text-red-400">{midi.error}</p>
            ) : midi.devices.length ? (
              <ul className="text-sm text-slate-200">{midi.devices.map((d) => <li key={d}>🎹 {d}</li>)}</ul>
            ) : (
              <p className="text-sm text-slate-400">No MIDI devices found. Plug one in; it shows up here right away.</p>
            )}
          </section>
          <section className="flex flex-col gap-2 border-t border-slate-800 pt-5">
            <h3 className="text-sm font-semibold">Controls</h3>
            {learnRow('fadeAll', 'Fade all', 'pad or button')}
            {learnRow('stopAll', 'Stop all', 'pad or button')}
            {learnRow('go', 'Cue list GO', 'pad or button')}
            {learnRow('cuePrevious', 'Previous cue', 'pad or button')}
            {learnRow('lyricsNext', 'Lyrics: next line', 'pad or button')}
            {learnRow('lyricsPrevious', 'Lyrics: previous line', 'pad or button')}
            {learnRow('lyricsBlank', 'Lyrics: blank', 'pad or button')}
            {learnRow('masterVolume', 'Master volume', 'fader or knob')}
            {learnRow('cueVolume', 'Cue volume', 'fader or knob')}
            <p className={hint}>
              To fire a tile from a pad, open the tile in Edit mode and use MIDI → learn. {tilesMapped} tile{tilesMapped === 1 ? '' : 's'}{' '}
              mapped so far.
            </p>
          </section>
          <label className="flex items-center gap-2 border-t border-slate-800 pt-5 text-sm">
            <input type="checkbox" checked={m.feedback} onChange={(e) => set({ feedback: e.target.checked })} className="accent-sky-400" />
            Light up pads while their sound plays
          </label>
          <p className={`${hint} -mt-3`}>
            Sends the note back to the controller: full while playing, dim while paused. Works with most pad controllers (Launchpad, APC,
            MPD…). Colors depend on the controller.
          </p>
        </>
      )}
      <AppVolumeSection state={state} api={api} midi={midi} />
    </>
  )
}

/** Faders and mute buttons for other apps' volume, through FineTune (macOS). */
function AppVolumeSection({ state, api, midi }: { state: AppState; api: DesktopApi; midi: MidiApi }) {
  const m = state.settings.midi
  const [status, setStatus] = useState<{ available: boolean; reason?: string; version?: string } | null>(null)
  const [apps, setApps] = useState<{ name: string; bundleId: string }[]>([])
  // FineTune can't be read back, so each test slider just shows the last value sent from here.
  const [levels, setLevels] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const refreshApps = (): void => void api.runningApps().then(setApps)
  useEffect(() => {
    void api.fineTuneStatus().then(setStatus)
    refreshApps()
  }, [api])

  const setControls = (appControls: AppVolumeControl[]): void => void api.updateSettings({ midi: { ...m, appControls } })
  const update = (id: string, patch: Partial<AppVolumeControl>): void =>
    setControls(m.appControls.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  const add = (): void => {
    const taken = new Set(m.appControls.map((c) => c.bundleId))
    const first = apps.find((a) => !taken.has(a.bundleId)) ?? { name: 'Spotify', bundleId: 'com.spotify.client' }
    setControls([...m.appControls, { id: crypto.randomUUID(), bundleId: first.bundleId, name: first.name, volume: null, mute: null, maxPercent: 100 }])
  }
  const learnBtn = (c: AppVolumeControl, kind: 'appVolume' | 'appMute') => {
    const b = kind === 'appVolume' ? c.volume : c.mute
    const isLearning = midi.learning?.kind === kind && 'id' in midi.learning && midi.learning.id === c.id
    return (
      <span className="flex min-w-0 items-center gap-1">
        <button
          onClick={() => midi.learn(isLearning ? null : { kind, id: c.id })}
          disabled={!m.enabled || !midi.devices.length}
          className={`${field} truncate text-left text-xs disabled:opacity-50 ${isLearning ? 'border-sky-400 text-sky-300' : ''}`}
          title={b ? describeMidi(b) : undefined}
        >
          {isLearning ? (kind === 'appVolume' ? 'Move a fader…' : 'Press a button…') : b ? describeMidi(b) : kind === 'appVolume' ? 'Fader: learn' : 'Mute: learn'}
        </button>
        {b && !isLearning && (
          <button onClick={() => update(c.id, kind === 'appVolume' ? { volume: null } : { mute: null })} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Clear">✕</button>
        )}
      </span>
    )
  }

  return (
    <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
      <h3 className="text-sm font-semibold">App volume (FineTune)</h3>
      {!status ? null : !status.available ? (
        <p className="text-sm text-amber-400">
          {status.reason} FineTune adds volume per app to macOS; get it from <span className="select-all font-mono">github.com/ronitsingh10/FineTune</span> or
          with <span className="select-all font-mono">brew install --cask finetune</span>.
        </p>
      ) : (
        <>
          <p className="-mt-1 text-xs text-slate-500">
            Give any app on this Mac a fader and a mute button. Uses FineTune {status.version} (keep it running in the menu bar). The slider
            on each row tests it without a controller.
          </p>
          {m.appControls.map((c) => {
            const options = apps.some((a) => a.bundleId === c.bundleId) ? apps : [{ name: c.name, bundleId: c.bundleId }, ...apps]
            const level = levels[c.id] ?? 100
            return (
              <div key={c.id} className="flex flex-col gap-2 rounded-lg border border-slate-800 p-3">
                <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
                  <select
                    className={field}
                    value={c.bundleId}
                    onFocus={refreshApps}
                    onChange={(e) => {
                      const app = options.find((a) => a.bundleId === e.target.value)
                      if (app) update(c.id, { bundleId: app.bundleId, name: app.name })
                    }}
                    aria-label="App"
                  >
                    {options.map((a) => <option key={a.bundleId} value={a.bundleId}>{a.name}</option>)}
                  </select>
                  <select className={`${field} w-28`} value={c.maxPercent} onChange={(e) => update(c.id, { maxPercent: Number(e.target.value) })} title="Volume at the top of the fader" aria-label="Fader top">
                    {[100, 150, 200, 400].map((p) => <option key={p} value={p}>Top {p}%</option>)}
                  </select>
                  <button onClick={() => setControls(m.appControls.filter((x) => x.id !== c.id))} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Remove app">✕</button>
                </div>
                <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  {learnBtn(c, 'appVolume')}
                  {learnBtn(c, 'appMute')}
                  <button
                    onClick={async () => setError(await api.toggleAppMute(c.bundleId))}
                    className="rounded-md bg-slate-800 px-3 py-1.5 text-xs hover:bg-slate-700"
                    title="Toggle mute now"
                  >
                    Mute
                  </button>
                </div>
                <label className="flex items-center gap-3 text-xs text-slate-400">
                  Test
                  <input
                    type="range"
                    min={0}
                    max={c.maxPercent}
                    value={Math.min(level, c.maxPercent)}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      setLevels({ ...levels, [c.id]: v })
                      sendAppVolume(api, c.bundleId, v)
                    }}
                    className="flex-1 accent-sky-400"
                    aria-label={`${c.name} volume`}
                  />
                  <span className="w-10 tabular-nums">{Math.round(Math.min(level, c.maxPercent))}%</span>
                </label>
              </div>
            )
          })}
          <div className="flex items-center gap-3">
            <button onClick={add} className={smallBtn}>+ Add app</button>
            {!m.enabled && <span className="text-xs text-slate-500">Turn on MIDI above to learn faders. The test sliders work either way.</span>}
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
        </>
      )}
    </section>
  )
}

/** Three tiny tiles that show what a style looks like. */
function StylePreview({ style }: { style: TileStyle }) {
  const colors = ['#b91c1c', '#047857', '#6d28d9']
  return (
    <span className="flex shrink-0 gap-1" aria-hidden>
      {colors.map((c, i) =>
        style !== 'colorful' ? (
          <span
            key={c}
            className="relative h-9 w-11 overflow-hidden rounded border border-slate-700 bg-slate-900"
            style={style === 'photo' ? { background: `linear-gradient(160deg, ${c}, #facc15 45%, #1e293b 46%)` } : undefined}
          >
            <span className="absolute left-1 top-0.5 h-1 w-5 rounded-full bg-slate-300" />
            <svg className="absolute inset-x-0 top-3 h-4 w-full" viewBox="0 0 20 10" preserveAspectRatio="none">
              <path d={['M0,5 L3,3 L6,6 L9,2 L12,7 L15,4 L20,5 L15,6 L12,3 L9,8 L6,4 L3,7 L0,5Z', 'M0,5 L4,2 L8,4 L12,1 L16,5 L20,5 L16,5 L12,9 L8,6 L4,8 L0,5Z', 'M0,5 L5,4 L10,1 L15,4 L20,5 L15,6 L10,9 L5,6 L0,5Z'][i]} fill="var(--accent)" opacity={0.5} />
            </svg>
            <span className="absolute bottom-0.5 right-1 h-1 w-3 rounded-full bg-slate-500" />
          </span>
        ) : (
          <span key={c} className="flex h-9 w-11 items-center justify-center rounded" style={{ backgroundColor: c }}>
            <span className="h-1 w-6 rounded-full bg-white/80" />
          </span>
        )
      )}
    </span>
  )
}

function PlayingSection({ state, api }: { state: AppState; api: DesktopApi }) {
  const h = state.settings.playingHighlight
  const set = (patch: Partial<PlayingHighlight>): void => void api.updateSettings({ playingHighlight: { ...h, ...patch } })
  return (
    <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
      <h3 className="text-sm font-semibold">Playing sounds</h3>
      <div className="flex items-center gap-6">
        {/* A sample tile, drawn the way a playing one will look. */}
        <div
          className="relative flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl text-xs font-semibold text-white"
          style={{ backgroundColor: '#1d4ed8', boxShadow: highlightShadow(h) }}
        >
          Playing
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/40">
            <div className="h-full w-3/5" style={{ backgroundColor: h.color }} />
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {HIGHLIGHT_PRESETS.map((c) => (
              <button
                key={c}
                onClick={() => set({ color: c })}
                className={`h-6 w-6 rounded-md ${h.color === c ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-slate-950' : ''}`}
                style={{ backgroundColor: c }}
                aria-label={`Highlight color ${c}`}
              />
            ))}
            <input type="color" value={h.color} onChange={(e) => set({ color: e.target.value })} className="h-6 w-8 cursor-pointer rounded bg-transparent" aria-label="Custom highlight color" />
          </div>
          <div className="flex gap-1" role="radiogroup" aria-label="Highlight style">
            {(['outline', 'glow', 'both'] as const).map((style) => (
              <button
                key={style}
                role="radio"
                aria-checked={h.style === style}
                onClick={() => set({ style })}
                className={`rounded-md px-3 py-1 text-sm capitalize ${h.style === style ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
              >
                {style === 'both' ? 'Outline + glow' : style}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className={hint}>Also colors the progress bar. Paused sounds keep an amber outline. The tablet shows the same.</p>
    </section>
  )
}

function ImageSearchSection({ state, api }: { state: AppState; api: DesktopApi }) {
  const [key, setKey] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (value: string): Promise<void> => {
    setBusy(true)
    const err = await api.setImageSearchKey(value)
    setBusy(false)
    setKey('')
    setStatus(err ? { ok: false, text: err } : { ok: true, text: value ? 'Key saved and working.' : 'Key removed.' })
  }

  return (
    <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
      <h3 className="text-sm font-semibold">Finding tile pictures</h3>
      <p className="-mt-1 text-sm text-slate-300">
        {state.imageSearch === 'brave'
          ? 'Using Brave Search: looks up “meme + tile name”, photos only, SafeSearch strict.'
          : 'Using Wikimedia Commons (free-licensed, quite literal, few memes). Add a Brave key for meme pictures.'}
      </p>
      <div className="flex gap-2">
        <input
          className={field}
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={state.imageSearch === 'brave' ? 'A key is saved. Paste a new one to replace it' : 'Brave Search API key'}
          aria-label="Brave Search API key"
        />
        <button disabled={busy || !key.trim()} onClick={() => void save(key)} className={`${smallBtn} disabled:opacity-50`}>
          {busy ? 'Checking…' : 'Save'}
        </button>
        {state.imageSearch === 'brave' && (
          <button onClick={() => void save('')} className="rounded-md px-3 py-1.5 text-sm text-slate-400 hover:bg-slate-800">Remove</button>
        )}
      </div>
      {status && <p className={`text-xs ${status.ok ? 'text-emerald-400' : 'text-red-400'}`}>{status.text}</p>}
      <p className={hint}>
        Get a free key at <span className="select-all font-mono text-slate-300">brave.com/search/api</span>: sign up, choose the free plan, and
        create an API key. It stays on this computer and isn't sent to the tablet. You can always drag a picture from Chrome onto a tile in
        Edit mode, or copy it and press ⌘V.
      </p>
    </section>
  )
}

// ---- Clicks ------------------------------------------------------------------

function ClicksTab({ state, api }: { state: AppState; api: DesktopApi }) {
  const clicks = state.settings.clicks
  const set = (patch: Partial<ClickSettings>): void => void api.updateSettings({ clicks: { ...clicks, ...patch } })
  const setMod = (key: keyof ClickSettings['modifiers'], mode: ClickMode): void =>
    set({ modifiers: { ...clicks.modifiers, [key]: mode } })
  const secondClickSelect = (value: SecondClick, onChange: (v: SecondClick) => void) => (
    <select className={field} value={value} onChange={(e) => onChange(e.target.value as SecondClick)}>
      {Object.entries(SECOND_CLICK_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  )

  return (
    <>
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Clicking a sound that's already playing</h3>
        <p className="-mt-2 text-xs text-slate-500">
          The first click always plays. These defaults apply to every tile set to “Default”; a tile can override them in its editor.
        </p>
        <div className="grid grid-cols-2 gap-4">
          <label>
            <span className={label}>Short sounds</span>
            {secondClickSelect(clicks.shortSecondClick, (v) => set({ shortSecondClick: v }))}
          </label>
          <label>
            <span className={label}>Long sounds ({LONG_SOUND_SEC} s or more)</span>
            {secondClickSelect(clicks.longSecondClick, (v) => set({ longSecondClick: v }))}
          </label>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">Clicking with a modifier</h3>
        {(Object.keys(MODIFIER_LABELS) as (keyof ClickSettings['modifiers'])[]).map((key) => (
          <label key={key} className="grid grid-cols-[14rem_1fr] items-center gap-3">
            <span className="text-sm text-slate-200">{MODIFIER_LABELS[key]!}</span>
            <select className={field} value={clicks.modifiers[key]} onChange={(e) => setMod(key, e.target.value as ClickMode)}>
              {Object.entries(CLICK_MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        ))}
        <p className={hint}>
          Stop and Fade out only affect a sound that's playing. Stop, Fade out, Preview and Edit don't fire a tile's lights, outlets or
          Spotify. Hotkeys, the tablet and Companion always act as a normal click.
        </p>
      </section>
    </>
  )
}

// ---- Remote ------------------------------------------------------------------

function RemoteTab({ state, api }: { state: AppState; api: DesktopApi }) {
  const { remote } = state.settings
  const [port, setPort] = useState(String(remote.port))
  const [password, setPassword] = useState(remote.password)

  const savePort = (): void => {
    const n = Number(port)
    if (Number.isInteger(n) && n >= 1024 && n <= 65535 && n !== remote.port) void api.updateSettings({ remote: { ...remote, port: n } })
    else setPort(String(remote.port))
  }
  const savePassword = (): void => {
    if (password !== remote.password) void api.updateSettings({ remote: { ...remote, password } })
  }
  const keyParam = remote.password ? `?key=${encodeURIComponent(remote.password)}` : ''

  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={remote.enabled}
          onChange={(e) => void api.updateSettings({ remote: { ...remote, enabled: e.target.checked } })}
          className="accent-sky-400"
        />
        Allow control from tablets and Companion on this network
      </label>
      <div className="grid grid-cols-2 gap-4">
        <section>
          <span className={label}>Password</span>
          <input
            className={field}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={savePassword}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          <p className={hint}>Leave blank for no password. Changing it signs out connected tablets.</p>
        </section>
        <section>
          <span className={label}>Port</span>
          <input className={field} value={port} onChange={(e) => setPort(e.target.value)} onBlur={savePort} />
        </section>
      </div>
      {remote.enabled && state.remoteUrls.length > 0 && (
        <div className="rounded-md bg-slate-900 p-3 text-sm">
          <p className="text-slate-400">Open on the tablet, then enter the password:</p>
          {state.remoteUrls.map((u) => <p key={u} className="select-all font-mono text-sky-300">{u}</p>)}
          <p className="mt-3 text-slate-400">Companion (Generic HTTP, GET):</p>
          <p className="select-all break-all font-mono text-xs text-sky-300">{state.remoteUrls[0]}/api/trigger/&lt;tile id&gt;{keyParam}</p>
          <p className="select-all break-all font-mono text-xs text-sky-300">{state.remoteUrls[0]}/api/fade-all{keyParam}</p>
          <p className="select-all break-all font-mono text-xs text-sky-300">{state.remoteUrls[0]}/api/stop-all{keyParam}</p>
          <p className="mt-1 text-xs text-slate-500">
            Tile ids: <span className="select-all font-mono">{state.remoteUrls[0]}/api/state{keyParam}</span>
          </p>
        </div>
      )}
    </>
  )
}

// ---- Device lists ----------------------------------------------------------

interface TabProps {
  integrations: IntegrationSettings
  set: (patch: Partial<IntegrationSettings>) => void
  api: DesktopApi
}

function TestButton({ run }: { run: () => Promise<string | null> }) {
  const [result, setResult] = useState<string | null>(null)
  return (
    <span className="flex items-center gap-2">
      <button
        onClick={async () => {
          setResult('…')
          setResult((await run()) ?? 'OK')
        }}
        className="rounded px-2 py-1 text-xs text-sky-300 hover:bg-slate-800"
      >
        Test
      </button>
      {result && <span className={`text-xs ${result === 'OK' ? 'text-emerald-400' : result === '…' ? 'text-slate-400' : 'text-red-400'}`}>{result}</span>}
    </span>
  )
}

function LightingTab({ integrations, set, api }: TabProps) {
  const { dmx, wled, soundSync, flashSafe } = integrations
  const setSafe = (patch: Partial<IntegrationSettings['flashSafe']>): void => set({ flashSafe: { ...flashSafe, ...patch } })
  const setSync = (patch: Partial<IntegrationSettings['soundSync']>): void => set({ soundSync: { ...soundSync, ...patch } })
  const setDmx = (patch: Partial<IntegrationSettings['dmx']>): void => set({ dmx: { ...dmx, ...patch } })
  const setWled = (list: WledDevice[]): void => set({ wled: list })
  const update = (id: string, patch: Partial<WledDevice>): void => setWled(wled.map((d) => (d.id === id ? { ...d, ...patch } : d)))
  const pixelStatus = usePixelStatus(api)

  return (
    <>
      <section className={`flex flex-col gap-3 rounded-lg border p-3 ${flashSafe.enabled ? 'border-amber-500 bg-amber-950/30' : 'border-slate-800'}`}>
        <h3 className="text-sm font-semibold">🛡 Flash-safe mode (for light-sensitive people)</h3>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={flashSafe.enabled} onChange={(e) => setSafe({ enabled: e.target.checked })} className="accent-amber-400" />
          No flashing or sudden light changes
        </label>
        <div className="w-60">
          <span className={label}>Fastest change (full off ↔ full on)</span>
          <select className={field} value={flashSafe.rampMs} onChange={(e) => setSafe({ rampMs: Number(e.target.value) })}>
            <option value={1000}>1 second</option>
            <option value={2000}>2 seconds</option>
            <option value={3000}>3 seconds</option>
          </select>
        </div>
        <p className={hint}>
          When on, every DMX light fades instead of jumping, whatever asks for the change (faders, scenes, cues, music mode), and strobe
          channels stay at 0. Music mode swells instead of flashing, and color steps come at most every 2 seconds. WLED changes fade too,
          WLED Sound Sync sends smoothed levels with no beats, and strobing WLED effects (Strobe, Blink, Lightning…) in tile actions become
          solid color. WLED presets and the effect running on the strip itself can't be checked, so pick calm ones (Solid, Breathe, Colorloop).
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">💡 DMX</h3>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={dmx.enabled} onChange={(e) => setDmx({ enabled: e.target.checked })} className="accent-sky-400" />
          Send DMX over the network
        </label>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <span className={label}>Protocol</span>
            <select className={field} value={dmx.protocol} onChange={(e) => setDmx({ protocol: e.target.value as 'artnet' | 'sacn' })}>
              <option value="artnet">Art-Net</option>
              <option value="sacn">sACN (E1.31)</option>
            </select>
          </div>
          <div>
            <span className={label}>Universe</span>
            <NumberInput className={field} min={dmx.protocol === 'sacn' ? 1 : 0} max={dmx.protocol === 'sacn' ? 63999 : 32767} value={dmx.universe} onCommit={(universe) => setDmx({ universe })} />
          </div>
          <div>
            <span className={label}>Target IP</span>
            <TextInput className={field} value={dmx.host} placeholder={dmx.protocol === 'artnet' ? 'broadcast' : 'multicast'} onCommit={(host) => setDmx({ host: host.trim() })} />
          </div>
        </div>
        <p className={hint}>
          Works with Art-Net or sACN nodes, and with USB interfaces that come with a network bridge (e.g. QLC+). Leave the IP blank to
          broadcast (Art-Net) or multicast (sACN), or enter the node's IP. Art-Net universe 0 is often shown as “1” on nodes.
        </p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">Test:</span>
          <TestButton run={() => api.testAction({ type: 'dmx', channels: range(1, 512, 255), fadeMs: 300 })} />
          <span className="text-xs text-slate-500">all channels full</span>
          <TestButton run={() => api.testAction({ type: 'dmx', channels: range(1, 512, 0), fadeMs: 300 })} />
          <span className="text-xs text-slate-500">blackout</span>
        </div>
        <p className={hint}>
          {(dmx.fixtures ?? []).length
            ? `${dmx.fixtures.length} light${dmx.fixtures.length === 1 ? '' : 's'} set up. `
            : 'No lights set up yet. '}
          Add your lights and move them live with 💡 Lights in the top bar, then save looks as scenes.
        </p>
      </section>

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">🌈 WLED</h3>
        {wled.map((d) => (
          <div key={d.id} className="flex flex-col gap-2 rounded-lg border border-slate-800 p-3">
            <div className="grid grid-cols-[1fr_1fr_auto_auto] items-center gap-2">
              <TextInput className={field} value={d.name} placeholder="Name" onCommit={(name) => update(d.id, { name })} aria-label="Name" />
              <TextInput className={field} value={d.host} placeholder="IP, e.g. 192.168.1.50" onCommit={(host) => update(d.id, { host: host.trim() })} aria-label="IP address" />
              <TestButton
                run={() =>
                  api.testAction({ type: 'wled', deviceId: d.id, mode: 'toggle', preset: 1, color: '#ffffff', brightness: 255, effect: 0, fadeMs: 0 })
                }
              />
              <button onClick={() => setWled(wled.filter((x) => x.id !== d.id))} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Remove">✕</button>
            </div>
            <PixelLayoutRow device={d} status={pixelStatus[d.id]} simulate={integrations.pixels.simulate} onChange={(pixels) => update(d.id, { pixels })} />
          </div>
        ))}
        <button onClick={() => setWled([...wled, { id: crypto.randomUUID(), name: `WLED ${wled.length + 1}`, host: '' }])} className={`${smallBtn} self-start`}>
          + Add WLED device
        </button>
        <p className={hint}>
          Test toggles the light on or off. <b>Pixels</b> lets Control Center draw on a device itself (🟪 Pixels in 💡 Lights): on that WLED, turn on
          Config → Sync Interfaces → Realtime → <b>Receive UDP realtime</b> and keep <b>Respect LED Maps</b> on, so a wall's own 2D setup handles
          its wiring. When Control Center stops drawing, the device goes back to its own presets and effects.
        </p>
      </section>

      <section className="flex flex-col gap-3 border-t border-slate-800 pt-5">
        <h3 className="text-sm font-semibold">🎵 Music sync for WLED</h3>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={soundSync.enabled} onChange={(e) => setSync({ enabled: e.target.checked })} className="accent-sky-400" />
          Send the music to WLED's audio-reactive effects
        </label>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <span className={label}>Target IP</span>
            <TextInput className={field} value={soundSync.host} placeholder="all (multicast)" onCommit={(host) => setSync({ host: host.trim() })} />
          </div>
          <div>
            <span className={label}>Port</span>
            <NumberInput className={field} min={1} max={65535} value={soundSync.port} onCommit={(port) => setSync({ port })} />
          </div>
          <div>
            <span className={label}>Sensitivity · {soundSync.gain.toFixed(1)}×</span>
            <input type="range" min={0.3} max={3} step={0.1} value={soundSync.gain} onChange={(e) => setSync({ gain: Number(e.target.value) })} className="mt-2 w-full accent-sky-400" />
          </div>
        </div>
        <p className={hint}>
          Control Center analyses the sound it's playing (before the master volume) and sends it as WLED “UDP Sound Sync”, so strips
          react to the actual track with no microphone. On each WLED: Config → Usermods → AudioReactive → Sync: <b>Receive</b>, port
          11988. Then pick a music effect (GEQ, Gravimeter, Waterfall, Puddles…). Leave the IP blank to reach every strip at once.
        </p>
      </section>
    </>
  )
}

/** A WLED device's pixel layout: off, a strip or a matrix, plus its size and brightness limit. */
function PixelLayoutRow({ device, status, simulate, onChange }: { device: WledDevice; status?: PixelStatus; simulate: boolean; onChange: (p: PixelLayout | undefined) => void }) {
  const p = device.pixels
  const set = (patch: Partial<PixelLayout>): void => onChange({ ...(p ?? DEFAULT_PIXEL_LAYOUT), ...patch })
  const s = pixelStatusText(device, status, simulate)
  // WLED's own numbers, offered when they differ from what's set here.
  const fromWled: Partial<PixelLayout> | null =
    !p || !status?.reachable
      ? null
      : p.kind === 'matrix' && status.matrix
        ? status.matrix.w !== p.width || status.matrix.h !== p.height
          ? { width: status.matrix.w, height: status.matrix.h }
          : null
        : p.kind === 'strip' && status.ledCount !== undefined && status.ledCount !== p.width
          ? { width: status.ledCount }
          : null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <span className="text-slate-300">Pixels</span>
      <div className="flex gap-1" role="radiogroup" aria-label={`Pixels on ${device.name}`}>
        {(
          [
            [null, 'Off'],
            ['strip', 'Strip'],
            ['matrix', 'Matrix']
          ] as const
        ).map(([kind, text]) => (
          <button
            key={text}
            role="radio"
            aria-checked={(p?.kind ?? null) === kind}
            onClick={() => onChange(kind === null ? undefined : { ...DEFAULT_PIXEL_LAYOUT, ...p, kind, ...(kind === 'matrix' && p?.kind !== 'matrix' ? { width: 32, height: 16 } : {}) })}
            className={`rounded-md px-2.5 py-1 text-xs ${(p?.kind ?? null) === kind ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
          >
            {text}
          </button>
        ))}
      </div>
      {p && (
        <>
          <span className="flex items-center gap-1.5">
            <NumberInput className={`${field} w-16`} min={1} max={4096} value={p.width} onCommit={(width) => set({ width })} aria-label={p.kind === 'strip' ? 'Number of LEDs' : 'Columns'} />
            {p.kind === 'matrix' ? (
              <>
                ×
                <NumberInput className={`${field} w-14`} min={1} max={256} value={p.height} onCommit={(height) => set({ height })} aria-label="Rows" />
              </>
            ) : (
              <span className="text-xs text-slate-400">LEDs</span>
            )}
          </span>
          {p.kind === 'strip' && (
            <label className="flex items-center gap-1.5 text-xs" title="How the preview draws it: standing up with the first LED at the bottom, or lying across from the left">
              <input type="checkbox" checked={p.upright} onChange={(e) => set({ upright: e.target.checked })} className="accent-sky-400" />
              Standing up
            </label>
          )}
          <label className="flex items-center gap-1.5 text-xs" title="Nothing Control Center sends is brighter than this">
            Max brightness
            <input type="range" min={10} max={100} step={5} value={p.maxBrightness} onChange={(e) => set({ maxBrightness: Number(e.target.value) })} className="w-20 accent-sky-400" />
            <span className="w-8 tabular-nums text-slate-400">{p.maxBrightness}%</span>
          </label>
          {fromWled && (
            <button onClick={() => set(fromWled)} className="rounded-md px-2 py-0.5 text-xs text-sky-300 ring-1 ring-inset ring-sky-700 hover:bg-slate-800">
              Use WLED's size ({fromWled.height ? `${fromWled.width} × ${fromWled.height}` : `${fromWled.width} LEDs`})
            </button>
          )}
          <span className={`text-xs ${s.tone === 'ok' ? 'text-emerald-400' : s.tone === 'bad' ? 'text-red-400' : s.tone === 'warn' ? 'text-amber-300' : 'text-slate-400'}`}>{s.text}</span>
        </>
      )}
    </div>
  )
}

function OutletsTab({ integrations, set, api }: TabProps) {
  const outlets = integrations.outlets
  const setOutlets = (list: OutletDevice[]): void => set({ outlets: list })
  const update = (id: string, patch: Partial<OutletDevice>): void => setOutlets(outlets.map((d) => (d.id === id ? { ...d, ...patch } : d)))

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">🔌 Smart outlets</h3>
      {outlets.map((d) => (
        <div key={d.id} className="flex flex-col gap-2 rounded-lg border border-slate-800 p-3">
          <div className="grid grid-cols-2 gap-2">
            <TextInput className={field} value={d.name} placeholder="Name" onCommit={(name) => update(d.id, { name })} aria-label="Name" />
            <TextInput className={field} value={d.host} placeholder="IP address" onCommit={(host) => update(d.id, { host: host.trim() })} aria-label="IP address" />
          </div>
          <div className="grid grid-cols-[1fr_6rem_auto_auto] items-center gap-2">
            <select className={field} value={d.kind} onChange={(e) => update(d.id, { kind: e.target.value as OutletKind })} aria-label="Type">
              {Object.entries(OUTLET_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <NumberInput className={field} min={0} max={15} value={d.channel} onCommit={(channel) => update(d.id, { channel })} aria-label="Relay or outlet number" title="Relay / outlet number, starting at 0" />
            <TestButton run={() => api.testAction({ type: 'outlet', deviceId: d.id, state: 'toggle' })} />
            <button onClick={() => setOutlets(outlets.filter((x) => x.id !== d.id))} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Remove">✕</button>
          </div>
        </div>
      ))}
      <button
        onClick={() => setOutlets([...outlets, { id: crypto.randomUUID(), name: `Outlet ${outlets.length + 1}`, host: '', kind: 'shelly-gen2', channel: 0 }])}
        className={`${smallBtn} self-start`}
      >
        + Add outlet
      </button>
      <p className={hint}>
        Talks to each device directly on the local network, with no cloud account. Sonoff plugs need DIY / LAN mode turned on (or
        Tasmota flashed, then pick Tasmota); for a multi-channel Sonoff, the number is the channel. The number is the relay or outlet, starting at 0 (for
        single plugs, leave it at 0). Kasa plugs on the newest firmware (KLAP) aren't supported yet. Test toggles the outlet.
      </p>
    </section>
  )
}

function SpotifyTab({ state, set, api }: { state: AppState; set: TabProps['set']; api: DesktopApi }) {
  const spotify = state.settings.integrations.spotify
  const [devices, setDevices] = useState<SpotifyDeviceInfo[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadDevices = async (): Promise<void> => {
    const r = await api.spotifyDevices()
    if (r.error) setMessage(r.error)
    else setDevices(r.devices ?? [])
  }

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-sm font-semibold">🟢 Spotify</h3>
      <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-400">
        <li>
          At <span className="font-mono text-slate-300">developer.spotify.com/dashboard</span>, create an app and select “Web API”.
        </li>
        <li>
          Add this Redirect URI exactly: <span className="select-all font-mono text-sky-300">{SPOTIFY_REDIRECT_URI}</span>
        </li>
        <li>Paste the app's Client ID below and click Connect. The account needs Spotify Premium.</li>
      </ol>
      <div>
        <span className={label}>Client ID</span>
        <TextInput className={field} value={spotify.clientId} onCommit={(clientId) => set({ spotify: { ...spotify, clientId: clientId.trim() } })} />
      </div>
      <div className="flex items-center gap-3">
        {state.spotify.connected ? (
          <>
            <span className="text-sm text-emerald-400">Connected{state.spotify.user ? ` as ${state.spotify.user}` : ''}</span>
            <button onClick={() => void api.spotifyDisconnect()} className={smallBtn}>Disconnect</button>
          </>
        ) : (
          <button
            disabled={busy || !spotify.clientId}
            onClick={async () => {
              setBusy(true)
              setMessage('Finish signing in in your browser…')
              const err = await api.spotifyConnect()
              setMessage(err)
              setBusy(false)
            }}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            Connect Spotify
          </button>
        )}
      </div>
      {message && <p className="text-xs text-amber-400">{message}</p>}

      {state.spotify.connected && (
        <div>
          <span className={label}>Play on</span>
          <div className="flex gap-2">
            <select
              className={field}
              value={spotify.deviceId}
              onFocus={() => devices === null && void loadDevices()}
              onChange={(e) => set({ spotify: { ...spotify, deviceId: e.target.value } })}
            >
              <option value="">Whichever device is active</option>
              {spotify.deviceId && !devices?.some((d) => d.id === spotify.deviceId) && (
                <option value={spotify.deviceId}>Saved device</option>
              )}
              {devices?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.type}){d.is_active ? ' · active' : ''}
                </option>
              ))}
            </select>
            <button onClick={() => void loadDevices()} className={smallBtn}>Refresh</button>
          </div>
          <p className={hint}>
            Spotify plays on a Spotify Connect device, such as the Spotify app on a laptop or phone, or a speaker. Devices only show up
            while Spotify is open on them.
          </p>
        </div>
      )}
    </section>
  )
}

function range(from: number, to: number, value: number): { channel: number; value: number }[] {
  return Array.from({ length: to - from + 1 }, (_, i) => ({ channel: from + i, value }))
}
