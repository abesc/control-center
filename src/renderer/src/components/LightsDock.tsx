import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type AppState,
  type Fixture,
  type FixtureChannel,
  type MusicLightsSettings,
  type MusicStyle,
  DEFAULT_MUSIC_PALETTE,
  FIXTURE_CHANNEL_LABELS,
  MUSIC_STYLE_LABELS,
  FIXTURE_CHANNEL_SHORT,
  FIXTURE_PRESETS,
  colorChannels,
  fixtureEnd,
  fixturePresetName
} from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import { NumberInput, TextInput } from './Field'
import { PixelsPanel } from './PixelsPanel'
import { LyricsPanel } from './LyricsPanel'
import { EffectsPanel } from './EffectsPanel'
import { WallPanel } from './WallPanel'
import type { PixelControl } from '@/lib/pixels/engine'

type LightsView = 'faders' | 'pixels' | 'effects' | 'lyrics' | 'wall'

type Change = { channel: number; value: number }

const POLL_MS = 150
/** After a fader moves, ignore polled values for it this long, so it doesn't jump back. */
const TOUCH_HOLD_MS = 600

const SWATCHES: { name: string; hex: string }[] = [
  { name: 'Red', hex: '#ff0000' },
  { name: 'Orange', hex: '#ff6000' },
  { name: 'Yellow', hex: '#ffc800' },
  { name: 'Green', hex: '#00ff00' },
  { name: 'Cyan', hex: '#00ffff' },
  { name: 'Blue', hex: '#0000ff' },
  { name: 'Purple', hex: '#8000ff' },
  { name: 'Pink', hex: '#ff0080' },
  { name: 'Warm white', hex: '#ffb070' },
  { name: 'White', hex: '#ffffff' }
]

const FADER_COLOR: Record<FixtureChannel, string> = {
  dimmer: '#e2e8f0',
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
  white: '#f8fafc',
  amber: '#f59e0b',
  uv: '#a855f7',
  strobe: '#94a3b8',
  other: '#94a3b8'
}

const COLOR_ROLES: FixtureChannel[] = ['red', 'green', 'blue', 'white', 'amber']
const isColorFixture = (f: Fixture): boolean => f.channels.some((c) => c === 'red' || c === 'green' || c === 'blue')

interface Props {
  state: AppState
  api: DesktopApi
  onClose: () => void
  pixels: PixelControl
  /** Shown in its own window (lights.html) rather than docked under the board. */
  windowed?: boolean
}

/**
 * Live DMX faders: one strip per light, laid out like a console. Set a look
 * by eye, then save it as a scene.
 */
