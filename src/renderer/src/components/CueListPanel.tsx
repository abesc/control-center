import { useEffect, useState } from 'react'
import {
  type AppState,
  type Cue,
  type CueContinue,
  type CueList,
  type CueStopOthers,
  type PlaybackState,
  ACTION_ICONS,
  CUE_CONTINUE_LABELS,
  CUE_STOP_LABELS,
  cueLabel
} from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PendingCue } from '@/lib/useCues'
import { ActionEditor, AddActionSelect, field, label } from './ActionEditor'
import { CUE_TILE_MIME } from './BoardGrid'
import { NumberInput, TextInput } from './Field'

/** Drag data type for a cue being moved within the list. */
const CUE_ROW_MIME = 'application/x-cc-cue'

interface Props {
  state: AppState
  api: DesktopApi
  playback: PlaybackState
  cues: {
    go: () => void
    step: (delta: number) => void
    standbyAt: (index: number) => void
    pending: PendingCue | null
    cancelPending: () => void
  }
  loadEffects: (deviceId: string) => Promise<string[] | null>
  /** Drag mode: tiles on the board drag into the list instead of playing. */
  cueDrag: boolean
  onCueDrag: (on: boolean) => void
  onClose: () => void
}

function newCue(tileId: string | null): Cue {
  return { id: crypto.randomUUID(), label: '', notes: '', tileId, stopOthers: 'none', actions: [], continue: 'manual', waitSec: 0 }
}

/**
 * The show's running order. GO (the button, Space, the tablet, Companion or a
 * MIDI pad) fires the standby cue and moves standby down one.
 */
