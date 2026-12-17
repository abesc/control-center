import { useLayoutEffect, useState } from 'react'

/**
 * What the desktop header gives up as the window narrows, in this order. Each name is added to the
 * header's `data-fit` until everything fits, and elements react with `group-data-[fit~=name]/bar:`.
 * Master volume, Fade All and Stop All never give way.
 */
const STEPS = [
  'cue', // cue volume moves to the ⋯ menu
  'title', // the app's name goes
  'size', // tile size moves to the ⋯ menu
  'labels', // tool buttons become icons
  'short', // shorter sliders
  'board', // board volume moves to the ⋯ menu
  'compact' // help, MIDI mapping and scenes move to the ⋯ menu; buttons tighten
]

/** Fits the header to its width. `key` is anything that changes what's in the header. */
export function useHeaderFit(key: unknown): (el: HTMLElement | null) => void {
  const [header, setHeader] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!header) return
    const fit = (): void => {
      for (let n = 0; n <= STEPS.length; n++) {
        header.dataset.fit = STEPS.slice(0, n).join(' ')
        const end = header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight)
        if (header.lastElementChild!.getBoundingClientRect().right <= end + 0.5) return
      }
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(header)
    return () => observer.disconnect()
  }, [header, key])
  return setHeader
}
