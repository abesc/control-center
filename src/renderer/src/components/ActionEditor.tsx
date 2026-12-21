import { Fragment, createContext, useContext, useEffect, useState } from 'react'
import {
  type DeviceAction,
  type DmxAction,
  type Fixture,
  type IntegrationSettings,
  type LyricsOp,
  type PixelEffect,
  type PixelEffectStyle,
  type PixelsOp,
  type Song,
  type WallOp,
  type MusicStyle,
  type Scene,
  type SpotifyCommand,
  type SwitchState,
  type WledMode,
  ACTION_ICONS,
  ACTION_LABELS,
  DEFAULT_PIXEL_EFFECT,
  LYRICS_OP_LABELS,
  MUSIC_STYLE_LABELS,
  PIXEL_EFFECT_LABELS,
  PIXELS_OP_LABELS,
  WALL_OP_LABELS,
  describeDmxChannel
} from '@shared/types'
import { NumberInput, TextInput } from './Field'
import { ColorList, PaletteLooks, PathPicker, ReactPicker } from './EffectControls'

/** The song library, for Lyrics actions; provided by the desktop window. */
export const SongsContext = createContext<Song[]>([])

/** The pixel effect running now, for "Use what's running"; provided by the desktop window. */
export const LiveEffectContext = createContext<(() => PixelEffect[]) | null>(null)

export const field = 'w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100'
export const label = 'mb-1 block text-xs font-medium uppercase tracking-wide text-slate-400'

export function newAction(type: DeviceAction['type'], integrations: IntegrationSettings, scenes: Scene[]): DeviceAction {
  switch (type) {
    case 'scene':
      return { type, sceneId: scenes[0]?.id ?? '', fadeMs: null }
    case 'dmx':
      return { type, channels: [{ channel: 1, value: 255 }], fadeMs: 0 }
    case 'wled':
      return {
        type,
        deviceId: integrations.wled[0]?.id ?? '',
        mode: 'color',
        preset: 1,
        color: '#ff0000',
        brightness: 255,
        effect: 0,
        fadeMs: 0
      }
    case 'outlet':
      return { type, deviceId: integrations.outlets[0]?.id ?? '', state: 'toggle' }
    case 'spotify':
      return { type, command: 'play', uri: '', volume: 50 }
    case 'music':
      return { type, state: 'on', style: null }
    case 'lyrics':
      return { type, op: 'load', songId: null, line: null }
    case 'pixels':
      return { type, op: 'effect', effect: DEFAULT_PIXEL_EFFECT }
    case 'wall':
      return { type, op: 'message', text: '', sec: 300, team: 0, delta: 1 }
  }
}

/** "+ Add …" dropdown for a list of actions. */
export function AddActionSelect({
  integrations,
  scenes,
  allowScene = true,
  placeholder,
  onAdd
}: {
  integrations: IntegrationSettings
  scenes: Scene[]
  allowScene?: boolean
  placeholder: string
  onAdd: (action: DeviceAction) => void
}) {
  return (
    <select
      className={field}
      value=""
      onChange={(e) => {
        const type = e.target.value as DeviceAction['type']
        if (type) onAdd(newAction(type, integrations, scenes))
      }}
      aria-label="Add action"
    >
      <option value="">{placeholder}</option>
      {Object.entries(ACTION_LABELS)
        .filter(([k]) => allowScene || k !== 'scene')
        .map(([k, v]) => <option key={k} value={k}>{ACTION_ICONS[k as DeviceAction['type']]} {v}</option>)}
    </select>
  )
}

/** Effect names per WLED device, fetched once per session. */
const effectCache = new Map<string, string[]>()

interface Props {
  action: DeviceAction
  integrations: IntegrationSettings
  scenes: Scene[]
  onChange: (action: DeviceAction) => void
  onRemove: () => void
  onTest: () => Promise<string | null>
  loadEffects: (deviceId: string) => Promise<string[] | null>
}

