import { useEffect, useState } from 'react'
import type { DeviceAction, IntegrationSettings, Scene, TimedCue } from '@shared/types'
import { ActionEditor, AddActionSelect, field, label } from './ActionEditor'
import { TextInput } from './Field'

interface Props {
  cues: TimedCue[]
  onChange: (cues: TimedCue[]) => void
  /** Where the track is now, if it's playing; enables "Add cue here". */
  positionSec: number | null
  integrations: IntegrationSettings
  scenes: Scene[]
  loadEffects: (deviceId: string) => Promise<string[] | null>
  onTestAction: (action: DeviceAction) => Promise<string | null>
}

export function formatTime(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

/** "1:05.5", "65.5" or "65" -> seconds. */
export function parseTime(text: string): number | null {
  const m = text.trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/)
  if (!m) return null
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2])
}

/** Marks on a track's timeline that fire device actions as it plays. */
export function TimedCues({ cues, onChange, positionSec, integrations, scenes, loadEffects, onTestAction }: Props) {
  const sorted = [...cues].sort((a, b) => a.atSec - b.atSec)
  const update = (id: string, patch: Partial<TimedCue>): void => onChange(cues.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  const add = (atSec: number): void =>
    onChange([...cues, { id: crypto.randomUUID(), atSec: Math.round(atSec * 10) / 10, label: '', actions: [] }])

  return (
    <div>
      <span className={label}>Timed cues</span>
      <p className="mb-2 text-xs text-slate-500">
        Fire lights, outlets or Spotify at set points while this track plays. Tip: play it, then click “Add cue here” on the beat.
      </p>
      <div className="flex flex-col gap-2">
        {sorted.map((cue) => (
          <div key={cue.id} className="rounded-lg border border-slate-800 p-2">
            <div className="mb-2 flex items-center gap-2">
              <TimeInput value={cue.atSec} onCommit={(atSec) => update(cue.id, { atSec })} />
              <TextInput className={`${field.replace('w-full', '')} min-w-0 flex-1`} value={cue.label} placeholder="Label (optional)" onCommit={(l) => update(cue.id, { label: l })} />
              <button onClick={() => onChange(cues.filter((c) => c.id !== cue.id))} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Remove cue">
                ✕
              </button>
            </div>
            <div className="flex flex-col gap-2">
              {cue.actions.map((a, i) => (
                <ActionEditor
                  key={i}
                  action={a}
                  integrations={integrations}
                  scenes={scenes}
                  loadEffects={loadEffects}
                  onChange={(next) => update(cue.id, { actions: cue.actions.map((x, j) => (j === i ? next : x)) })}
                  onRemove={() => update(cue.id, { actions: cue.actions.filter((_, j) => j !== i) })}
                  onTest={() => onTestAction(a)}
                />
              ))}
              <AddActionSelect
                integrations={integrations}
                scenes={scenes}
                placeholder="+ Add to this cue…"
                onAdd={(a) => update(cue.id, { actions: [...cue.actions, a] })}
              />
            </div>
          </div>
        ))}
        <div className="flex gap-2">
          <button
            disabled={positionSec === null}
            onClick={() => positionSec !== null && add(positionSec)}
            className="flex-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-40"
            title={positionSec === null ? 'Play the track to mark its current position' : undefined}
          >
            + Add cue here{positionSec !== null ? ` (${formatTime(positionSec)})` : ''}
          </button>
          <button onClick={() => add(0)} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">+ At 0:00</button>
        </div>
      </div>
    </div>
  )
}

export function TimeInput({ value, onCommit }: { value: number; onCommit: (sec: number) => void }) {
  const [draft, setDraft] = useState(formatTime(value))
  useEffect(() => setDraft(formatTime(value)), [value])
  const commit = (): void => {
    const sec = parseTime(draft)
    if (sec === null) setDraft(formatTime(value))
    else onCommit(sec)
  }
  return (
    <input
      className={`${field.replace('w-full', '')} w-20 shrink-0 font-mono`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label="Cue time"
    />
  )
}
