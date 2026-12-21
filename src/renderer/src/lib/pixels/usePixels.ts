import { useEffect, useMemo, useState } from 'react'
import type { AppState, PixelLive, PixelStatus } from '@shared/types'
import type { DesktopApi } from '../../../../preload/api'
import type { AudioEngine } from '@/audio/engine'
import { type PixelControl, PixelEngine } from './engine'

/** The desktop window's pixel engine, kept in step with settings. Lives as long as the window. */
export function usePixelEngine(api: DesktopApi, state: AppState | null, audio: AudioEngine): PixelEngine {
  const engine = useMemo(
    () => new PixelEngine({ send: (f) => api.sendPixelFrames(f), release: (ids) => api.releasePixels(ids), sound: (cb) => audio.onSoundFrame(cb) }),
    [api, audio]
  )
  const wled = state?.settings.integrations.wled
  const safe = state?.settings.integrations.flashSafe
  const songs = state?.songs
  const lyrics = state?.settings.integrations.lyrics
  const wall = state?.settings.integrations.wall
  useEffect(() => {
    if (wled && safe && songs && lyrics) engine.configure(wled, safe, songs, lyrics, wall)
  }, [engine, wled, safe, songs, lyrics, wall])
  useEffect(() => () => engine.close(), [engine])
  // The popped-out Lights window drives this engine from afar.
  useEffect(() => {
    const offLive = engine.onLive((live) => api.reportPixelLive(live))
    const offControl = api.onPixelControl((msg) => {
      if (msg.type === 'hello') api.reportPixelLive(engine.getLive())
      else engine.command(msg.cmd)
    })
    return () => {
      offLive()
      offControl()
    }
  }, [api, engine])
  return engine
}

/** What the engine (or the relay to it) is drawing, kept current. */
export function usePixelLive(control: PixelControl): PixelLive {
  const [live, setLive] = useState<PixelLive>(control.getLive())
  useEffect(() => {
    setLive(control.getLive())
    return control.onLive(setLive)
  }, [control])
  return live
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
