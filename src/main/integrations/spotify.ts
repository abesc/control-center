import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { shell } from 'electron'
import { SPOTIFY_REDIRECT_URI, type SpotifyAction } from '@shared/types'
import type { SpotifySecrets, Store } from '../store'

const SCOPES = 'user-read-playback-state user-modify-playback-state'
const API = 'https://api.spotify.com/v1'
const CALLBACK = new URL(SPOTIFY_REDIRECT_URI)
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000

export interface SpotifyDevice {
  id: string
  name: string
  type: string
  is_active: boolean
}

const base64url = (b: Buffer): string => b.toString('base64url')

/**
 * Controls Spotify playback on a Spotify Connect device (a phone, desktop app
 * or speaker). Audio never plays inside Control Center. Needs Spotify Premium
 * and a Client ID from the user's own app at developer.spotify.com.
 */
export class SpotifyClient {
  constructor(private readonly store: Store) {}

  // ---- sign in (Authorization Code with PKCE; no client secret) -------------

  async connect(clientId: string): Promise<void> {
    if (!clientId) throw new Error('Spotify: enter your Client ID first')
    const verifier = base64url(randomBytes(48))
    const challenge = base64url(createHash('sha256').update(verifier).digest())
    const state = base64url(randomBytes(16))

    const code = await new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', SPOTIFY_REDIRECT_URI)
        if (url.pathname !== CALLBACK.pathname) return void res.writeHead(404).end()
        const ok = url.searchParams.get('state') === state && url.searchParams.get('code')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(
          `<body style="font-family:system-ui;background:#0b0f17;color:#e2e8f0;padding:3rem">` +
            `<h2>${ok ? 'Spotify connected.' : 'Spotify sign-in failed.'}</h2>` +
            `<p>You can close this tab and go back to Control Center.</p></body>`
        )
        finish(ok ? null : new Error(`Spotify: ${url.searchParams.get('error') ?? 'sign-in failed'}`), ok || '')
      })
      const timer = setTimeout(() => finish(new Error('Spotify: sign-in timed out'), ''), SIGN_IN_TIMEOUT_MS)
      const finish = (err: Error | null, value: string): void => {
        clearTimeout(timer)
        server.close()
        if (err) reject(err)
        else resolve(value)
      }
      server.on('error', (err) => finish(new Error(`Spotify: ${err.message}`), ''))
      server.listen(Number(CALLBACK.port), CALLBACK.hostname, () => {
        const auth = new URL('https://accounts.spotify.com/authorize')
        auth.search = new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          scope: SCOPES,
          redirect_uri: SPOTIFY_REDIRECT_URI,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          state
        }).toString()
        void shell.openExternal(auth.toString())
      })
    })

    const tokens = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: SPOTIFY_REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier
    })
    this.store.setSpotifySecrets({ clientId, ...tokens, refreshToken: tokens.refreshToken!, user: null })
    const me = (await this.api('GET', '/me')) as { display_name?: string; id?: string } | null
    const secrets = this.store.spotifySecrets
    if (secrets) this.store.setSpotifySecrets({ ...secrets, user: me?.display_name || me?.id || null })
  }

  disconnect(): void {
    this.store.setSpotifySecrets(undefined)
  }

  private async tokenRequest(
    params: Record<string, string>
  ): Promise<{ accessToken: string; refreshToken?: string; expiresAt: number }> {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(8000)
    })
    const json = (await res.json().catch(() => ({}))) as any
    if (!res.ok) throw new Error(`Spotify: ${json.error_description ?? json.error ?? `HTTP ${res.status}`}`)
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000
    }
  }

  private async accessToken(force = false): Promise<string> {
    const s = this.store.spotifySecrets
    if (!s) throw new Error('Spotify: not connected (Settings → Spotify)')
    if (!force && s.expiresAt - Date.now() > 60_000) return s.accessToken
    const t = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refreshToken, client_id: s.clientId })
    const next: SpotifySecrets = { ...s, accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: t.refreshToken ?? s.refreshToken }
    this.store.setSpotifySecrets(next)
    return next.accessToken
  }

  private async api(method: string, path: string, body?: unknown, retried = false): Promise<unknown> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken(retried)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000)
    })
    if (res.status === 401 && !retried) return this.api(method, path, body, true)
    const text = await res.text()
    const json = text ? (JSON.parse(text) as any) : null
    if (!res.ok) {
      const reason = json?.error?.reason === 'NO_ACTIVE_DEVICE'
        ? 'no active device. Open Spotify on the speaker or laptop, or pick a device in Settings.'
        : (json?.error?.message ?? `HTTP ${res.status}`)
      throw new Error(`Spotify: ${reason}`)
    }
    return json
  }

  async devices(): Promise<SpotifyDevice[]> {
    const json = (await this.api('GET', '/me/player/devices')) as { devices?: SpotifyDevice[] } | null
    return json?.devices ?? []
  }

  async run(action: SpotifyAction, deviceId: string): Promise<void> {
    const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''
    switch (action.command) {
      case 'play': {
        const uri = parseSpotifyUri(action.uri)
        if (action.uri.trim() && !uri) throw new Error(`Spotify: can't read "${action.uri}"`)
        const body = !uri ? undefined : /^spotify:(track|episode):/.test(uri) ? { uris: [uri] } : { context_uri: uri }
        await this.api('PUT', `/me/player/play${q}`, body)
        return
      }
      case 'pause':
        await this.api('PUT', `/me/player/pause${q}`)
        return
      case 'toggle': {
        const player = (await this.api('GET', '/me/player')) as { is_playing?: boolean } | null
        await this.api('PUT', `/me/player/${player?.is_playing ? 'pause' : 'play'}${q}`)
        return
      }
      case 'next':
        await this.api('POST', `/me/player/next${q}`)
        return
      case 'previous':
        await this.api('POST', `/me/player/previous${q}`)
        return
      case 'volume': {
        const v = Math.max(0, Math.min(100, Math.round(action.volume)))
        await this.api('PUT', `/me/player/volume?volume_percent=${v}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}`)
        return
      }
    }
  }
}

/** Accepts spotify:type:id or an open.spotify.com link; returns a spotify: URI. */
export function parseSpotifyUri(input: string): string | null {
  const s = input.trim()
  if (/^spotify:(track|album|playlist|artist|show|episode):[A-Za-z0-9]+$/.test(s)) return s
  const m = s.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|show|episode)\/([A-Za-z0-9]+)/)
  return m ? `spotify:${m[1]}:${m[2]}` : null
}
