import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, ClientMessage, LyricsLive, PlaybackState, ServerMessage, WallShow } from '@shared/types'
import { currentRemoteKey, serverHost, setRemoteKey } from './media'
import { applyTheme } from './theme'

export type ConnectionStatus = 'connecting' | 'open' | 'closed' | 'unauthorized'

/** Close code the server uses for a wrong password. */
const WRONG_PASSWORD = 4001

/** State and commands for the tablet remote, over the app's WebSocket. */
export function useRemote() {
  const [state, setState] = useState<AppState | null>(null)
  const [playback, setPlayback] = useState<PlaybackState>({})
  const [lyrics, setLyrics] = useState<LyricsLive | null>(null)
  /** The wall extras; a running countdown ends at endsAt on this device's clock (from the time left when it arrived). */
  const [wall, setWall] = useState<{ live: WallShow; endsAt: number | null } | null>(null)
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const socket = useRef<WebSocket | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stopped = false
    let retry = 500
    let timer: ReturnType<typeof setTimeout>
    const connect = (): void => {
      setStatus('connecting')
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const ws = new WebSocket(`${proto}://${serverHost}/ws?key=${encodeURIComponent(currentRemoteKey())}`)
      socket.current = ws
      ws.onopen = () => {
        retry = 500
        setStatus('open')
      }
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data as string) as ServerMessage
        if (msg.type === 'state') {
          setState(msg.state)
          applyTheme(msg.state.settings.theme)
        }
        else if (msg.type === 'playback') setPlayback(msg.playback)
        else if (msg.type === 'lyrics') setLyrics(msg.live)
        else if (msg.type === 'wall')
          setWall(msg.live ? { live: msg.live, endsAt: msg.live.kind === 'countdown' && msg.live.endsAt !== null ? Date.now() + (msg.leftMs ?? 0) : null } : null)
      }
      ws.onclose = (e) => {
        if (stopped) return
        if (e.code === WRONG_PASSWORD) return setStatus('unauthorized')
        setStatus('closed')
        timer = setTimeout(connect, retry)
        retry = Math.min(retry * 2, 5000)
      }
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      socket.current?.close()
    }
  }, [attempt])

  const login = useCallback((key: string) => {
    setRemoteKey(key)
    setAttempt((n) => n + 1)
  }, [])

  const send = useCallback((msg: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(msg))
  }, [])

  return { state, playback, lyrics, wall, status, send, login }
}
