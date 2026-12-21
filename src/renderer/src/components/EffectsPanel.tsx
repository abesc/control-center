import { useCallback, useState } from 'react'
import { type AppState, type PixelEffect, type PixelEffectStyle, type PixelPalette, DEFAULT_PIXEL_EFFECT } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl } from '@/lib/pixels/engine'
import { normalizeEffect } from '@/lib/pixels/effects'
import { usePixelLive, usePixelStatus } from '@/lib/pixels/usePixels'
import { PixelPreview } from './PixelPreview'
import { Block } from './Block'
import { ColorList, EFFECT_HINTS, PaletteLooks, PathPicker, ReactPicker, StylePicker } from './EffectControls'

/** Which devices the panel is setting an effect for. */
type Zone = 'all' | 'sticks' | 'walls'

function remembered<T>(key: string, fallback: T, check: (v: unknown) => v is T): T {
  try {
    const raw = localStorage.getItem(key)
    const v: unknown = raw === null ? null : JSON.parse(raw)
    return check(v) ? v : fallback
  } catch {
    return fallback
  }
}

function remember(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* not remembered */
  }
}

/**
 * The Effects view of the Lights dock. Effects can run on everything at once
 * (a chase up one stick, across the wall and down the other), or separately on
 * the sticks and on the wall. Each part keeps its own effect; starting one on
 * some devices takes them from whatever ran there before.
 */
