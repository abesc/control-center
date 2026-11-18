export type IncomingImage = { kind: 'bytes'; bytes: Uint8Array; type: string } | { kind: 'url'; url: string }

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** True while something droppable (a file, a link, a picture from a browser) is dragged over us. */
export function looksLikeImageDrag(dt: DataTransfer): boolean {
  return dt.types.includes('Files') || dt.types.includes('text/uri-list') || dt.types.includes('text/html')
}

/**
 * Pull an image out of a drop or a paste: a file (Finder, Explorer, or the
 * clipboard's image), else the picture's own address. When Chrome drags an
 * image that sits inside a link, the link points to a web page, so the
 * <img src> in the HTML is preferred.
 *
 * Read the strings straight away: a DataTransfer is emptied once the event ends.
 */
export async function imageFrom(dt: DataTransfer): Promise<IncomingImage | null> {
  const html = dt.getData('text/html')
  const uris = dt.getData('text/uri-list')
  const text = dt.getData('text/plain')
  const file = [...dt.files].find((f) => IMAGE_TYPES.includes(f.type))
    ?? [...dt.items].filter((i) => i.kind === 'file' && IMAGE_TYPES.includes(i.type)).map((i) => i.getAsFile()).find(Boolean)
  if (file) return { kind: 'bytes', bytes: new Uint8Array(await file.arrayBuffer()), type: file.type }

  const src = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&')
  if (src && /^(https?:|data:image\/)/i.test(src)) return { kind: 'url', url: src }
  const uri = uris.split(/\r?\n/).find((l) => l && !l.startsWith('#'))
  if (uri && /^(https?:|data:image\/)/i.test(uri)) return { kind: 'url', url: uri }
  if (/^(https?:|data:image\/)/i.test(text.trim())) return { kind: 'url', url: text.trim() }
  return null
}
