import { useEffect, useMemo, useState } from 'react'
import type { AppState, PixelTest } from '@shared/types'
import { LightsDock } from '@/components/LightsDock'
import type { PixelControl, PixelFrames } from '@/lib/pixels/engine'
import { applyTheme } from '@/lib/theme'

const api = window.cc!

/** A relay to the pixel engine, which lives in the desktop window. */
function remotePixels(): PixelControl {
  let test: PixelTest | null = null
  const listeners = new Set<(t: PixelTest | null) => void>()
  api.onPixelTest((t) => {
    test = t
    listeners.forEach((f) => f(t))
  })
  api.sendPixelControl({ type: 'hello' })
  return {
    complete: false,
    getTest: () => test,
    setTest: (t) => api.sendPixelControl({ type: 'test', test: t }),
    handBackAll: () => api.sendPixelControl({ type: 'handBack' }),
    onTest: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    subscribe: (cb) => api.onPixelFrames((f) => f && cb(new Map(Object.entries(f)) as PixelFrames))
  }
}

/** The Lights panel popped out into its own window (lights.html), e.g. on a second screen. */
export function LightsWindow() {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    void api.getState().then(setState)
    return api.onState(setState)
  }, [])
  const theme = state?.settings.theme
  useEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme?.background, theme?.accent, theme?.accentText])
  const pixels = useMemo(remotePixels, [])

  // Stop All and Fade All work from this window too; other keys belong to the main window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest('input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable=true]')) return
      if (e.code === 'Escape') api.sendCommand({ type: 'stopAll', hard: true })
      else if (e.code === 'Backquote') api.sendCommand({ type: 'stopAll', hard: false })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!state) return null
  return (
    <div className="h-full">
      <LightsDock state={state} api={api} pixels={pixels} windowed onClose={() => window.close()} />
    </div>
  )
}
