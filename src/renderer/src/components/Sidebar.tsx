import { useMemo, useState } from 'react'
import type { Board } from '@shared/types'

interface Props {
  boards: Board[]
  activeId: string | null
  onSelect: (id: string) => void
  onCreate: (name: string) => void
}

/** Boards grouped by parent folder, with an optional tag filter. */
export function Sidebar({ boards, activeId, onSelect, onCreate }: Props) {
  const [tag, setTag] = useState<string | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const hiddenCount = boards.filter((b) => b.hidden).length
  const tags = useMemo(() => [...new Set(boards.flatMap((b) => b.tags))].sort(), [boards])
  const visible = boards.filter((b) => (showHidden || !b.hidden || b.id === activeId) && (!tag || b.tags.includes(tag)))
  const groups = useMemo(() => {
    const m = new Map<string, Board[]>()
    for (const b of visible) m.set(b.group, [...(m.get(b.group) ?? []), b])
    return [...m.entries()]
  }, [visible])

  return (
    <nav className="flex w-56 shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-800 bg-slate-950 p-3" aria-label="Boards">
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map((t) => (
            <button
              key={t}
              onClick={() => setTag(tag === t ? null : t)}
              className={`rounded-full px-2 py-0.5 text-xs ${tag === t ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      {groups.map(([group, list]) => (
        <div key={group}>
          {group && <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{group}</p>}
          {list.map((b) => (
            <button
              key={b.id}
              onClick={() => onSelect(b.id)}
              className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm ${
                b.id === activeId ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-900'
              }`}
            >
              <span className={`truncate ${b.hidden ? 'italic opacity-60' : ''}`}>
                {b.label}
                {b.hidden && <span className="sr-only"> (hidden)</span>}
              </span>
              <span className="text-xs text-slate-500">{b.tileIds.length}</span>
            </button>
          ))}
        </div>
      ))}
      {hiddenCount > 0 && (
        <button onClick={() => setShowHidden((v) => !v)} className="px-2 text-left text-xs text-slate-500 hover:text-slate-300">
          {showHidden ? 'Hide hidden boards' : `${hiddenCount} hidden board${hiddenCount === 1 ? '' : 's'} · Show`}
        </button>
      )}
      <div className="mt-auto">
        {naming === null ? (
          <button onClick={() => setNaming('')} className="w-full rounded-md px-2 py-1.5 text-left text-sm text-slate-400 hover:bg-slate-900">
            + New board
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (naming.trim()) onCreate(naming.trim())
              setNaming(null)
            }}
          >
            <input
              autoFocus
              value={naming}
              onChange={(e) => setNaming(e.target.value)}
              onBlur={() => setNaming(null)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
              placeholder="Board name"
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm"
            />
            <p className="mt-1 px-1 text-[11px] text-slate-500">Also makes a folder in the library.</p>
          </form>
        )}
      </div>
    </nav>
  )
}