export function ActionEditor({ action, integrations, scenes, onChange, onRemove, onTest, loadEffects }: Props) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const songs = useContext(SongsContext)
  const liveEffect = useContext(LiveEffectContext)
  const test = async (): Promise<void> => {
    setResult(null)
    const err = await onTest()
    setResult(err ? { ok: false, text: err } : { ok: true, text: 'Sent' })
  }

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-slate-200">
          {ACTION_ICONS[action.type]} {ACTION_LABELS[action.type]}
        </span>
        <div className="flex gap-1">
          <button onClick={() => void test()} className="rounded px-2 py-0.5 text-xs text-sky-300 hover:bg-slate-800">Test</button>
          <button onClick={onRemove} className="rounded px-2 py-0.5 text-xs text-slate-400 hover:bg-slate-800" aria-label="Remove action">✕</button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {action.type === 'scene' &&
          (scenes.length ? (
            <>
              <select className={field} value={action.sceneId} onChange={(e) => onChange({ ...action, sceneId: e.target.value })}>
                {!scenes.some((sc) => sc.id === action.sceneId) && <option value="">Choose a scene…</option>}
                {scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={action.fadeMs !== null}
                  onChange={(e) => onChange({ ...action, fadeMs: e.target.checked ? 1000 : null })}
                  className="accent-sky-400"
                />
                Override the scene's fade
              </label>
              {action.fadeMs !== null && (
                <NumberField label="Fade (ms)" min={0} step={100} value={action.fadeMs} onChange={(fadeMs) => onChange({ ...action, fadeMs })} />
              )}
            </>
          ) : (
            <p className="text-xs text-amber-400">No scenes yet. Make one with the Scenes button at the top.</p>
          ))}
        {action.type === 'dmx' && <DmxFields action={action} fixtures={integrations.dmx.fixtures ?? []} onChange={onChange} />}
        {action.type === 'wled' && (
          <>
            <DevicePicker
              devices={integrations.wled}
              value={action.deviceId}
              onChange={(deviceId) => onChange({ ...action, deviceId })}
              empty="Add WLED devices in Settings → Lighting"
            />
            <select className={field} value={action.mode} onChange={(e) => onChange({ ...action, mode: e.target.value as WledMode })}>
              <option value="color">Set color</option>
              <option value="preset">Load preset</option>
              <option value="on">Turn on</option>
              <option value="off">Turn off</option>
              <option value="toggle">Toggle on/off</option>
              {action.mode === 'state' && <option value="state">Captured look</option>}
            </select>
            {action.mode === 'state' && (
              <p className="text-xs text-slate-400">
                Replays the look captured from the strip ({(action.state?.seg as unknown[] | undefined)?.length ?? 0} segment(s)).
              </p>
            )}
            {action.mode === 'preset' && (
              <NumberField label="Preset" min={1} max={250} value={action.preset} onChange={(preset) => onChange({ ...action, preset })} />
            )}
            {action.mode === 'color' && (
              <div className="grid grid-cols-3 items-end gap-2">
                <div>
                  <span className={label}>Color</span>
                  <input type="color" value={action.color} onChange={(e) => onChange({ ...action, color: e.target.value })} className="h-8 w-full cursor-pointer rounded bg-transparent" />
                </div>
                <NumberField label="Bright" min={0} max={255} value={action.brightness} onChange={(brightness) => onChange({ ...action, brightness })} />
                <div />
              </div>
            )}
            {action.mode === 'color' && (
              <EffectPicker deviceId={action.deviceId} value={action.effect} onChange={(effect) => onChange({ ...action, effect })} loadEffects={loadEffects} />
            )}
            {action.mode !== 'preset' && (
              <NumberField label="Fade (ms)" min={0} step={100} value={action.fadeMs} onChange={(fadeMs) => onChange({ ...action, fadeMs })} />
            )}
          </>
        )}
        {action.type === 'music' && (
          <>
            <select className={field} value={action.state} onChange={(e) => onChange({ ...action, state: e.target.value as SwitchState })}>
              <option value="on">Turn music mode on</option>
              <option value="off">Turn music mode off</option>
              <option value="toggle">Toggle music mode</option>
            </select>
            {action.state !== 'off' && (
              <select className={field} value={action.style ?? ''} onChange={(e) => onChange({ ...action, style: (e.target.value || null) as MusicStyle | null })}>
                <option value="">Keep the current style</option>
                {Object.entries(MUSIC_STYLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
            <p className="text-xs text-slate-500">Lights that follow the music are chosen in 💡 Lights → Music.</p>
          </>
        )}
        {action.type === 'lyrics' && (
          <>
            <select className={field} value={action.op} onChange={(e) => onChange({ ...action, op: e.target.value as LyricsOp })} aria-label="Lyrics">
              {Object.entries(LYRICS_OP_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {action.op === 'load' &&
              (songs.length ? (
                <>
                  <select className={field} value={action.songId ?? ''} onChange={(e) => onChange({ ...action, songId: e.target.value || null, line: null })} aria-label="Song">
                    {!songs.some((s) => s.id === action.songId) && <option value="">Choose a song…</option>}
                    {songs.map((s) => <option key={s.id} value={s.id}>{s.title || 'Untitled'}</option>)}
                  </select>
                  <select className={field} value={action.line ?? 0} onChange={(e) => onChange({ ...action, line: Number(e.target.value) || null })} aria-label="Start at">
                    <option value={0}>Dark, ready for its first line</option>
                    {(songs.find((s) => s.id === action.songId)?.lines ?? []).map((l, i) => (
                      <option key={i} value={i + 1}>
                        Line {i + 1}: {l || '(dark)'}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <p className="text-xs text-slate-500">Add songs in 💡 Lights → 🎤 Lyrics.</p>
              ))}
            {action.op === 'blank' && <p className="text-xs text-slate-500">The wall goes dark and keeps its place; the next line brings it back.</p>}
          </>
        )}
        {action.type === 'pixels' && (
          <>
            <select className={field} value={action.op} onChange={(e) => onChange({ ...action, op: e.target.value as PixelsOp })} aria-label="Pixel effect">
              {Object.entries(PIXELS_OP_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {(action.op === 'effect' || action.op === 'colors') && (
              <>
                {action.op === 'effect' && (
                  <div className="flex gap-2">
                    <select
                      className={field}
                      value={action.effect.style}
                      onChange={(e) => onChange({ ...action, effect: { ...action.effect, style: e.target.value as PixelEffectStyle } })}
                      aria-label="Effect"
                    >
                      {Object.entries(PIXEL_EFFECT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    {liveEffect && (
                      <button
                        onClick={() => {
                          // The running effect on this action's devices, else the first one running.
                          const running = liveEffect()
                          const mine = action.effect.deviceIds
                          const e = running.find((r) => !mine.length || !r.deviceIds.length || r.deviceIds.some((id) => mine.includes(id))) ?? running[0]
                          if (e) onChange({ ...action, effect: e })
                          setResult(e ? { ok: true, text: 'Copied the running effect' } : { ok: false, text: 'No effect is running (💡 Lights → ✨ Effects)' })
                        }}
                        className="shrink-0 rounded-md bg-slate-800 px-2 text-xs hover:bg-slate-700"
                        title="Copy the effect running in ✨ Effects into this action"
                      >
                        Use what's running
                      </button>
                    )}
                  </div>
                )}
                <ColorList colors={action.effect.colors} onChange={(colors) => onChange({ ...action, effect: { ...action.effect, colors } })} />
                {integrations.pixels.palettes?.length > 0 && (
                  <PaletteLooks palettes={integrations.pixels.palettes} current={action.effect.colors} onPick={(colors) => onChange({ ...action, effect: { ...action.effect, colors } })} />
                )}
                {action.op === 'colors' && <p className="text-xs text-slate-500">Recolors the effect that's running; with none running, runs a {PIXEL_EFFECT_LABELS[action.effect.style].toLowerCase()} in these colors.</p>}
                {action.op === 'effect' && (
                  <>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      🎵 Music
                      <div className="flex-1">
                        <ReactPicker value={action.effect.react} onChange={(react) => onChange({ ...action, effect: { ...action.effect, react } })} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <NumberField label="Speed ×" min={0.25} max={4} step={0.25} value={action.effect.speed} onChange={(speed) => onChange({ ...action, effect: { ...action.effect, speed } })} />
                      <NumberField label="Brightness %" min={5} max={100} value={action.effect.brightness} onChange={(brightness) => onChange({ ...action, effect: { ...action.effect, brightness } })} />
                    </div>
                    <span className={label}>Runs on</span>
                    <PathPicker devices={integrations.wled.filter((d) => d.pixels)} effect={action.effect} onChange={(patch) => onChange({ ...action, effect: { ...action.effect, ...patch } })} />
                  </>
                )}
              </>
            )}
          </>
        )}
        {action.type === 'wall' && (
          <>
            <select className={field} value={action.op} onChange={(e) => onChange({ ...action, op: e.target.value as WallOp })} aria-label="Wall">
              {Object.entries(WALL_OP_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {action.op === 'message' && (
              <TextInput className={field} value={action.text} placeholder="The message" dir="auto" onCommit={(text) => onChange({ ...action, text })} />
            )}
            {action.op === 'countdown' && (
              <NumberField label="Minutes" min={0.25} step={0.5} value={action.sec / 60} onChange={(m) => onChange({ ...action, sec: Math.round(m * 60) })} />
            )}
            {action.op === 'score' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className={label}>Team</span>
                  <select className={field} value={action.team} onChange={(e) => onChange({ ...action, team: Number(e.target.value) })}>
                    {integrations.wall.teams.map((t, i) => <option key={i} value={i}>{t.name || `Team ${i + 1}`}</option>)}
                  </select>
                </label>
                <NumberField label="Add (− takes off)" min={-1000} max={1000} value={action.delta} onChange={(delta) => onChange({ ...action, delta })} />
              </div>
            )}
            {action.op === 'score' && <p className="text-xs text-slate-500">Changes the score without changing what the wall shows.</p>}
            {action.op === 'loop' && <p className="text-xs text-slate-500">Its messages are set in 💡 Lights → 🪧 Wall.</p>}
          </>
        )}
        {action.type === 'outlet' && (
          <>
            <DevicePicker
              devices={integrations.outlets}
              value={action.deviceId}
              onChange={(deviceId) => onChange({ ...action, deviceId })}
              empty="Add outlets in Settings → Outlets"
            />
            <select className={field} value={action.state} onChange={(e) => onChange({ ...action, state: e.target.value as SwitchState })}>
              <option value="on">Turn on</option>
              <option value="off">Turn off</option>
              <option value="toggle">Toggle</option>
            </select>
          </>
        )}
        {action.type === 'spotify' && (
          <>
            <select className={field} value={action.command} onChange={(e) => onChange({ ...action, command: e.target.value as SpotifyCommand })}>
              <option value="play">Play</option>
              <option value="pause">Pause</option>
              <option value="toggle">Play / pause</option>
              <option value="next">Next track</option>
              <option value="previous">Previous track</option>
              <option value="volume">Set volume</option>
            </select>
            {action.command === 'play' && (
              <TextInput
                className={field}
                value={action.uri}
                placeholder="Playlist, album or track link (blank resumes)"
                onCommit={(uri) => onChange({ ...action, uri })}
              />
            )}
            {action.command === 'volume' && (
              <NumberField label="Volume %" min={0} max={100} value={action.volume} onChange={(volume) => onChange({ ...action, volume })} />
            )}
          </>
        )}
      </div>
      {result && <p className={`mt-2 text-xs ${result.ok ? 'text-emerald-400' : 'text-red-400'}`}>{result.text}</p>}
    </div>
  )
}

function EffectPicker({
  deviceId,
  value,
  onChange,
  loadEffects
}: {
  deviceId: string
  value: number
  onChange: (v: number) => void
  loadEffects: (deviceId: string) => Promise<string[] | null>
}) {
  const [names, setNames] = useState<string[] | null>(effectCache.get(deviceId) ?? null)
  useEffect(() => {
    if (!deviceId || effectCache.has(deviceId)) return setNames(effectCache.get(deviceId) ?? null)
    let live = true
    void loadEffects(deviceId).then((list) => {
      if (!list) return
      effectCache.set(deviceId, list)
      if (live) setNames(list)
    })
    return () => {
      live = false
    }
  }, [deviceId, loadEffects])

  if (!names) return <NumberField label="Effect id (0 = solid)" min={0} max={255} value={value} onChange={onChange} />
  return (
    <label className="block">
      <span className={label}>Effect</span>
      <select className={field} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {names.map((n, i) => (n === 'RSVD' || n === '-' ? null : <option key={i} value={i}>{n}</option>))}
      </select>
      <span className="mt-1 block text-[11px] text-slate-500">Music-sync effects (GEQ, Gravimeter, Waterfall…) need WLED sound sync on.</span>
    </label>
  )
}

function DmxFields({ action, fixtures, onChange }: { action: DmxAction; fixtures: Fixture[]; onChange: (a: DmxAction) => void }) {
  const set = (i: number, patch: Partial<DmxAction['channels'][number]>): void =>
    onChange({ ...action, channels: action.channels.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  return (
    <>
      <div className="grid grid-cols-[1fr_1fr_auto] gap-x-2 gap-y-1 text-xs text-slate-400">
        <span>Channel</span>
        <span>Value (0–255)</span>
        <span />
        {action.channels.map((c, i) => (
          <Fragment key={i}>
            <NumberInput min={1} max={512} className={field} value={c.channel} onCommit={(channel) => set(i, { channel })} aria-label="Channel" />
            <span className="flex flex-col">
              <NumberInput min={0} max={255} className={field} value={c.value} onCommit={(value) => set(i, { value })} aria-label="Value" />
              {describeDmxChannel(fixtures, c.channel) && <span className="mt-0.5 truncate text-[10px] text-slate-500">{describeDmxChannel(fixtures, c.channel)}</span>}
            </span>
            <button
              onClick={() => onChange({ ...action, channels: action.channels.filter((_, j) => j !== i) })}
              className="px-1 text-slate-500 hover:text-slate-200"
              aria-label="Remove channel"
            >
              ✕
            </button>
          </Fragment>
        ))}
      </div>
      <button
        onClick={() => {
          const last = action.channels[action.channels.length - 1]
          onChange({ ...action, channels: [...action.channels, { channel: Math.min(512, (last?.channel ?? 0) + 1), value: last?.value ?? 255 }] })
        }}
        className="self-start rounded px-2 py-0.5 text-xs text-sky-300 hover:bg-slate-800"
      >
        + Channel
      </button>
      <NumberField label="Fade (ms)" min={0} step={100} value={action.fadeMs} onChange={(fadeMs) => onChange({ ...action, fadeMs })} />
    </>
  )
}

function DevicePicker({
  devices,
  value,
  onChange,
  empty
}: {
  devices: { id: string; name: string }[]
  value: string
  onChange: (id: string) => void
  empty: string
}) {
  if (!devices.length) return <p className="text-xs text-amber-400">{empty}</p>
  return (
    <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
      {!devices.some((d) => d.id === value) && <option value="">Choose a device…</option>}
      {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  )
}

function NumberField(props: { label: string; value: number; onChange: (v: number) => void; min: number; max?: number; step?: number }) {
  return (
    <label className="block">
      <span className={label}>{props.label}</span>
      <NumberInput
        className={field}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onCommit={props.onChange}
      />
    </label>
  )
}
