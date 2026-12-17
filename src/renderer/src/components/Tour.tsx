import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { TourStep } from '@/lib/tour'

interface Box { left: number; top: number; width: number; height: number }

const GAP = 12
const PAD = 6

/** Where the card goes: beside the lit-up part if there's room, else over its lower half. */
function place(box: Box | null, card: { width: number; height: number }): { left: number; top: number } {
  const W = window.innerWidth
  const H = window.innerHeight
  const clampX = (x: number): number => Math.max(GAP, Math.min(W - card.width - GAP, x))
  const clampY = (y: number): number => Math.max(GAP, Math.min(H - card.height - GAP, y))
  if (!box) return { left: (W - card.width) / 2, top: (H - card.height) / 2 }
  const right = box.left + box.width
  const bottom = box.top + box.height
  const midX = clampX(box.left + box.width / 2 - card.width / 2)
  const midY = clampY(box.top + box.height / 2 - card.height / 2)
  if (H - bottom >= card.height + GAP * 2) return { left: midX, top: bottom + GAP }
  if (box.top >= card.height + GAP * 2) return { left: midX, top: box.top - card.height - GAP }
  if (W - right >= card.width + GAP * 2) return { left: right + GAP, top: midY }
  if (box.left >= card.width + GAP * 2) return { left: box.left - card.width - GAP, top: midY }
  return { left: midX, top: clampY(bottom - card.height - GAP) }
}

/**
 * A walkthrough: dims the window except for one part, and explains it. The lit
 * part still works, so people can try it; the dimmed parts don't take clicks.
 */
export function Tour({ step, index, count, onBack, onNext, onClose, nextLabel, alternative }: {
  step: TourStep
  index: number
  count: number
  onBack: (() => void) | null
  onNext: () => void
  onClose: () => void
  nextLabel: string
  /** A second choice beside Next, on the last step. */
  alternative?: { label: string; run: () => void }
}) {
  const [box, setBox] = useState<Box | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [size, setSize] = useState({ width: 360, height: 200 })

  // Panels open, slide in and scroll, so keep following the target.
  useEffect(() => {
    let frame = 0
    let last = ''
    if (step.target) document.querySelector(step.target)?.scrollIntoView({ block: 'nearest' })
    const follow = (): void => {
      const r = step.target ? document.querySelector(step.target)?.getBoundingClientRect() : undefined
      const b = r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
      const key = JSON.stringify(b) + window.innerWidth + window.innerHeight
      if (key !== last) {
        last = key
        setBox(b)
      }
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [step])

  useLayoutEffect(() => {
    if (card.current) setSize({ width: card.current.offsetWidth, height: card.current.offsetHeight })
    next.current?.focus({ preventScroll: true })
  }, [step])

  const hole = box && {
    left: Math.max(0, box.left - PAD),
    top: Math.max(0, box.top - PAD),
    right: Math.min(window.innerWidth, box.left + box.width + PAD),
    bottom: Math.min(window.innerHeight, box.top + box.height + PAD)
  }
  const shade = 'fixed bg-black/65'

  return (
    <>
      {hole ? (
        <>
          <div className={`${shade} inset-x-0 top-0 z-[60]`} style={{ height: hole.top }} />
          <div className={`${shade} inset-x-0 bottom-0 z-[60]`} style={{ top: hole.bottom }} />
          <div className={`${shade} left-0 z-[60]`} style={{ top: hole.top, height: hole.bottom - hole.top, width: hole.left }} />
          <div className={`${shade} right-0 z-[60]`} style={{ top: hole.top, height: hole.bottom - hole.top, left: hole.right }} />
          <div
            className="pointer-events-none fixed z-[60] rounded-lg ring-2 ring-sky-400"
            style={{ left: hole.left, top: hole.top, width: hole.right - hole.left, height: hole.bottom - hole.top }}
          />
        </>
      ) : (
        <div className={`${shade} inset-0 z-[60]`} />
      )}
      <div
        ref={card}
        role="dialog"
        aria-label={step.title}
        className="fixed z-[61] w-[360px] rounded-xl border border-slate-600 bg-slate-900 p-5 shadow-2xl"
        style={place(box, size)}
      >
        <div className="flex items-start gap-3">
          <h2 className="flex-1 text-base font-semibold text-slate-100">{step.title}</h2>
          <button onClick={onClose} className="-mr-2 -mt-1 rounded px-2 py-1 text-slate-400 hover:bg-slate-800" aria-label="End the tour">✕</button>
        </div>
        <div aria-live="polite">
          {step.text.map((p) => <p key={p} className="mt-2 text-sm leading-relaxed text-slate-300">{p}</p>)}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <span className="flex-1 text-xs tabular-nums text-slate-500">{index + 1} of {count}</span>
          {onBack && <button onClick={onBack} className="rounded-md px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">Back</button>}
          {alternative && <button onClick={alternative.run} className="rounded-md px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">{alternative.label}</button>}
          <button ref={next} onClick={onNext} className="rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500">{nextLabel}</button>
        </div>
      </div>
    </>
  )
}