export function LightsDock({ state, api, onClose, pixels, windowed = false }: Props) {
  // DMX faders or the pixel preview; remembered on this computer.
  const [view, setViewState] = useState<LightsView>(() => {
    try {
      const v = localStorage.getItem('cc-lights-view')
      return v === 'pixels' || v === 'effects' || v === 'lyrics' || v === 'wall' ? v : 'faders'
    } catch {
      return 'faders'
    }
  })
  const setView = (v: LightsView): void => {
    setViewState(v)
    try {
      localStorage.setItem('cc-lights-view', v)
    } catch {
      /* not remembered */
    }
  }
  const faders = view === 'faders'
  const dmx = state.settings.integrations.dmx
  const fixtures = dmx.fixtures ?? []
  const [setup, setSetup] = useState(fixtures.length === 0)
  const [values, setValues] = useState<number[]>(() => new Array(512).fill(0))
  /** What actually goes out (music mode included), for the color dots. */
  const [output, setOutput] = useState<number[]>(() => new Array(512).fill(0))
  const touched = useRef(new Map<number, number>())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const music = state.settings.integrations.music
  const [musicPanel, setMusicPanel] = useState(false)
  const setMusic = (patch: Partial<MusicLightsSettings>): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, music: { ...music, ...patch } } })
  // Lights that no longer exist drop out of music mode.
  const musicIds = music.fixtureIds.filter((id) => fixtures.some((f) => f.id === id))
  const toggleMusic = (): void => {
    if (music.enabled) return setMusic({ enabled: false })
    // First time: the selected lights, or every light.
    const ids = musicIds.length ? musicIds : selected.size ? [...selected] : fixtures.map((f) => f.id)
    setMusic({ enabled: true, fixtureIds: ids })
  }
  const toggleMusicFixture = (id: string): void =>
    setMusic({ fixtureIds: musicIds.includes(id) ? musicIds.filter((x) => x !== id) : [...musicIds, id] })

  // Follow the real output, so scenes, tiles and cues show up on the faders.
  useEffect(() => {
    let stop = false
    const poll = async (): Promise<void> => {
      const { base: live, out } = await api.dmxValues()
      if (stop) return
      setOutput(out)
      const now = Date.now()
      setValues((prev) => live.map((v, i) => (now - (touched.current.get(i) ?? 0) < TOUCH_HOLD_MS ? prev[i] : v)))
    }
    void poll()
    const id = setInterval(() => void poll(), POLL_MS)
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [api])

  const send = useCallback(
    (changes: Change[]) => {
      if (!changes.length) return
      const now = Date.now()
      for (const c of changes) touched.current.set(c.channel - 1, now)
      setValues((prev) => {
        const next = [...prev]
        for (const c of changes) next[c.channel - 1] = c.value
        return next
      })
      api.setDmxLive(changes)
    },
    [api]
  )

  /** Fixtures a toolbar action applies to: the selection, or every light. */
  const targets = selected.size ? fixtures.filter((f) => selected.has(f.id)) : fixtures

  /** Moving a fader on a selected light moves the same channel on every selected light. */
  const moveFader = (f: Fixture, index: number, value: number): void => {
    const role = f.channels[index]
    const group = selected.has(f.id) ? fixtures.filter((x) => selected.has(x.id)) : [f]
    const changes: Change[] = []
    for (const x of group) {
      if (x.id === f.id) changes.push({ channel: x.address + index, value })
      // 'Other' channels mean different things per light, so they only link by position.
      else if (role === 'other') x.channels[index] === 'other' && changes.push({ channel: x.address + index, value })
      else x.channels.forEach((r, i) => r === role && changes.push({ channel: x.address + i, value }))
    }
    send(changes)
  }

  const applyColor = (hex: string): void => {
    const changes: Change[] = []
    for (const f of targets) {
      if (!isColorFixture(f) && !f.channels.includes('white')) continue
      changes.push(...colorChannels(f, hex))
      // A color does nothing with the dimmer at zero, so bring it up.
      const d = f.channels.indexOf('dimmer')
      if (d >= 0 && values[f.address + d - 1] === 0) changes.push({ channel: f.address + d, value: 255 })
    }
    send(changes)
  }

  const full = (): void => {
    const changes: Change[] = []
    for (const f of targets) {
      const d = f.channels.indexOf('dimmer')
      if (d >= 0) changes.push({ channel: f.address + d, value: 255 })
      // Color lights go white, unless they have a dimmer and a color already set.
      const colorDark = f.channels.every((c, i) => !COLOR_ROLES.includes(c) || values[f.address + i - 1] === 0)
      if ((d < 0 || colorDark) && (isColorFixture(f) || f.channels.includes('white'))) changes.push(...colorChannels(f, '#ffffff'))
    }
    send(changes)
  }

  const out = (list: Fixture[]): void =>
    send(list.flatMap((f) => f.channels.map((_, i) => ({ channel: f.address + i, value: 0 }))))

  const toggleSelect = (id: string): void =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <section className={`flex flex-col bg-slate-950 ${windowed ? 'h-full' : 'max-h-[48vh] shrink-0 border-t border-slate-800'}`} aria-label="Lights">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2">
        <div className="mr-2 flex rounded-md bg-slate-900 p-0.5 text-sm" role="tablist" aria-label="Lights view">
          {(
            [
              ['faders', '💡 Faders'],
              ['pixels', '🟪 Pixels'],
              ['effects', '✨ Effects'],
              ['lyrics', '🎤 Lyrics'],
              ['wall', '🪧 Wall']
            ] as const
          ).map(([v, text]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded px-2.5 py-0.5 font-semibold ${view === v ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {text}
            </button>
          ))}
        </div>
        {faders && !setup && fixtures.length > 0 && (
          <>
            <div className="flex items-center gap-1" role="group" aria-label="Colors">
              {SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  onClick={() => applyColor(s.hex)}
                  className="h-6 w-6 rounded-md ring-1 ring-slate-700 hover:scale-110"
                  style={{ backgroundColor: s.hex }}
                  title={`${s.name} on ${selected.size ? 'the selected lights' : 'all color lights'}`}
                  aria-label={s.name}
                />
              ))}
              <input
                type="color"
                onChange={(e) => applyColor(e.target.value)}
                className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
                title="Pick any color"
                aria-label="Pick any color"
              />
            </div>
            <button onClick={full} className="rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700" title="Full on">Full</button>
            <button onClick={() => out(targets)} className="rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700" title="Turn off">Out</button>
            <span className="text-xs text-slate-500">
              {selected.size ? `${selected.size} selected` : 'All lights'}
              {selected.size > 0 && (
                <button onClick={() => setSelected(new Set())} className="ml-1 text-sky-400 hover:underline">clear</button>
              )}
            </span>
            <SaveScene api={api} sceneCount={state.scenes.length} />
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() =>
              void api.updateSettings({
                integrations: { ...state.settings.integrations, flashSafe: { ...state.settings.integrations.flashSafe, enabled: !state.settings.integrations.flashSafe.enabled } }
              })
            }
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ${state.settings.integrations.flashSafe.enabled ? 'bg-amber-500 text-black hover:bg-amber-400' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            title="Flash-safe mode: no flashing or sudden changes (Settings → Lighting)"
            aria-pressed={state.settings.integrations.flashSafe.enabled}
          >
            🛡 Flash-safe{state.settings.integrations.flashSafe.enabled ? ' on' : ''}
          </button>
          {faders && !setup && fixtures.length > 0 && (
            <div className="flex">
              <button
                onClick={toggleMusic}
                className={`rounded-l-md px-2.5 py-1 text-xs font-semibold ${music.enabled ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'bg-slate-800 hover:bg-slate-700'}`}
                title={music.enabled ? 'Music mode is on: click to stop' : 'Lights follow the music'}
                aria-pressed={music.enabled}
              >
                🎵 Music{music.enabled ? ' on' : ''}
              </button>
              <button
                onClick={() => setMusicPanel((x) => !x)}
                className={`rounded-r-md border-l border-slate-950 px-2 py-1 text-xs ${musicPanel ? 'bg-sky-600 text-white' : music.enabled ? 'bg-emerald-700 text-white hover:bg-emerald-600' : 'bg-slate-800 hover:bg-slate-700'}`}
                title="Music mode settings"
                aria-label="Music mode settings"
                aria-expanded={musicPanel}
              >
                ▾
              </button>
            </div>
          )}
          {faders && !setup && fixtures.length > 0 && (
            <button
              onClick={() => {
                if (music.enabled) setMusic({ enabled: false })
                out(fixtures)
              }}
              className="rounded-md bg-red-900/70 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-800"
              title="Every light to zero (and music mode off)"
            >
              Blackout
            </button>
          )}
          {faders && (
            <button
              onClick={() => setSetup((x) => !x)}
              className={`rounded-md px-3 py-1 text-xs ${setup ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
            >
              {setup ? 'Done' : 'Set up lights'}
            </button>
          )}
          <button
            onClick={() => void (windowed ? api.dockLights() : api.openLightsWindow())}
            className="rounded-md bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700"
            title={windowed ? 'Put Lights back under the board in the main window' : 'Open Lights in its own window, e.g. on a second screen'}
          >
            {windowed ? '↙ Back to main window' : '⧉ Pop out'}
          </button>
          <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Close Lights" title="Close Lights">✕</button>
        </div>
      </div>

      {faders && !dmx.enabled && (
        <p className="mx-4 mt-2 rounded-md bg-amber-950/60 px-3 py-1.5 text-xs text-amber-200">
          DMX output is off, so the lights won’t follow these faders. Turn it on in Settings → Lighting.
        </p>
      )}

      {faders && !setup && musicPanel && fixtures.length > 0 && <MusicPanel music={music} count={musicIds.length} onChange={setMusic} />}

      {view === 'lyrics' ? (
        <LyricsPanel state={state} api={api} engine={pixels} fill={windowed} />
      ) : view === 'wall' ? (
        <WallPanel state={state} api={api} engine={pixels} fill={windowed} />
      ) : view === 'effects' ? (
        <EffectsPanel state={state} api={api} engine={pixels} fill={windowed} />
      ) : !faders ? (
        <PixelsPanel state={state} api={api} engine={pixels} fill={windowed} />
      ) : setup ? (
        <FixtureSetup api={api} state={state} />
      ) : (
        <div className="flex min-h-0 gap-3 overflow-x-auto overflow-y-hidden px-4 py-3">
          {fixtures.map((f) => (
            <FixtureStrip
              key={f.id}
              fixture={f}
              values={values}
              output={output}
              selected={selected.has(f.id)}
              onSelect={() => toggleSelect(f.id)}
              music={musicIds.includes(f.id)}
              musicLive={music.enabled}
              onMusic={() => toggleMusicFixture(f.id)}
              onMove={(i, v) => moveFader(f, i, v)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function FixtureStrip({
  fixture: f,
  values,
  output,
  selected,
  onSelect,
  onMove,
  music,
  musicLive,
  onMusic
}: {
  fixture: Fixture
  values: number[]
  output: number[]
  selected: boolean
  onSelect: () => void
  onMove: (index: number, value: number) => void
  /** Follows the music when music mode is on. */
  music: boolean
  musicLive: boolean
  onMusic: () => void
}) {
  const v = (i: number): number => values[f.address + i - 1] ?? 0
  // A preview of what the light is doing.
  const preview = useMemo(() => {
    const get = (role: FixtureChannel): number | null => {
      const i = f.channels.indexOf(role)
      return i < 0 ? null : (output[f.address + i - 1] ?? 0)
    }
    const dim = (get('dimmer') ?? 255) / 255
    if (!isColorFixture(f)) {
      const level = Math.round(255 * dim * ((get('white') ?? 255) / 255))
      return `rgb(${level},${Math.round(level * 0.9)},${Math.round(level * 0.75)})`
    }
    const w = get('white') ?? 0
    const ch = (c: number | null): number => Math.min(255, Math.round(((c ?? 0) + w) * dim))
    return `rgb(${ch(get('red'))},${ch(get('green'))},${ch(get('blue'))})`
  }, [f, output])

  return (
    <div className={`flex shrink-0 flex-col rounded-lg border p-2 ${selected ? 'border-sky-400 bg-sky-950/40' : 'border-slate-800 bg-slate-900/50'}`}>
      <div className="mb-2 flex items-center gap-1">
        <button onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={selected ? 'Deselect' : 'Select (faders and colors then move every selected light)'}>
          <span className="h-4 w-4 shrink-0 rounded-full ring-1 ring-slate-600" style={{ backgroundColor: preview }} />
          <span className="max-w-[9rem] truncate text-xs font-medium text-slate-100">{f.name}</span>
          <span className="text-[10px] text-slate-500">{f.address}</span>
        </button>
        <button
          onClick={onMusic}
          className={`shrink-0 rounded px-1 text-xs ${music ? (musicLive ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-100') : 'text-slate-600 hover:bg-slate-800 hover:text-slate-300'}`}
          title={music ? 'Follows the music (click to leave it out)' : 'Leave out of music mode (click to include)'}
          aria-label={`${f.name} follows the music`}
          aria-pressed={music}
        >
          ♪
        </button>
      </div>
      <div className="flex gap-1">
        {f.channels.map((role, i) => (
          <label key={i} className="flex w-8 flex-col items-center gap-1" title={`${FIXTURE_CHANNEL_LABELS[role]} · channel ${f.address + i}`}>
            <span className="text-[10px] tabular-nums text-slate-400">{v(i)}</span>
            <input
              type="range"
              min={0}
              max={255}
              value={v(i)}
              onChange={(e) => onMove(i, Number(e.target.value))}
              onDoubleClick={() => onMove(i, v(i) > 0 ? 0 : 255)}
              className="h-32 w-6 cursor-pointer"
              style={{ writingMode: 'vertical-lr', direction: 'rtl', accentColor: FADER_COLOR[role] }}
              aria-label={`${f.name} ${FIXTURE_CHANNEL_LABELS[role]}`}
            />
            <span className="text-[10px] font-semibold" style={{ color: FADER_COLOR[role] }}>{FIXTURE_CHANNEL_SHORT[role]}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

function MusicPanel({ music, count, onChange }: { music: MusicLightsSettings; count: number; onChange: (patch: Partial<MusicLightsSettings>) => void }) {
  const lab = 'mb-1 block text-[10px] font-medium uppercase tracking-wide text-slate-400'
  const sel = 'w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100'
  const palette = music.palette.length ? music.palette : DEFAULT_MUSIC_PALETTE
  const usesPalette = music.style === 'step' || music.style === 'follow' || music.style === 'pulse'
  return (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-b border-slate-800 bg-slate-900/40 px-4 py-3">
      <div className="w-56">
        <span className={lab}>Style</span>
        <select className={sel} value={music.style} onChange={(e) => onChange({ style: e.target.value as MusicStyle })}>
          {Object.entries(MUSIC_STYLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="w-36">
        <span className={lab}>Brightness follows</span>
        <select className={sel} value={music.drive} onChange={(e) => onChange({ drive: e.target.value as MusicLightsSettings['drive'] })}>
          <option value="bass">Bass (kick drum)</option>
          <option value="volume">Overall volume</option>
        </select>
      </div>
      <div className="w-36">
        <span className={lab}>Lowest level · {music.floor}%</span>
        <input type="range" min={0} max={80} step={5} value={music.floor} onChange={(e) => onChange({ floor: Number(e.target.value) })} className="w-full accent-sky-400" />
      </div>
      <div className="w-36">
        <span className={lab}>Sensitivity · {music.sensitivity.toFixed(1)}×</span>
        <input type="range" min={0.3} max={3} step={0.1} value={music.sensitivity} onChange={(e) => onChange({ sensitivity: Number(e.target.value) })} className="w-full accent-sky-400" />
      </div>
      <div className="w-48">
        <span className={lab}>Sounds that drive the lights</span>
        <select className={sel} value={music.sounds} onChange={(e) => onChange({ sounds: e.target.value as MusicLightsSettings['sounds'] })}>
          <option value="all">All sounds</option>
          <option value="long">Songs only (30 s or longer)</option>
        </select>
      </div>
      {usesPalette && (
        <div>
          <span className={lab}>{music.style === 'step' ? 'Colors to step through' : 'Color for lights set to black'}</span>
          <div className="flex items-center gap-1">
            {(music.style === 'step' ? palette : palette.slice(0, 1)).map((hex, i) => (
              <span key={i} className="group relative">
                <input
                  type="color"
                  value={hex}
                  onChange={(e) => onChange({ palette: palette.map((p, j) => (j === i ? e.target.value : p)) })}
                  className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  aria-label={`Color ${i + 1}`}
                />
                {music.style === 'step' && palette.length > 1 && (
                  <button
                    onClick={() => onChange({ palette: palette.filter((_, j) => j !== i) })}
                    className="absolute -right-1 -top-1 hidden h-3.5 w-3.5 rounded-full bg-slate-700 text-[9px] leading-none text-white group-hover:block"
                    aria-label={`Remove color ${i + 1}`}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {music.style === 'step' && palette.length < 12 && (
              <button onClick={() => onChange({ palette: [...palette, '#ffffff'] })} className="rounded px-1.5 text-xs text-sky-300 hover:bg-slate-800" aria-label="Add a color">
                +
              </button>
            )}
          </div>
        </div>
      )}
      <p className="basis-full text-[11px] text-slate-500">
        {count ? `${count} light${count === 1 ? '' : 's'} follow the music` : 'No lights chosen'}: use the ♪ on each light to choose.
        {(music.style === 'follow' || music.style === 'pulse') && ' Set their colors with the swatches or faders as usual; the music drives the brightness.'}
        {' '}A sound's own setting (tile editor) can always or never drive the lights. WLED Sound Sync uses the same sounds.
      </p>
    </div>
  )
}

function SaveScene({ api, sceneCount }: { api: DesktopApi; sceneCount: number }) {
  const [name, setName] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const save = async (): Promise<void> => {
    const { actions, errors } = await api.captureScene()
    if (!actions.length) return setStatus(errors[0] ?? 'Nothing to save yet.')
    const label = name.trim() || `Scene ${sceneCount + 1}`
    const id = await api.createScene(label)
    await api.updateScene(id, { actions })
    setName('')
    setStatus(errors.length ? `Saved “${label}”, but: ${errors.join('; ')}` : `Saved “${label}”.`)
    setTimeout(() => setStatus(null), 4000)
  }
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Scene name"
        className="w-32 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
        aria-label="Scene name"
      />
      <button className="rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-600" title="Save the lights as they are now (WLED included) as a scene">
        Save as scene
      </button>
      {status && <span className="text-xs text-slate-400">{status}</span>}
    </form>
  )
}

// ---- setup ---------------------------------------------------------------------

function FixtureSetup({ api, state }: { api: DesktopApi; state: AppState }) {
  const dmx = state.settings.integrations.dmx
  const fixtures = dmx.fixtures ?? []
  const save = (next: Fixture[]): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, dmx: { ...dmx, fixtures: next } } })
  const update = (id: string, patch: Partial<Fixture>): void => save(fixtures.map((f) => (f.id === id ? { ...f, ...patch } : f)))

  const [preset, setPreset] = useState(2)
  const [count, setCount] = useState(1)
  const nextFree = fixtures.reduce((m, f) => Math.max(m, fixtureEnd(f) + 1), 1)

  const add = (): void => {
    const p = FIXTURE_PRESETS[preset]
    const base = p.name.replace(/ \(.*\)$/, '')
    const same = fixtures.filter((f) => f.name.startsWith(base)).length
    const added: Fixture[] = []
    let address = nextFree
    for (let n = 0; n < count && address + p.channels.length - 1 <= 512; n++) {
      added.push({ id: crypto.randomUUID(), name: `${base} ${same + n + 1}`, address, channels: [...p.channels] })
      address += p.channels.length
    }
    save([...fixtures, ...added])
  }

  // Lights whose channels overlap another light's, or run past 512.
  const problems = new Map<string, string>()
  for (const f of fixtures) {
    if (fixtureEnd(f) > 512) problems.set(f.id, 'runs past channel 512')
    const clash = fixtures.find((o) => o.id !== f.id && f.address <= fixtureEnd(o) && o.address <= fixtureEnd(f))
    if (clash) problems.set(f.id, `shares channels with ${clash.name}`)
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3">
      <div className="flex flex-wrap items-end gap-2 text-xs text-slate-400">
        <label className="flex flex-col gap-1">
          Type
          <select value={preset} onChange={(e) => setPreset(Number(e.target.value))} className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-100">
            {FIXTURE_PRESETS.map((p, i) => (
              <option key={p.name} value={i}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          How many
          <input type="number" min={1} max={64} value={count} onChange={(e) => setCount(Math.max(1, Math.min(64, Number(e.target.value) || 1)))} className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-100" />
        </label>
        <button onClick={add} className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">
          + Add {count > 1 ? `${count} lights` : 'light'} from channel {nextFree}
        </button>
        <p className="ml-2 max-w-md text-slate-500">
          Match each light’s mode and start address to what’s set on the light itself. Lights with more channels (strobe, modes): pick the closest type, then change its channels below.
        </p>
      </div>

      {fixtures.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="pb-1 font-medium">Name</th>
              <th className="pb-1 font-medium">Address</th>
              <th className="pb-1 font-medium">Channels</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {fixtures.map((f, idx) => (
              <tr key={f.id} className="border-t border-slate-800 align-top">
                <td className="py-1.5 pr-2">
                  <TextInput value={f.name} onCommit={(name) => update(f.id, { name })} className="w-40 rounded-md border border-slate-700 bg-slate-900 px-2 py-1" />
                </td>
                <td className="py-1.5 pr-2">
                  <NumberInput min={1} max={512} value={f.address} onCommit={(address) => update(f.id, { address })} className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1" />
                  <div className="mt-0.5 text-[10px] text-slate-500">to {fixtureEnd(f)}</div>
                </td>
                <td className="py-1.5 pr-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {f.channels.map((role, i) => (
                      <select
                        key={i}
                        value={role}
                        onChange={(e) => update(f.id, { channels: f.channels.map((c, j) => (j === i ? (e.target.value as FixtureChannel) : c)) })}
                        className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-xs"
                        title={`Channel ${f.address + i}`}
                        style={{ color: FADER_COLOR[role] }}
                      >
                        {Object.entries(FIXTURE_CHANNEL_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    ))}
                    <button onClick={() => update(f.id, { channels: [...f.channels, 'other'] })} className="rounded px-1.5 text-xs text-sky-300 hover:bg-slate-800" title="Add a channel">+</button>
                    {f.channels.length > 1 && (
                      <button onClick={() => update(f.id, { channels: f.channels.slice(0, -1) })} className="rounded px-1.5 text-xs text-slate-400 hover:bg-slate-800" title="Remove the last channel">−</button>
                    )}
                    <span className="text-[10px] text-slate-500">{fixturePresetName(f.channels) ?? `${f.channels.length} ch`}</span>
                  </div>
                  {problems.get(f.id) && <div className="mt-0.5 text-xs text-amber-400">⚠ {problems.get(f.id)}</div>}
                </td>
                <td className="whitespace-nowrap py-1.5 text-right">
                  <button
                    onClick={() => {
                      const next = [...fixtures]
                      ;[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]]
                      save(next)
                    }}
                    disabled={idx === 0}
                    className="rounded px-1.5 text-xs text-slate-400 hover:bg-slate-800 disabled:opacity-30"
                    aria-label="Move left"
                    title="Move earlier in the fader bank"
                  >
                    ↑
                  </button>
                  <button onClick={() => save(fixtures.filter((x) => x.id !== f.id))} className="rounded px-2 py-0.5 text-xs text-red-300 hover:bg-red-950">
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
