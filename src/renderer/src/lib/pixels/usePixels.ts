import { useEffect, useMemo, useState } from 'react'
import type { AppState, PixelStatus } from '@shared/types'
import type { DesktopApi } from '../../../../preload/api'
import { PixelEngine } from './engine'

/** The desktop window's pixel engine, kept in step with settings. Lives as long as the window. */
export function usePixelEngine(api: DesktopApi, state: AppState | null): PixelEngine {
  const engine = useMemo(() => new PixelEngine({ send: (f) => api.sendPixelFrames(f), release: (ids) => api.releasePixels(ids) }), [api])
  const wled = state?.settings.integrations.wled
  const safe = state?.settings.integrations.flashSafe
  useEffect(() => {
    if (wled && safe) engine.configure(wled, safe)
  }, [engine, wled, safe])
  useEffect(() => () => engine.close(), [engine])
  // The popped-out Lights window drives this engine from afar.
  useEffect(() => {
    const offTest = engine.onTest((test) => api.reportPixelTest(test))
    const offControl = api.onPixelControl((msg) => {
      if (msg.type === 'hello') api.reportPixelTest(engine.getTest())
      else if (msg.type === 'test') engine.setTest(msg.test)
      else engine.handBackAll()
    })
    return () => {
      offTest()
      offControl()
    }
  }, [api, engine])
  return engine
}

/** Each pixel device's status from main: reachable, streaming, what WLED reports. */
export function usePixelStatus(api: DesktopApi): Record<string, PixelStatus> {
  const [status, setStatus] = useState<Record<string, PixelStatus>>({})
  useEffect(() => {
    void api.pixelStatus().then(setStatus)
    return api.onPixelStatus(setStatus)
  }, [api])
  return status
}
