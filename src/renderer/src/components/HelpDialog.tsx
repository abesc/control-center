import { useEffect } from 'react'
import type { TourName } from '@/lib/tour'

const mac = navigator.platform.startsWith('Mac')
const mod = mac ? '⌘' : 'Ctrl+'
const KEYS: [string, string][] = [
  ['Esc', 'Stop All: cut every sound'],
  ['`', 'Fade All: bring every sound down'],
  ['Space', 'GO, while the cue list is open'],
  [`${mod}+ / ${mod}−`, 'Bigger or smaller tiles'],
  [`${mod}\\`, 'Show or hide the board list']
]

/** The ? button: repeat a tour, or look up a key. */
export function HelpDialog({ onTour, onClose }: { onTour: (name: TourName) => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const card = 'flex-1 rounded-lg bg-slate-800 p-4 text-left hover:bg-slate-700'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={onClose}>
      <div role="dialog" aria-label="Help" className="w-full max-w-lg rounded-xl border border-slate-700 bg-slate-950 p-5" onPointerDown={(e) => e.stopPropagation()}>
        <div className="flex items-center">
          <h2 className="flex-1 font-semibold">Help</h2>
          <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Close">✕</button>
        </div>
        <div className="mt-4 flex gap-3">
          <button onClick={() => onTour('app')} className={card} autoFocus>
            <span className="block text-sm font-medium text-slate-100">Tour the app</span>
            <span className="mt-1 block text-xs text-slate-400">Playing sounds, editing tiles, cue lists</span>
          </button>
          <button onClick={() => onTour('settings')} className={card}>
            <span className="block text-sm font-medium text-slate-100">Tour the settings</span>
            <span className="mt-1 block text-xs text-slate-400">What each tab is for, and what to set first</span>
          </button>
        </div>
        <h3 className="mt-6 text-sm font-semibold">Keyboard shortcuts</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {KEYS.map(([k, what]) => (
            <div key={k} className="contents">
              <dt><kbd className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-200">{k}</kbd></dt>
              <dd className="text-slate-300">{what}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-slate-500">Give any tile its own key in Edit mode.</p>
      </div>
    </div>
  )
}