export function CueListPanel({ state, api, playback, cues, loadEffects, cueDrag, onCueDrag, onClose }: Props) {
  const list = state.cueLists.find((l) => l.id === state.activeCueListId)
  const [editing, setEditing] = useState(false)
  const [openCueId, setOpenCueId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => setConfirmDelete(false), [list?.id, editing])
  // Drag mode belongs to editing: leaving Edit (or closing the panel) ends it.
  useEffect(() => {
    if (!editing || !list) onCueDrag(false)
  }, [editing, list?.id, onCueDrag])
  useEffect(() => () => onCueDrag(false), [onCueDrag])

  /** Where a dragged tile or cue would land: before this row (cues.length = at the end). */
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const dropIndexAt = (ol: HTMLElement, y: number): number => {
    const rows = [...ol.querySelectorAll<HTMLElement>('[data-cue-row]')]
    const i = rows.findIndex((r) => {
      const box = r.getBoundingClientRect()
      return y < box.top + box.height / 2
    })
    return i < 0 ? rows.length : i
  }
  const accepts = (dt: DataTransfer): boolean =>
    (cueDrag && dt.types.includes(CUE_TILE_MIME)) || (editing && dt.types.includes(CUE_ROW_MIME))

  const onDrop = (dt: DataTransfer, at: number): void => {
    if (!list) return
    const standbyId = list.cues[list.standby]?.id
    const tileId = dt.getData(CUE_TILE_MIME)
    let next: Cue[]
    if (tileId) {
      next = [...list.cues]
      next.splice(at, 0, newCue(tileId))
    } else {
      const from = Number(dt.getData(CUE_ROW_MIME))
      if (!Number.isInteger(from) || !list.cues[from]) return
      next = [...list.cues]
      const [moved] = next.splice(from, 1)
      next.splice(at > from ? at - 1 : at, 0, moved)
    }
    // Standby stays on the same cue; a cue dropped right at standby becomes the standby cue.
    // At the top (nothing fired yet, e.g. while building the list), it stays at the top.
    let standby = standbyId ? next.findIndex((c) => c.id === standbyId) : next.length
    if (tileId && at === list.standby) standby = at
    if (list.standby === 0) standby = 0
    void api.updateCueList(list.id, { cues: next, standby })
  }

  // Redraw the auto-GO countdown.
  const [, setNow] = useState(0)
  useEffect(() => {
    if (!cues.pending?.fireAt) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [cues.pending?.fireAt])

  const createList = async (): Promise<void> => {
    await api.createCueList(`Cue list ${state.cueLists.length + 1}`)
    setEditing(true)
  }

  return (
    <aside className="flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-950" aria-label="Cue list">
      <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-2">
        {state.cueLists.length > 0 ? (
          <select
            value={list?.id ?? ''}
            onChange={(e) => {
              if (e.target.value === '__new') return void createList()
              void api.setActiveCueList(e.target.value)
            }}
            className={`${field} min-w-0 flex-1`}
            aria-label="Cue list"
          >
            {state.cueLists.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
            <option value="__new">+ New cue list…</option>
          </select>
        ) : (
          <h2 className="flex-1 text-sm font-semibold">Cue list</h2>
        )}
        {list && (
          <button
            onClick={() => {
              setEditing((x) => !x)
              setOpenCueId(null)
            }}
            className={`rounded-md px-3 py-1.5 text-sm ${editing ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
        <button onClick={onClose} className="rounded px-2 py-1 text-slate-400 hover:bg-slate-800" aria-label="Close the cue list" title="Close the cue list">
          ✕
        </button>
      </div>

      {!list ? (
        <div className="px-6 py-10 text-center text-sm text-slate-400">
          <p>A cue list is your running order. Line up sounds and lighting changes, then press GO (or Space) to fire them one after another.</p>
          <button onClick={() => void createList()} className="mt-5 rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500">
            Make a cue list
          </button>
        </div>
      ) : (
        <>
          <GoBlock list={list} state={state} cues={cues} />
          {editing && (
            <div className="flex flex-col gap-2 border-b border-slate-800 px-3 py-3">
              <label>
                <span className={label}>List name</span>
                <TextInput className={field} value={list.name} onCommit={(name) => void api.updateCueList(list.id, { name })} />
              </label>
              <button
                onClick={() => {
                  if (!confirmDelete) return setConfirmDelete(true)
                  void api.deleteCueList(list.id)
                  setEditing(false)
                }}
                className={`self-start rounded-md px-2 py-1 text-xs ${confirmDelete ? 'bg-red-700 text-white' : 'text-red-300 hover:bg-red-950'}`}
              >
                {confirmDelete ? 'Click again to delete this list' : 'Delete cue list'}
              </button>
            </div>
          )}
          <ol
            className={`min-h-0 flex-1 overflow-y-auto py-1 ${cueDrag ? 'bg-sky-950/20' : ''}`}
            onDragOver={(e) => {
              if (!accepts(e.dataTransfer)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = e.dataTransfer.types.includes(CUE_TILE_MIME) ? 'copy' : 'move'
              setDropIndex(dropIndexAt(e.currentTarget, e.clientY))
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropIndex(null)
            }}
            onDrop={(e) => {
              if (!accepts(e.dataTransfer)) return
              e.preventDefault()
              onDrop(e.dataTransfer, dropIndexAt(e.currentTarget, e.clientY))
              setDropIndex(null)
            }}
          >
            {list.cues.map((cue, i) => (
              <CueRow
                key={cue.id}
                cue={cue}
                index={i}
                list={list}
                state={state}
                playing={!!(cue.tileId && playback[cue.tileId])}
                pending={cues.pending?.listId === list.id && cues.pending.index === i}
                editing={editing}
                open={editing && openCueId === cue.id}
                onClick={() => (editing ? setOpenCueId(openCueId === cue.id ? null : cue.id) : cues.standbyAt(i))}
                api={api}
                loadEffects={loadEffects}
                dropBefore={dropIndex === i}
                onDragEnd={() => setDropIndex(null)}
              />
            ))}
            {dropIndex !== null && dropIndex >= list.cues.length && <li className="mx-3 my-1 h-0.5 rounded bg-sky-400" aria-hidden />}
            {cueDrag && !list.cues.length && (
              <li className="mx-3 my-2 rounded-lg border-2 border-dashed border-sky-700 px-4 py-8 text-center text-sm text-sky-300">Drop tiles here</li>
            )}
            {!list.cues.length && !editing && (
              <li className="px-6 py-8 text-center text-sm text-slate-500">No cues yet. Click Edit to add some.</li>
            )}
            {list.standby >= list.cues.length && list.cues.length > 0 && !editing && (
              <li className="px-4 py-3 text-center text-xs uppercase tracking-wide text-slate-500">End of list</li>
            )}
          </ol>
          {editing && (
            <div className="flex flex-col gap-2 border-t border-slate-800 p-3">
              <div className="flex gap-2">
                <button
                  onClick={() => onCueDrag(!cueDrag)}
                  className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${cueDrag ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
                  title="Drag tiles from the board into the list. Tiles don’t play while this is on."
                  aria-pressed={cueDrag}
                >
                  {cueDrag ? 'Done dragging' : '✋ Drag cues'}
                </button>
              <AddCueSelect
                state={state}
                onAdd={(tileId) => {
                  const cue = newCue(tileId)
                  void api.updateCueList(list.id, { cues: [...list.cues, cue] })
                  setOpenCueId(tileId ? null : cue.id)
                }}
              />
              </div>
              <p className="text-xs text-slate-500">
                {cueDrag
                  ? 'Drag tiles from the board to where they go in the list.'
                  : 'Click a cue to change it, or drag it to reorder. A cue can play a sound, change the lights, or both.'}
              </p>
            </div>
          )}
        </>
      )}
    </aside>
  )
}

function GoBlock({ list, state, cues }: { list: CueList; state: AppState; cues: Props['cues'] }) {
  const cue = list.cues[list.standby]
  const p = cues.pending?.listId === list.id ? cues.pending : null
  const waitingTile = p?.waitingForTile ? state.tiles[p.waitingForTile] : undefined
  return (
    <div className="flex flex-col gap-2 border-b border-slate-800 px-3 py-3">
      <div className="flex items-stretch gap-2">
        <button
          onClick={cues.go}
          disabled={!cue}
          className="flex-1 rounded-lg bg-emerald-600 py-4 text-2xl font-black tracking-widest text-white shadow hover:bg-emerald-500 active:scale-[0.98] disabled:bg-slate-800 disabled:text-slate-500"
          title="Fire the standby cue (Space)"
        >
          GO
        </button>
        <div className="flex flex-col gap-1">
          <button onClick={() => cues.step(-1)} className="flex-1 rounded-md bg-slate-800 px-3 text-sm hover:bg-slate-700" title="Previous cue" aria-label="Previous cue">▲</button>
          <button onClick={() => cues.step(1)} className="flex-1 rounded-md bg-slate-800 px-3 text-sm hover:bg-slate-700" title="Skip to the next cue" aria-label="Next cue">▼</button>
        </div>
      </div>
      <div className="flex items-baseline gap-2 text-sm">
        <span className="text-xs uppercase tracking-wide text-slate-500">Standby</span>
        <span className="min-w-0 flex-1 truncate font-medium text-slate-100">
          {cue ? `${list.standby + 1}. ${cueLabel(cue, state.tiles)}` : list.cues.length ? 'End of list' : 'No cues'}
        </span>
        {list.standby > 0 && (
          <button onClick={() => cues.standbyAt(0)} className="shrink-0 rounded px-1.5 text-xs text-slate-400 hover:bg-slate-800" title="Back to the first cue">
            ⤒ Top
          </button>
        )}
      </div>
      {cue?.notes && <p className="rounded-md bg-amber-950/50 px-2 py-1 text-xs text-amber-200">{cue.notes}</p>}
      {p && (
        <div className="flex items-center gap-2 rounded-md bg-sky-950/60 px-2 py-1 text-xs text-sky-200">
          <span className="flex-1">
            {waitingTile
              ? `Auto-GO when “${waitingTile.title}” ends`
              : `Auto-GO in ${Math.max(0, ((p.fireAt ?? 0) - Date.now()) / 1000).toFixed(1)} s`}
          </span>
          <button onClick={cues.cancelPending} className="rounded px-1.5 hover:bg-sky-900">Cancel</button>
        </div>
      )}
    </div>
  )
}

interface RowProps {
  cue: Cue
  index: number
  list: CueList
  state: AppState
  playing: boolean
  pending: boolean
  editing: boolean
  open: boolean
  onClick: () => void
  api: DesktopApi
  loadEffects: (deviceId: string) => Promise<string[] | null>
  /** Show the drop line above this row. */
  dropBefore?: boolean
  onDragEnd?: () => void
}

function CueRow({ cue, index, list, state, playing, pending, editing, open, onClick, api, loadEffects, dropBefore, onDragEnd }: RowProps) {
  const standby = index === list.standby
  const done = index < list.standby
  const tile = cue.tileId ? state.tiles[cue.tileId] : undefined
  const missing = cue.tileId !== null && !tile
  // Full-row fills. Green: this cue's sound is playing now. Grey: the upcoming (standby) cue.
  const tone: 'playing' | 'standby' | null = editing ? null : playing ? 'playing' : standby ? 'standby' : null
  const rowBg =
    tone === 'playing' ? 'bg-emerald-600 text-white shadow-[inset_6px_0_0_var(--color-emerald-300)]'
    : tone === 'standby' ? 'bg-slate-600 text-white shadow-[inset_6px_0_0_var(--color-slate-300)]'
    : open ? 'bg-slate-900' : ''
  const sub = tone ? 'text-white/80' : 'text-slate-500'
  return (
    <li data-cue-row className={`relative my-px transition-colors ${rowBg}`}>
      {dropBefore && <span className="absolute -top-1 left-1 right-1 z-10 h-0.5 rounded bg-sky-400" aria-hidden />}
      <button
        onClick={onClick}
        draggable={editing}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(CUE_ROW_MIME, String(index))
        }}
        onDragEnd={onDragEnd}
        className={`flex w-full items-start gap-2 py-2.5 pl-3 pr-3 text-left ${tone ? '' : 'hover:bg-slate-900/70'} ${editing ? 'cursor-grab' : ''} ${done && !tone ? 'opacity-50' : ''}`}
      >
        <span className={`w-6 shrink-0 text-right text-sm tabular-nums ${tone ? 'font-bold text-white' : 'text-slate-500'}`}>
          {tone === 'standby' ? '▶' : index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={`truncate text-sm ${tone ? 'font-semibold text-white' : 'text-slate-100'}`}>{cueLabel(cue, state.tiles)}</span>
            {playing && editing && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" title="Playing" />}
          </span>
          <span className={`flex flex-wrap items-center gap-x-2 text-xs ${sub}`}>
            {missing && <span className="text-amber-400">sound missing</span>}
            {cue.label.trim() && tile && <span className="truncate">🔊 {tile.title}</span>}
            {cue.stopOthers !== 'none' && <span>{cue.stopOthers === 'fade' ? 'fades others' : 'cuts others'}</span>}
            {cue.actions.length > 0 && <span>{cue.actions.map((a) => ACTION_ICONS[a.type]).join(' ')}</span>}
            {cue.continue !== 'manual' && (
              <span className={tone ? '' : pending ? 'text-sky-300' : 'text-sky-500'} title={CUE_CONTINUE_LABELS[cue.continue]}>
                ↧ auto{cue.continue === 'afterEnd' ? ' after end' : ''}{cue.waitSec ? ` +${cue.waitSec}s` : ''}
              </span>
            )}
          </span>
          {cue.notes && !editing && <span className={`block truncate text-xs ${tone ? 'text-white/90' : 'text-amber-300/80'}`}>{cue.notes}</span>}
        </span>
        {tone && (
          <span className={`shrink-0 self-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${tone === 'playing' ? 'bg-emerald-800/70' : 'bg-slate-800/60'}`}>
            {tone === 'playing' ? 'Playing' : 'Next'}
          </span>
        )}
      </button>
      {open && <CueEditor cue={cue} index={index} list={list} state={state} api={api} loadEffects={loadEffects} />}
    </li>
  )
}

function CueEditor({ cue, index, list, state, api, loadEffects }: Omit<RowProps, 'playing' | 'pending' | 'editing' | 'open' | 'onClick' | 'dropBefore' | 'onDragEnd'>) {
  const save = (patch: Partial<Cue>): void =>
    void api.updateCueList(list.id, { cues: list.cues.map((c) => (c.id === cue.id ? { ...c, ...patch } : c)) })
  const move = (delta: number): void => {
    const to = index + delta
    if (to < 0 || to >= list.cues.length) return
    const cues = [...list.cues]
    ;[cues[index], cues[to]] = [cues[to], cues[index]]
    void api.updateCueList(list.id, { cues })
  }
  const tile = cue.tileId ? state.tiles[cue.tileId] : undefined
  return (
    <div className="flex flex-col gap-3 border-t border-slate-800 px-3 pb-3 pt-3">
      <label>
        <span className={label}>Name</span>
        <TextInput className={field} value={cue.label} placeholder={tile?.title ?? 'e.g. Lights to blue'} onCommit={(v) => save({ label: v })} />
      </label>
      <label>
        <span className={label}>Sound</span>
        <TileSelect state={state} value={cue.tileId} onChange={(tileId) => save({ tileId })} />
      </label>
      <label>
        <span className={label}>Sounds already playing</span>
        <select className={field} value={cue.stopOthers} onChange={(e) => save({ stopOthers: e.target.value as CueStopOthers })}>
          {Object.entries(CUE_STOP_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <div>
        <span className={label}>Also run</span>
        <div className="flex flex-col gap-2">
          {cue.actions.map((a, i) => (
            <ActionEditor
              key={i}
              action={a}
              integrations={state.settings.integrations}
              scenes={state.scenes}
              loadEffects={loadEffects}
              onChange={(next) => save({ actions: cue.actions.map((x, j) => (j === i ? next : x)) })}
              onRemove={() => save({ actions: cue.actions.filter((_, j) => j !== i) })}
              onTest={() => api.testAction(a)}
            />
          ))}
          <AddActionSelect
            integrations={state.settings.integrations}
            scenes={state.scenes}
            placeholder="+ Add a scene, lights, outlet or Spotify…"
            onAdd={(a) => save({ actions: [...cue.actions, a] })}
          />
        </div>
      </div>
      <div className="flex gap-2">
        <label className="flex-1">
          <span className={label}>Then</span>
          <select className={field} value={cue.continue} onChange={(e) => save({ continue: e.target.value as CueContinue })}>
            {Object.entries(CUE_CONTINUE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        {cue.continue !== 'manual' && (
          <label className="w-24">
            <span className={label}>Wait (s)</span>
            <NumberInput className={field} min={0} max={3600} step={0.5} decimals={1} value={cue.waitSec} onCommit={(v) => save({ waitSec: v })} />
          </label>
        )}
      </div>
      {cue.continue === 'afterEnd' && tile?.actions.some((a) => a.type === 'audio' && a.loop) && (
        <p className="text-xs text-amber-400">This sound loops, so it never ends on its own. The auto-GO waits until it’s stopped.</p>
      )}
      <label>
        <span className={label}>Notes for the operator</span>
        <TextInput className={field} value={cue.notes} placeholder="e.g. when the speaker says “welcome”" onCommit={(v) => save({ notes: v })} />
      </label>
      <div className="flex flex-wrap gap-1">
        <button onClick={() => move(-1)} disabled={index === 0} className="rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-40">↑ Up</button>
        <button onClick={() => move(1)} disabled={index === list.cues.length - 1} className="rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-40">↓ Down</button>
        <button
          onClick={() => {
            const cues = [...list.cues]
            cues.splice(index + 1, 0, { ...structuredClone(cue), id: crypto.randomUUID() })
            void api.updateCueList(list.id, { cues })
          }}
          className="rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700"
        >
          Duplicate
        </button>
        <button
          onClick={() =>
            void api.updateCueList(list.id, {
              cues: list.cues.filter((c) => c.id !== cue.id),
              standby: index < list.standby ? list.standby - 1 : list.standby
            })
          }
          className="ml-auto rounded-md px-2 py-1 text-xs text-red-300 hover:bg-red-950"
        >
          Delete cue
        </button>
      </div>
    </div>
  )
}

/** Tiles grouped by board, for picking a cue's sound. */
function tileGroups(state: AppState) {
  return state.boards
    .map((b) => ({ board: b, tiles: b.tileIds.map((id) => state.tiles[id]).filter(Boolean) }))
    .filter((g) => g.tiles.length)
}

function TileSelect({ state, value, onChange }: { state: AppState; value: string | null; onChange: (id: string | null) => void }) {
  return (
    <select className={field} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">None (lights and actions only)</option>
      {value && !state.tiles[value] && <option value={value}>Missing sound</option>}
      {tileGroups(state).map(({ board, tiles }) => (
        <optgroup key={board.id} label={board.group ? `${board.group} / ${board.label}` : board.label}>
          {tiles.map((t) => (
            <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ''}{t.title}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function AddCueSelect({ state, onAdd }: { state: AppState; onAdd: (tileId: string | null) => void }) {
  return (
    <select
      className={field}
      value=""
      onChange={(e) => {
        if (e.target.value === '') return
        onAdd(e.target.value === '__none' ? null : e.target.value)
      }}
    >
      <option value="">+ Add a cue…</option>
      <option value="__none">Lights / actions only (no sound)</option>
      {tileGroups(state).map(({ board, tiles }) => (
        <optgroup key={board.id} label={board.group ? `${board.group} / ${board.label}` : board.label}>
          {tiles.map((t) => (
            <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ''}{t.title}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
