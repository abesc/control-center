import { useState } from 'react'
import type { ImageResult } from '@shared/types'
import { field } from './ActionEditor'

interface Props {
  defaultQuery: string
  search: (query: string) => Promise<{ results?: ImageResult[]; thumbs?: Record<string, string>; error?: string }>
  onPick: (result: ImageResult) => Promise<string | null>
  onClose: () => void
}

/** Search Wikimedia Commons for a freely licensed image and put it on the tile. */
export function ImagePicker({ defaultQuery, search, onPick, onClose }: Props) {
  const [query, setQuery] = useState(defaultQuery)
  const [results, setResults] = useState<ImageResult[] | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (): Promise<void> => {
    if (!query.trim()) return
    setBusy(true)
    setStatus('Searching…')
    const r = await search(query.trim())
    setBusy(false)
    if (r.error) return setStatus(r.error)
    setResults(r.results ?? [])
    setThumbs(r.thumbs ?? {})
    setStatus(r.results?.length ? null : 'No images found. Try other words.')
  }

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900 p-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <input className={field} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Image search" />
        <button disabled={busy} className="rounded-md bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">
          Search
        </button>
        <button type="button" onClick={onClose} className="px-1 text-slate-400 hover:text-slate-200" aria-label="Close image search">✕</button>
      </form>
      {status && <p className="mt-2 text-xs text-slate-400">{status}</p>}
      {results && results.length > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {results.map((r) => (
            <button
              key={r.id}
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                setStatus('Saving…')
                const err = await onPick(r)
                setBusy(false)
                if (err) setStatus(err)
                else onClose()
              }}
              title={`${r.title}${r.author ? ` · ${r.author}` : ''} · ${r.license}`}
              className="aspect-square overflow-hidden rounded-md bg-slate-800 hover:ring-2 hover:ring-sky-400"
            >
              {thumbs[r.id] ? <img src={thumbs[r.id]} alt={r.title} className="h-full w-full object-cover" /> : <span className="text-[10px] text-slate-500">{r.title}</span>}
            </button>
          ))}
        </div>
      )}
      <p className="mt-2 text-[10px] text-slate-500">Free-licensed images from Wikimedia Commons. The credit is saved with the tile.</p>
    </div>
  )
}
