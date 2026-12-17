import { net } from 'electron'
import type { FreesoundResult, FreesoundSearch } from '@shared/types'

/**
 * Freesound.org search, with the user's own free API key. Downloads use the
 * site's high-quality MP3 previews (about 128 kbps): fetching the original
 * files would need each user to sign in with OAuth.
 */
// CC_FREESOUND_API points at a stand-in server (testing).
const TEST_API = process.env.CC_FREESOUND_API
const API = TEST_API || 'https://freesound.org/apiv2'
const MAX_BYTES = 60 * 1024 * 1024

interface ApiSound {
  id: number
  name: string
  username: string
  license: string
  duration: number
  url: string
  previews: Record<string, string>
  images?: Record<string, string>
}

const LICENSE_FILTER: Record<FreesoundSearch['license'], string> = {
  cc0: 'license:"Creative Commons 0"',
  credit: 'license:("Creative Commons 0" OR "Attribution")',
  any: ''
}

/** The API gives a Creative Commons link; older answers give the name. */
function licenseName(license: string): string {
  if (/publicdomain\/zero|creative commons 0/i.test(license)) return 'CC0'
  if (/by-nc|noncommercial/i.test(license)) return 'CC BY-NC'
  if (/\/by\/|^attribution$/i.test(license)) return 'CC BY'
  if (/sampling/i.test(license)) return 'Sampling+'
  return license
}

export async function searchFreesound(s: FreesoundSearch, key: string): Promise<{ results: FreesoundResult[]; more: boolean }> {
  const filter = [LICENSE_FILTER[s.license], s.maxSec ? `duration:[0 TO ${s.maxSec}]` : ''].filter(Boolean).join(' ')
  const params = new URLSearchParams({
    query: s.query,
    page: String(s.page),
    page_size: '30',
    fields: 'id,name,username,license,duration,url,previews,images'
  })
  if (filter) params.set('filter', filter)
  // The key goes in a header, so it never ends up in a logged address.
  const res = await net.fetch(`${API}/search/?${params}`, {
    headers: { Accept: 'application/json', Authorization: `Token ${key}` },
    signal: AbortSignal.timeout(15_000)
  })
  if (res.status === 401 || res.status === 403) throw new Error('Freesound refused the API key.')
  if (res.status === 429) throw new Error('Freesound’s request limit was reached. Try again in a minute, or tomorrow if it continues.')
  if (!res.ok) throw new Error(`Freesound answered with error ${res.status}.`)
  const data = (await res.json()) as { next: string | null; results: ApiSound[] }
  return {
    more: !!data.next,
    results: data.results
      .filter((r) => r.previews?.['preview-hq-mp3'])
      .map((r) => ({
        id: r.id,
        name: r.name,
        user: r.username,
        license: licenseName(r.license),
        durationSec: r.duration,
        pageUrl: r.url,
        previewUrl: r.previews['preview-hq-mp3'],
        waveformUrl: r.images?.waveform_l ?? r.images?.waveform_m
      }))
  }
}

export async function downloadFreesound(r: FreesoundResult): Promise<Buffer> {
  const url = new URL(r.previewUrl)
  if (!TEST_API && !(url.protocol === 'https:' && /(^|\.)freesound\.org$/.test(url.hostname))) {
    throw new Error('That download link isn’t on freesound.org.')
  }
  const res = await net.fetch(url.href, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`Freesound answered with error ${res.status}.`)
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('That sound is too large.')
  const bytes = Buffer.from(await res.arrayBuffer())
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('That download was empty or too large.')
  return bytes
}

/** "Rimshot then maraca. Ping.wav" → a name any computer can store. */
export function soundFileName(name: string): string {
  const clean = name
    .replace(/\.(wav|aiff?|flac|ogg|mp3|m4a)$/i, '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim()
  return `${clean || 'Freesound'}.mp3`
}

export function soundCredit(r: FreesoundResult): string {
  return `“${r.name}” by ${r.user}, ${r.license}, ${r.pageUrl}`
}
