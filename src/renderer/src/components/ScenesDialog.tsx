import { useEffect, useState } from 'react'
import { type AppState, type Scene, TILE_COLORS } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import { ActionEditor, AddActionSelect, field, label } from './ActionEditor'
import { TextInput } from './Field'

interface Props {
  state: AppState
  api: DesktopApi
  loadEffects: (deviceId: string) => Promise<string[] | null>
  onClose: () => void
}

/**
 * Saved lighting setups. Recall one from here, from a tile's "Scene" action,
 * or from a timed cue in a track.
 */
export function ScenesDialog({ state, api, loadEffects, onClose }: Props) {
  const scenes = state.scenes
  const [selectedId, setSelectedId] = useState<string | null>(scenes[0]?.id ?? null)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const scene = scenes.find((s) => s.id === selectedId)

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

  const capture = async (into: Scene | null): Promise<void> => {
    setStatus({ ok: true, text: 'Capturing…' })
    const { actions, errors } = await api.captureScene()
    if (!actions.length) {
      setStatus({ ok: false, text: errors[0] ?? 'Nothing to capture. Turn on DMX or add WLED devices in Settings → Lighting.' })
      return
    }
    let id = into?.id
    if (!id) id = await api.createScene(`Scene ${scenes.length + 1}`)
    // Keep outlet and Spotify actions; replace the lighting with what's live now.
    const kept = into ? into.actions.filter((a) => a.type === 'outlet' || a.type === 'spotify') : []
    await api.updateScene(id, { actions: [...actions, ...kept] })
    setSelectedId(id)
    setStatus({ ok: errors.length === 0, text: errors.length ? `Captured, but: ${errors.join('; ')}` : 'Captured the current look.' })
  }

  const recall = async (s: Scene): Promise<void> => {
    const err = await api.testAction({ type: 'scene', sceneId: s.id, fadeMs: null })
    setStatus(err ? { ok: false, text: err } : { ok: true, text: `Recalled “${s.name}”.` })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-label="Scenes"
        className="flex h-[min(760px,100%)] w-full max-w-4xl overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex w-64 shrink-0 flex-col border-r border-slate-800">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="font-semibold">🎬 Scenes</h2>
          </div>
          <div className="flex-1 overflow-y-auto px-2">
            {scenes.map((s) => (
              <div key={s.id} className={`group flex items-center gap-1 rounded-md ${s.id === selectedId ? 'bg-slate-800' : 'hover:bg-slate-900'}`}>
                <button onClick={() => setSelectedId(s.id)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-sm">
                  <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} />
                  <span className="truncate">{s.name}</span>
                </button>
                <button
                  onClick={() => void recall(s)}
                  className="mr-1 rounded px-2 py-1 text-xs font-semibold text-sky-300 hover:bg-slate-700"
                  title="Recall this scene now"
                >
                  GO
                </button>
              </div>
            ))}
            {!scenes.length && <p className="px-2 py-4 text-sm text-slate-500">No scenes yet.</p>}
          </div>
          <div className="flex flex-col gap-2 border-t border-slate-800 p-3">
            <button onClick={() => void capture(null)} className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-600">
              Capture current look
            </button>
            <button
              onClick={async () => setSelectedId(await api.createScene(`Scene ${scenes.length + 1}`))}
              className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700"
            >
              + Empty scene
            </button>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-end px-4 py-3">
            <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Close">✕</button>
          </div>
          {status && (
            <p className={`mx-6 mb-3 rounded-md px-3 py-2 text-sm ${status.ok ? 'bg-emerald-950 text-emerald-200' : 'bg-red-950 text-red-200'}`}>{status.text}</p>
          )}
          {scene ? (
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
              <div className="flex items-end gap-3">
                <label className="flex-1">
                  <span className={label}>Name</span>
                  <TextInput className={field} value={scene.name} onCommit={(name) => void api.updateScene(scene.id, { name })} />
                </label>
                <button onClick={() => void recall(scene)} className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-emerald-600">
                  Recall
                </button>
              </div>
              <div>
                <span className={label}>Color</span>
                <div className="flex flex-wrap gap-1.5">
                  {TILE_COLORS.map((c) => (
                    <button
                      key={c}
                      onClick={() => void api.updateScene(scene.id, { color: c })}
                      className={`h-6 w-6 rounded-md ${scene.color === c ? 'ring-2 ring-white' : ''}`}
                      style={{ backgroundColor: c }}
                      aria-label={`Color ${c}`}
                    />
                  ))}
                </div>
              </div>
              <div>
                <span className={label}>What it sets</span>
                <div className="flex flex-col gap-2">
                  {scene.actions.map((a, i) => (
                    <ActionEditor
                      key={i}
                      action={a}
                      integrations={state.settings.integrations}
                      scenes={scenes}
                      loadEffects={loadEffects}
                      onChange={(next) =>
                        void api.updateScene(scene.id, {
                          actions: scene.actions.map((x, j) => (j === i ? (next as Scene['actions'][number]) : x))
                        })
                      }
                      onRemove={() => void api.updateScene(scene.id, { actions: scene.actions.filter((_, j) => j !== i) })}
                      onTest={() => api.testAction(a)}
                    />
                  ))}
                  <AddActionSelect
                    integrations={state.settings.integrations}
                    scenes={scenes}
                    allowScene={false}
                    placeholder="+ Add DMX, WLED, outlet or Spotify…"
                    onAdd={(a) => void api.updateScene(scene.id, { actions: [...scene.actions, a as Scene['actions'][number]] })}
                  />
                </div>
              </div>
              <div className="mt-auto flex gap-2 border-t border-slate-800 pt-4">
                <button onClick={() => void capture(scene)} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">
                  Replace lighting with current look
                </button>
                <button
                  onClick={() => {
                    void api.deleteScene(scene.id)
                    setSelectedId(scenes.find((s) => s.id !== scene.id)?.id ?? null)
                  }}
                  className="ml-auto rounded-md px-3 py-1.5 text-sm text-red-300 hover:bg-red-950"
                >
                  Delete scene
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto mt-16 max-w-sm px-6 text-center text-sm text-slate-400">
              <p>A scene is a saved lighting setup: DMX levels, WLED looks, outlets, even a Spotify playlist.</p>
              <p className="mt-2">Set the lights how you want them, then click “Capture current look”. Recall scenes from tiles or timed cues.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
