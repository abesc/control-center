import { useCallback, useEffect, useState } from 'react'
import { type AppState, type PixelStatus, type WledDevice, pixelCount } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl, PixelTest } from '@/lib/pixels/engine'
import { TEST_PATTERNS } from '@/lib/pixels/patterns'
import { usePixelStatus } from '@/lib/pixels/usePixels'
import { PixelPreview } from './PixelPreview'

/** One line about a device: whether it's reachable and streaming, and whether WLED's own LED count matches the layout here. */
export function pixelStatusText(d: WledDevice, s: PixelStatus | undefined, simulate: boolean): { text: string; tone: 'ok' | 'idle' | 'bad' | 'warn' } {
  if (!d.pixels) return { text: '', tone: 'idle' }
  if (!d.host.trim()) return { text: 'No IP address yet', tone: 'warn' }
  if (simulate && s?.streaming) return { text: 'Simulating: nothing sent', tone: 'ok' }
  if (!s || s.reachable === null) return { text: 'Checking…', tone: 'idle' }
  if (!s.reachable) return { text: 'Not reachable', tone: 'bad' }
  const n = pixelCount(d.pixels)
  if (d.pixels.kind === 'matrix' && s.matrix && (s.matrix.w !== d.pixels.width || s.matrix.h !== d.pixels.height))
    return { text: `WLED's 2D setup is ${s.matrix.w} × ${s.matrix.h}`, tone: 'warn' }
  if (d.pixels.kind === 'matrix' && !s.matrix && s.ledCount !== undefined) return { text: 'WLED has no 2D setup: set up its matrix in Config → 2D', tone: 'warn' }
  if (s.ledCount !== undefined && s.ledCount < n) return { text: `WLED has only ${s.ledCount} LEDs set up`, tone: 'warn' }
  if (s.streaming) return { text: s.live ? 'Streaming' : 'Streaming (WLED not showing it yet)', tone: 'ok' }
  return { text: 'Idle: showing its own look', tone: 'idle' }
}

const TONE = { ok: 'text-emerald-400', idle: 'text-slate-400', bad: 'text-red-400', warn: 'text-amber-300' }

/** The Pixels view of the Lights dock: live preview, test patterns, simulate, hand back, pop out. */
export function PixelsPanel({ state, api, engine, fill = false }: { state: AppState; api: DesktopApi; engine: PixelControl; fill?: boolean }) {
  const devices = state.settings.integrations.wled.filter((d) => d.pixels)
  const simulate = state.settings.integrations.pixels.simulate
  const status = usePixelStatus(api)
  const [test, setTest] = useState<PixelTest | null>(engine.getTest())
  useEffect(() => engine.onTest(setTest), [engine])
  const subscribe = useCallback((cb: (f: Map<string, Uint8Array> | null) => void) => engine.subscribe(cb), [engine])
  const target = test?.deviceId ?? ''
  const run = (pattern: PixelTest['pattern'] | null, deviceId = test?.deviceId ?? null): void =>
    engine.setTest(pattern ? { pattern, deviceId } : null)
  const hint = TEST_PATTERNS.find((p) => p.id === test?.pattern)?.hint

  if (!devices.length) {
    return (
      <p className="px-4 py-6 text-sm text-slate-400">
        No pixel devices yet. In Settings → Lighting, set a WLED device's <b>Pixels</b> to a strip or a matrix, and Control Center can draw on it
        directly.
      </p>
    )
  }

  return (
    // A fixed height, so the dock (and the board above it) never moves as patterns and their descriptions change.
    <div className={`flex min-h-0 gap-4 px-4 py-3 ${fill ? 'flex-1' : 'h-[17.5rem]'}`}>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg ring-1 ring-slate-800">
          <PixelPreview devices={devices} subscribe={subscribe} status={status} complete={engine.complete} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {devices.map((d) => {
            const s = pixelStatusText(d, status[d.id], simulate)
            return (
              <span key={d.id} className="flex items-center gap-1.5">
                <span className="text-slate-300">{d.name}</span>
                <span className={TONE[s.tone]}>{s.text}</span>
              </span>
            )
          })}
        </div>
      </div>

      <div className="flex w-72 shrink-0 flex-col gap-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-300">Test pattern</span>
          <select
            value={target}
            onChange={(e) => run(test?.pattern ?? null, e.target.value || null)}
            className="ml-auto rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
            aria-label="Which device"
          >
            <option value="">All devices</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Test pattern">
          {TEST_PATTERNS.map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={test?.pattern === p.id}
              onClick={() => run(test?.pattern === p.id ? null : p.id)}
              className={`rounded-md px-2 py-1.5 text-xs ${test?.pattern === p.id ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
            >
              {p.name}
            </button>
          ))}
        </div>
        <p className="min-h-0 flex-1 overflow-y-auto text-xs text-slate-400">{hint ?? 'Pick a pattern to check the wiring and color order. It runs until you pick it again, or hand back.'}</p>
        <label className="mt-1 flex items-center gap-2 text-xs" title="Draw frames and show them here without sending anything to the lights">
          <input
            type="checkbox"
            checked={simulate}
            onChange={(e) => void api.updateSettings({ integrations: { ...state.settings.integrations, pixels: { ...state.settings.integrations.pixels, simulate: e.target.checked } } })}
            className="accent-sky-400"
          />
          Simulate: preview only, send nothing
        </label>
        <div className="flex gap-1.5">
          <button
            onClick={() => engine.handBackAll()}
            className="flex-1 rounded-md bg-slate-800 px-2 py-1.5 text-xs hover:bg-slate-700"
            title="Stop drawing and give every device back to its own WLED presets and effects at once"
          >
            Hand back to WLED
          </button>
          <button onClick={() => void api.openPixelWindow()} className="rounded-md bg-slate-800 px-2 py-1.5 text-xs hover:bg-slate-700" title="Just the rig, in its own window: e.g. for a second screen or a projector">
            ⧉ Preview window
          </button>
        </div>
      </div>
    </div>
  )
}
