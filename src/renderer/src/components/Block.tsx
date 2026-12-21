import type { ReactNode } from 'react'

/** A labeled section of a Lights panel, so each part reads as its own thing. A green dot marks the one that's live. */
export function Block({
  title,
  live = false,
  actions,
  className = '',
  children
}: {
  title: string
  live?: boolean
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`flex min-h-0 flex-col gap-1.5 rounded-lg border p-2 ${live ? 'border-emerald-700/70 bg-emerald-950/20' : 'border-slate-800 bg-slate-900/40'} ${className}`} aria-label={title}>
      <div className="flex min-h-6 items-center gap-1.5">
        {live && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" title="On now" />}
        <h3 className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</h3>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
      {children}
    </section>
  )
}
