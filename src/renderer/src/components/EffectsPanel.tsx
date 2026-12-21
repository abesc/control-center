import { useCallback, useState } from 'react'
import { type AppState, type PixelEffect, type PixelEffectStyle, type PixelPalette, DEFAULT_PIXEL_EFFECT } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl } from '@/lib/pixels/engine'
import { normalizeEffect } from '@/lib/pixels/effects'
import { usePixelLive, usePixelStatus } from '@/lib/pixels/usePixels'
import { PixelPreview } from './PixelPreview'
import { ColorList, EFFECT_HINTS, PaletteLooks, PathPicker, ReactPicker, StylePicker } from './EffectControls'

const DRAFT_KEY = 'cc-pixel-effect'

/** The last effect set up here, so Off and back on again keeps its colors and path. */
function loadDraft(): PixelEffect {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    return raw ? normalizeEffect(JSON.parse(raw)) : DEFAULT_PIXEL_EFFECT
  } catch {
    return DEFAULT_PIXEL_EFFECT
  }
}

/**
 * The Effects view of the Lights dock: effects drawn across the pixel devices
 * (a chase up one stick, across the wall and down the other), following the
 * music if wanted, with one-tap team colors.
 */
export function EffectsPanel({ state, api, engine, fill = false }: { state: AppState; api: DesktopApi; engine: PixelControl; fill?: boolean }) {
  const devices = state.settings.integrations.wled.filter((d) => d.pixels)
  const pixels = state.settings.integrations.pixels
  const live = usePixelLive(engine)
  const status = usePixelStatus(api)
  const subscribe = useCallback((cb: (f: Map<string, Uint8Array> | null) => void) => engine.subscribe(cb), [engine])
  const [draft, setDraftState] = useState<PixelEffect>(loadDraft)
  const [editing, setEditing] = useState(false)
  const effect = live.effect ?? draft
  const running = !!live.effect

  const setDraft = (e: PixelEffect): void => {
    setDraftState(e)
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(e))
    } catch {
      /* not remembered */
    }
  }
  /** Change the effect: live at once if it's running, else just the one that Start runs. */
  const update = (patch: Partial<PixelEffect>): void => {
    const next = { ...effect, ...patch }
    setDraft(next)
    if (running) engine.command({ type: 'effect', effect: next })
  }
  const pickStyle = (style: PixelEffectStyle | null): void => {
    if (!style) return engine.command({ type: 'effect', effect: null })
    const next = { ...effect, style }
    setDraft(next)
    engine.command({ type: 'effect', effect: next })
  }
  /** A team color (or a whole palette): recolor what's running, or start a solid look in it. */
  const pickColors = (colors: string[]): void => {
    const fallback: PixelEffect = { ...draft, style: draft.style === 'rainbow' ? 'solid' : draft.style, colors }
    setDraft(running ? { ...effect, colors } : fallback)
    engine.command({ type: 'effectColors', colors, fallback })
  }
  const setPalettes = (palettes: PixelPalette[]): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, pixels: { ...pixels, palettes } } })
  const lyrics = state.settings.integrations.lyrics

  if (!devices.length) {
    return (
      <p className="px-4 py-6 text-sm text-slate-400">
        No pixel devices yet. In Settings → Lighting, set a WLED device's <b>Pixels</b> to a strip or a matrix, and Control Center can run effects across them.
      </p>
    )
  }

  const slider = 'h-1.5 min-w-0 flex-1 accent-sky-400'
  return (
    <div className={`flex min-h-0 gap-4 px-4 py-3 ${fill ? 'flex-1' : 'h-[17.5rem]'}`}>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg ring-1 ring-slate-800">
          <PixelPreview devices={devices} subscribe={subscribe} status={status} complete={engine.complete} />
        </div>
        <p className="truncate text-xs text-slate-400" title={EFFECT_HINTS[effect.style]}>
          {running ? <span className="text-emerald-400">Running · </span> : <span>Off · </span>}
          {live.test ? 'a test pattern is showing instead (Pixels tab) · ' : ''}
          {EFFECT_HINTS[effect.style]}
        </p>
      </div>

      <div className="flex w-64 shrink-0 flex-col gap-2 text-sm">
        <StylePicker value={running ? effect.style : null} onChange={pickStyle} />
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
        <label className="flex items-center gap-2 text-xs" title="How bright the effect stays behind lyrics on the wall">
          <span className="w-16 shrink-0 text-slate-400">Behind 🎤</span>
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
        {state.settings.integrations.flashSafe.enabled && <p className="text-xs text-amber-300">🛡 Flash-safe: changes ramp slowly, beats step at most every 2 s.</p>}
      </div>

      <div className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto text-sm">
        <div className="flex items-center">
          <span className="text-xs font-semibold text-slate-300">Looks</span>
          <button onClick={() => setEditing((x) => !x)} className={`ml-auto rounded px-1.5 text-xs ${editing ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}>
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>
        <PaletteLooks palettes={pixels.palettes ?? []} current={running ? effect.colors : undefined} onPick={pickColors} editing={editing} onEdit={setPalettes} />
        <span className="mt-2 text-xs font-semibold text-slate-300">Runs on</span>
        <PathPicker devices={devices} effect={effect} onChange={update} />
      </div>
    </div>
  )
}
