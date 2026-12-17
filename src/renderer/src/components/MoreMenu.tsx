import { useEffect, useRef, useState, type ReactNode } from 'react'

/** The header's ⋯ menu: holds whatever the window is too narrow to show (see lib/useHeaderFit.ts). */
export function MoreMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (): void => setOpen(false)
    const onDown = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    // Esc closes the menu and still stops all sounds.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
    }
  }, [open])
  return (
    <div ref={root} className="relative hidden shrink-0 group-data-[fit~=cue]/bar:block">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`h-8 w-8 rounded-md text-base ${open ? 'bg-sky-600 text-white' : 'bg-slate-800 hover:bg-slate-700'}`}
        title="More controls"
        aria-label="More controls"
        aria-expanded={open}
      >
        ⋯
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 flex w-max flex-col gap-3 rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