export function EffectsPanel({ state, api, engine, fill = false }: { state: AppState; api: DesktopApi; engine: PixelControl; fill?: boolean }) {
  const devices = state.settings.integrations.wled.filter((d) => d.pixels)
  const pixels = state.settings.integrations.pixels
  const live = usePixelLive(engine)
  const status = usePixelStatus(api)
  const subscribe = useCallback((cb: (f: Map<string, Uint8Array> | null) => void) => engine.subscribe(cb), [engine])
  const sticks = devices.filter((d) => d.pixels!.kind === 'strip')
  const walls = devices.filter((d) => d.pixels!.kind === 'matrix')
  const split = sticks.length > 0 && walls.length > 0
  const [zoneState, setZoneState] = useState<Zone>(() => remembered('cc-pixel-zone', 'all', (v): v is Zone => v === 'all' || v === 'sticks' || v === 'walls'))
  const zone: Zone = split ? zoneState : 'all'
  const setZone = (z: Zone): void => {
    setZoneState(z)
    remember('cc-pixel-zone', z)
  }
  const zoneDevices = zone === 'sticks' ? sticks : zone === 'walls' ? walls : devices
  const zoneIds = zoneDevices.map((d) => d.id)
  const allIds = devices.map((d) => d.id)
  const resolved = (e: PixelEffect): string[] => (e.deviceIds.length ? e.deviceIds.filter((id) => allIds.includes(id)) : allIds)

  // What runs on this part now. For everything, only an effect that covers it all counts.
  const layer =
    zone === 'all'
      ? live.effects.length === 1 && allIds.every((id) => resolved(live.effects[0]).includes(id))
        ? live.effects[0]
        : undefined
      : live.effects.find((e) => resolved(e).some((id) => zoneIds.includes(id)))
  const mixed = zone === 'all' && !layer && live.effects.length > 0
  const draftKey = `cc-pixel-effect-${zone}`
  const [drafts, setDrafts] = useState<Partial<Record<Zone, PixelEffect>>>({})
  const draft = drafts[zone] ?? normalizeEffect(remembered<Partial<PixelEffect> | null>(draftKey, null, (v): v is Partial<PixelEffect> => !!v && typeof v === 'object') ?? DEFAULT_PIXEL_EFFECT)
  /** An effect limited to this part's devices (an effect over everything shows here with just these). */
  const inZone = (e: PixelEffect): PixelEffect => {
    if (zone === 'all') return e
    const ids = resolved(e).filter((id) => zoneIds.includes(id))
    return { ...e, deviceIds: ids.length ? ids : zoneIds }
  }
  const effect = inZone(layer ?? draft)
  const running = !!layer

  const setDraft = (e: PixelEffect): void => {
    setDrafts((d) => ({ ...d, [zone]: e }))
    remember(draftKey, e)
  }
  const start = (next: PixelEffect): void => {
    // A different set of devices: stop it on the old ones first, so none keep the old effect.
    if (layer && zone !== 'all') {
      const old = resolved(layer).filter((id) => zoneIds.includes(id))
      const gone = old.filter((id) => !resolved(next).includes(id))
      if (gone.length) engine.command({ type: 'effect', effect: null, deviceIds: gone })
    }
    engine.command({ type: 'effect', effect: next })
  }
  /** Change the effect: live at once if it's running here, else just the one a style button starts. */
  const update = (patch: Partial<PixelEffect>): void => {
    const next = { ...effect, ...patch }
    if (zone !== 'all' && !next.deviceIds.length) next.deviceIds = zoneIds
    setDraft(next)
    if (running) start(next)
  }
  const pickStyle = (style: PixelEffectStyle | null): void => {
    if (!style) return engine.command({ type: 'effect', effect: null, deviceIds: zone === 'all' ? undefined : zoneIds })
    const next = { ...effect, style }
    setDraft(next)
    start(next)
  }
  /** A team color (or a whole palette): recolor what runs here, or start a solid look in it. */
  const pickColors = (colors: string[]): void => {
    const fallback: PixelEffect = { ...effect, style: effect.style === 'rainbow' || effect.style === 'fire' ? 'solid' : effect.style, colors }
    setDraft(running ? { ...effect, colors } : fallback)
    engine.command({ type: 'effectColors', colors, fallback, deviceIds: zone === 'all' ? undefined : zoneIds })
  }
  const setPalettes = (palettes: PixelPalette[]): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, pixels: { ...pixels, palettes } } })
  const [editing, setEditing] = useState(false)
  const lyrics = state.settings.integrations.lyrics
  const zoneLive = (z: Zone): boolean => {
    const ids = z === 'sticks' ? sticks.map((d) => d.id) : z === 'walls' ? walls.map((d) => d.id) : allIds
    return live.effects.some((e) => resolved(e).some((id) => ids.includes(id)))
  }
  const names: Record<Zone, string> = { all: 'Everything', sticks: sticks.length === 1 ? sticks[0].name : 'Sticks', walls: walls.length === 1 ? 'Wall' : 'Walls' }

  if (!devices.length) {
    return (
      <p className="px-4 py-6 text-sm text-slate-400">
        No pixel devices yet. In Settings → Lighting, set a WLED device's <b>Pixels</b> to a strip or a matrix, and Control Center can run effects across them.
      </p>
    )
  }

  const slider = 'h-1.5 min-w-0 flex-1 accent-sky-400'
  return (
    <div className={`flex min-h-0 gap-3 overflow-x-auto px-4 py-3 ${fill ? 'flex-1' : 'h-[17.5rem]'}`}>
      <div className="flex min-w-[14rem] flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg ring-1 ring-slate-800">
          <PixelPreview devices={devices} subscribe={subscribe} status={status} complete={engine.complete} />
        </div>
        <p className="truncate text-xs text-slate-400" title={EFFECT_HINTS[effect.style]}>
          {live.test ? 'A test pattern is showing instead (Pixels tab) · ' : ''}
          {EFFECT_HINTS[effect.style]}
        </p>
      </div>

      <Block
        title="Effect"
        live={running}
        className="w-64 shrink-0"
        actions={
          split && (
            <div className="flex rounded-md bg-slate-950 p-0.5 text-[11px]" role="radiogroup" aria-label="Which lights">
              {(['all', 'sticks', 'walls'] as const).map((z) => (
                <button
                  key={z}
                  role="radio"
                  aria-checked={zone === z}
                  onClick={() => setZone(z)}
                  className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${zone === z ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
                  title={z === 'all' ? 'One effect across every device' : `An effect just on the ${names[z].toLowerCase()}, separate from the rest`}
                >
                  {zoneLive(z) && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                  {names[z]}
                </button>
              ))}
            </div>
          )
        }
      >
        <StylePicker value={running ? effect.style : null} onChange={pickStyle} />
        {mixed && <p className="text-[11px] text-amber-300">The sticks and wall run their own effects; picking one here sets it for everything.</p>}
      </Block>

      <Block title="Look" className="w-60 shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-16 shrink-0 text-xs text-slate-400">Colors</span>
          <ColorList colors={effect.colors} onChange={(colors) => update({ colors })} />
        </div>
        <label className="flex items-center gap-2 text-xs">
          <span className="w-16 shrink-0 text-slate-400">Speed</span>
          <input type="range" min={-2} max={2} step={0.25} value={Math.log2(effect.speed)} onChange={(e) => update({ speed: Math.pow(2, Number(e.target.value)) })} className={slider} />
          <span className="w-9 text-right tabular-nums text-slate-400">{effect.speed < 1 ? effect.speed.toFixed(2) : effect.speed.toFixed(1)}×</span>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <span className="w-16 shrink-0 text-slate-400">Brightness</span>
          <input type="range" min={5} max={100} value={effect.brightness} onChange={(e) => update({ brightness: Number(e.target.value) })} className={slider} />
          <span className="w-9 text-right tabular-nums text-slate-400">{effect.brightness}%</span>
        </label>
        <div className="flex items-center gap-2 text-xs" title="Level: brightness follows the music. Beat: a flash on each beat (and solid and fade step colors). Uses the sounds that drive the lights.">
          <span className="w-16 shrink-0 text-slate-400">🎵 Music</span>
          <div className="flex-1">
            <ReactPicker value={effect.react} onChange={(react) => update({ react })} />
          </div>
        </div>
        {zone !== 'sticks' && walls.length > 0 && (
        <label className="flex items-center gap-2 text-xs" title="How bright an effect stays behind lyrics and messages on the wall">
          <span className="w-16 shrink-0 text-slate-400">Behind text</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={lyrics.backdrop ?? 20}
            onChange={(e) => void api.updateSettings({ integrations: { ...state.settings.integrations, lyrics: { ...lyrics, backdrop: Number(e.target.value) } } })}
            className={slider}
          />
          <span className="w-9 text-right tabular-nums text-slate-400">{lyrics.backdrop ?? 20}%</span>
        </label>
        )}
        {state.settings.integrations.flashSafe.enabled && <p className="text-xs text-amber-300">🛡 Flash-safe: changes ramp slowly; strobes become a glow.</p>}
      </Block>

      <div className="flex w-56 shrink-0 flex-col gap-2">
        <Block
          title="Looks"
          className="min-h-0 flex-1 overflow-y-auto"
          actions={
            <button onClick={() => setEditing((x) => !x)} className={`rounded px-1.5 text-xs ${editing ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}>
              {editing ? 'Done' : 'Edit'}
            </button>
          }
        >
          <PaletteLooks palettes={pixels.palettes ?? []} current={running ? effect.colors : undefined} onPick={pickColors} editing={editing} onEdit={setPalettes} />
        </Block>
        <Block title={`Runs on${split && zone !== 'all' ? ` (${names[zone].toLowerCase()})` : ''}`} className="shrink-0">
          <PathPicker devices={zoneDevices} effect={effect} onChange={update} />
        </Block>
      </div>
    </div>
  )
}
