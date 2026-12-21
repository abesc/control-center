import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '@shared/types'
import { PixelPreview } from '@/components/PixelPreview'
import { usePixelStatus } from '@/lib/pixels/usePixels'

const api = window.cc!

/** The popout window: just the rig, as big as the window, for a second screen. */
export function PixelsWindow() {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    void api.getState().then(setState)
    return api.onState(setState)
  }, [])
  const status = usePixelStatus(api)
  const subscribe = useCallback(
    (cb: (f: Map<string, Uint8Array> | null) => void) => api.onPixelFrames((f) => cb(f ? new Map(Object.entries(f)) : null)),
    []
  )
  if (!state) return null
  const devices = state.settings.integrations.wled.filter((d) => d.pixels)
  return (
    <div className="h-full bg-black p-2">
      {devices.length ? (
        <PixelPreview devices={devices} subscribe={subscribe} status={status} />
      ) : (
        <p className="p-6 text-sm text-slate-400">No pixel devices yet (Settings → Lighting).</p>
      )}
    </div>
  )
}
