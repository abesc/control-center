import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clipboard, nativeImage, net } from 'electron'
import type { ImageResult } from '@shared/types'

const WIKIMEDIA_API = 'https://commons.wikimedia.org/w/api.php'
const BRAVE_API = 'https://api.search.brave.com/res/v1/images/search'
// Wikimedia asks API clients to identify themselves. Generic on purpose: no personal details.
const API_HEADERS = { 'User-Agent': 'ControlCenter-Soundboard/0.1 (Electron app)' }
const MAX_BYTES = 15 * 1024 * 1024
/** Tiles never need more than this; bigger photos are scaled down when saved. */
const MAX_EDGE_PX = 800
const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }

/**
 * fetch that waits and retries when a service says to slow down (HTTP 429),
 * honoring Retry-After, up to a few times.
 */
async function politeFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    if (res.status !== 429 || attempt >= 4) return res
    const retryAfter = Number(res.headers.get('retry-after'))
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt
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

/** The automatic lookup searches for the meme, not the literal words. */
export function memeQuery(title: string): string {
  return `meme ${queryFromTitle(title)}`
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
}

const isGifUrl = (u: string): boolean => /\.gif($|[?#])/i.test(u)

// ---- search ------------------------------------------------------------------

/**
 * Brave Search images (needs a free API key). Photos only: GIFs are dropped.
 * SafeSearch is strict: this runs at a summer camp.
 */
async function searchBrave(query: string, key: string, limit: number): Promise<ImageResult[]> {
  const params = new URLSearchParams({ q: query, count: String(Math.min(50, limit * 2)), safesearch: 'strict' })
  const res = await politeFetch(`${BRAVE_API}?${params}`, { headers: { Accept: 'application/json', 'X-Subscription-Token': key } }, 10000)
  if (res.status === 401 || res.status === 403) throw new Error('Image search: the Brave API key was refused (Settings → Appearance)')
  if (!res.ok) throw new Error(`Image search: HTTP ${res.status}`)
  const json = (await res.json()) as { results?: any[] }
  return (json.results ?? [])
    .filter((r) => r.thumbnail?.src && !isGifUrl(r.properties?.url ?? '') && !isGifUrl(r.thumbnail.src))
    .slice(0, limit)
    .map((r, i) => ({
      id: `brave-${i}-${r.properties?.url ?? r.thumbnail.src}`,
      title: String(r.title ?? query),
      imageUrl: r.properties?.url ?? r.thumbnail.src,
      // Brave serves a proxied copy; it's the fallback when the original site refuses.
      fallbackUrl: r.thumbnail.src,
      thumbUrl: r.thumbnail.src,
      pageUrl: String(r.url ?? ''),
      license: 'Found with Brave Search; check the source before reuse',
      author: String(r.source ?? r.meta_url?.hostname ?? '')
    }))
}

/** Wikimedia Commons: freely licensed and keyless, but literal. The fallback without a Brave key. */
async function searchWikimedia(query: string, limit: number): Promise<ImageResult[]> {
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
  const res = await politeFetch(`${WIKIMEDIA_API}?${params}`, { headers: API_HEADERS }, 10000)
  if (!res.ok) throw new Error(`Image search: HTTP ${res.status}`)
  const json = (await res.json()) as { query?: { pages?: Record<string, any> } }
  return Object.values(json.query?.pages ?? {})
    .sort((a, b) => a.index - b.index)
    .map((p): ImageResult | null => {
      const ii = p.imageinfo?.[0]
      // Photos only: no GIFs, nothing that isn't a still image.
      if (!ii?.thumburl || !['image/jpeg', 'image/png', 'image/webp'].includes(ii.mime)) return null
      const meta = ii.extmetadata ?? {}
      return {
        id: String(p.pageid),
        title: String(p.title).replace(/^File:/, '').replace(/\.[^.]+$/, ''),
        imageUrl: ii.thumburl,
        thumbUrl: String(ii.thumburl).replace(/\/\d+px-/, '/250px-'),
        pageUrl: ii.descriptionurl,
        license: stripHtml(meta.LicenseShortName?.value ?? ''),
        author: stripHtml(meta.Artist?.value ?? '')
      }
    })
    .filter((r): r is ImageResult => r !== null)
}

export async function searchImages(query: string, braveKey: string, limit = 12): Promise<ImageResult[]> {
  return braveKey ? searchBrave(query, braveKey, limit) : searchWikimedia(query, limit)
}

// ---- downloading and saving ----------------------------------------------------

/**
 * Download an image from any web address. Uses Electron's network stack, which
 * looks like Chrome to websites, so sites that turn away scripts still answer.
 */
async function download(url: string, allowGif: boolean): Promise<{ data: Buffer; type: string }> {
  if (url.startsWith('data:')) {
    const m = url.match(/^data:(image\/[a-z+]+);base64,(.*)$/i)
    if (!m) throw new Error('That pasted image could not be read')
    return check(Buffer.from(m[2], 'base64'), m[1].toLowerCase(), allowGif)
  }
  if (!/^https?:\/\//i.test(url)) throw new Error('Not a web address (http or https)')
  const res = await net.fetch(url, { signal: AbortSignal.timeout(20000) } as RequestInit)
  if (!res.ok) throw new Error(`Image download: HTTP ${res.status}`)
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  return check(Buffer.from(await res.arrayBuffer()), type, allowGif)
}

function check(data: Buffer, type: string, allowGif: boolean): { data: Buffer; type: string } {
  if (!EXT[type]) throw new Error(type.startsWith('text/') ? 'That link is a web page, not an image. Copy the image itself.' : `Not a supported image (${type || 'unknown type'})`)
  if (type === 'image/gif' && !allowGif) throw new Error('GIFs are skipped')
  if (data.length > MAX_BYTES) throw new Error('Image is too large (over 15 MB)')
  return { data, type }
}

/** Write an image into the store, scaling big JPEG/PNG photos down to tile size. */
function store(data: Buffer, type: string, imagesDir: string): string {
  mkdirSync(imagesDir, { recursive: true })
  let out = data
  let ext = EXT[type]
  if (type === 'image/jpeg' || type === 'image/png') {
    const img = nativeImage.createFromBuffer(data)
    const { width, height } = img.getSize()
    if (!img.isEmpty() && Math.max(width, height) > MAX_EDGE_PX) {
      const scaled = width >= height ? img.resize({ width: MAX_EDGE_PX, quality: 'best' }) : img.resize({ height: MAX_EDGE_PX, quality: 'best' })
      out = type === 'image/png' ? scaled.toPNG() : scaled.toJPEG(88)
    }
  }
  const name = `${randomUUID()}${ext}`
  writeFileSync(join(imagesDir, name), out)
  return name
}

/** Thumbnails for the picker, as data URLs (the app window can't load web images directly). */
export async function thumbnails(results: ImageResult[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const queue = [...results]
  const worker = async (): Promise<void> => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      try {
        const { data, type } = await download(r.thumbUrl, false)
        out[r.id] = `data:${type};base64,${data.toString('base64')}`
      } catch {
        /* skip a thumbnail that fails */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return out
}

/** Save a search result. Falls back to the search engine's copy if the original site refuses. */
export async function saveImage(result: ImageResult, imagesDir: string): Promise<{ name: string; credit: string }> {
  let got: { data: Buffer; type: string }
  try {
    got = await download(result.imageUrl, false)
  } catch (err) {
    if (!result.fallbackUrl) throw err
    got = await download(result.fallbackUrl, false)
  }
  const credit = [`“${result.title}”`, result.author && `from ${result.author}`, result.license, result.pageUrl].filter(Boolean).join(' · ')
  return { name: store(got.data, got.type, imagesDir), credit }
}

/** An image dropped or pasted as a web address (or data: URL). */
export async function saveFromUrl(url: string, imagesDir: string): Promise<{ name: string; credit: string }> {
  const { data, type } = await download(url.trim(), true)
  return { name: store(data, type, imagesDir), credit: url.startsWith('data:') ? 'Pasted image' : `From ${url.trim()}` }
}

/** An image file dropped from Finder or Explorer (bytes read in the window). */
export function saveFromBytes(bytes: Uint8Array, type: string, imagesDir: string): { name: string; credit: string } {
  const { data } = check(Buffer.from(bytes), type.toLowerCase(), true)
  return { name: store(data, type.toLowerCase(), imagesDir), credit: 'Added image (dropped or pasted)' }
}

/**
 * Whatever is on the clipboard: an image (Chrome's Copy Image) or a link to
 * one (Copy Image Address).
 */
export async function saveFromClipboard(imagesDir: string): Promise<{ name: string; credit: string }> {
  // Electron 45's clipboard follows the web Clipboard API: items with typed blobs.
  for (const item of await clipboard.read()) {
    const type = item.types.find((t) => EXT[t])
    if (!type) continue
    const blob = (await item.getType(type)) as Blob
    const { data } = check(Buffer.from(await blob.arrayBuffer()), type, true)
    return { name: store(data, type, imagesDir), credit: 'Pasted image' }
  }
  const text = (await clipboard.readText()).trim()
  if (/^(https?:|data:image\/)/i.test(text)) return saveFromUrl(text, imagesDir)
  throw new Error('The clipboard has no image. In Chrome, right-click a picture → Copy Image, then paste.')
}
