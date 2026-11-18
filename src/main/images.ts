import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ImageResult } from '@shared/types'

const API = 'https://commons.wikimedia.org/w/api.php'
// Wikimedia asks API clients to identify themselves. Generic on purpose: no personal details.
const HEADERS = { 'User-Agent': 'ControlCenter-Soundboard/0.1 (Electron app)' }
const MAX_BYTES = 8 * 1024 * 1024
const TYPES: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }

/**
 * fetch that waits and retries when Wikimedia says to slow down (HTTP 429),
 * honoring Retry-After, up to a few times.
 */
async function politeFetch(url: string, timeoutMs: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) })
    if (res.status !== 429 || attempt >= 4) return res
    const retryAfter = Number(res.headers.get('retry-after'))
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 3000 * 2 ** attempt
    await new Promise((r) => setTimeout(r, Math.min(waitMs, 60000)))
  }
}

/** "Zombie Nation - Kernkraft 400 (Stadium Remix)" -> "Zombie Nation Kernkraft 400" */
export function queryFromTitle(title: string): string {
  return title
    .replace(/[([{].*?[)\]}]/g, ' ')
    .replace(/[_\-–—.:;,!?#"'*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
}

/**
 * Search Wikimedia Commons for freely licensed photos and images (no API key).
 * Each result carries its license and author, kept on the tile as a credit.
 */
export async function searchImages(query: string, limit = 12): Promise<ImageResult[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|mime|extmetadata',
    iiurlwidth: '500',
    iiextmetadatafilter: 'Artist|LicenseShortName'
  })
  const res = await politeFetch(`${API}?${params}`, 10000)
  if (!res.ok) throw new Error(`Image search: HTTP ${res.status}`)
  const json = (await res.json()) as { query?: { pages?: Record<string, any> } }
  const pages = Object.values(json.query?.pages ?? {}).sort((a, b) => a.index - b.index)
  return pages
    .map((p): ImageResult | null => {
      const ii = p.imageinfo?.[0]
      if (!ii?.thumburl || !TYPES[ii.mime]) return null
      const meta = ii.extmetadata ?? {}
      return {
        id: String(p.pageid),
        title: String(p.title).replace(/^File:/, '').replace(/\.[^.]+$/, ''),
        imageUrl: ii.thumburl,
        // Commons serves standard thumbnail widths; 250 is the small one.
        thumbUrl: String(ii.thumburl).replace(/\/\d+px-/, '/250px-'),
        pageUrl: ii.descriptionurl,
        license: stripHtml(meta.LicenseShortName?.value ?? ''),
        author: stripHtml(meta.Artist?.value ?? '')
      }
    })
    .filter((r): r is ImageResult => r !== null)
}

async function fetchImage(url: string): Promise<{ data: Buffer; type: string }> {
  const res = await politeFetch(url, 15000)
  if (!res.ok) throw new Error(`Image download: HTTP ${res.status}`)
  const type = (res.headers.get('content-type') ?? '').split(';')[0]
  if (!TYPES[type]) throw new Error(`Image download: not an image (${type})`)
  const data = Buffer.from(await res.arrayBuffer())
  if (data.length > MAX_BYTES) throw new Error('Image download: too large')
  return { data, type }
}

/** Thumbnails for the picker, as data URLs (the app window can't load web images directly). */
export async function thumbnails(results: ImageResult[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const queue = [...results]
  const worker = async (): Promise<void> => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      try {
        const { data, type } = await fetchImage(r.thumbUrl)
        out[r.id] = `data:${type};base64,${data.toString('base64')}`
      } catch {
        /* skip a thumbnail that fails */
      }
    }
  }
  await Promise.all([worker(), worker()])
  return out
}

/** Download a chosen image into the app's image store. Returns the stored file name and credit. */
export async function saveImage(result: ImageResult, imagesDir: string): Promise<{ name: string; credit: string }> {
  const { data, type } = await fetchImage(result.imageUrl)
  mkdirSync(imagesDir, { recursive: true })
  const name = `${randomUUID()}${TYPES[type]}`
  writeFileSync(join(imagesDir, name), data)
  const credit = [`“${result.title}”`, result.author && `by ${result.author}`, result.license, result.pageUrl].filter(Boolean).join(' · ')
  return { name, credit }
}
