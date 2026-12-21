import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, renameSync } from 'node:fs'
import { copyFile, mkdir, open, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { AUDIO_EXTENSIONS } from '@shared/types'
import type { FileInfo, Store } from './store'

const SAMPLE_BYTES = 64 * 1024

/**
 * Watches the library folder. Any audio file dropped into it, or into a
 * subfolder, shows up on the board for that folder; no import step.
 */
export class Library {
  private watcher: FSWatcher | null = null
  private root: string | null = null

  constructor(private readonly store: Store) {}

  get path(): string | null {
    return this.root
  }

  /** Resolve a library-relative path, refusing anything that escapes the folder. */
  resolve(relPath: string): string | null {
    if (!this.root) return null
    const full = join(this.root, relPath)
    const rel = relative(this.root, full)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
    return full
  }

  /**
   * Copy a sound into a board's folder, never over another file: a taken name
   * gets a number ("Song 2.mp3"). Copies under a hidden name first, which the
   * watcher ignores, so a half-copied file never shows up as a tile.
   */
  async copyTo(relPath: string, boardId: string): Promise<{ path: string; size: number; mtimeMs: number }> {
    const from = this.resolve(relPath)
    if (!from) throw new Error('The sound library folder isn’t set')
    if (!existsSync(from)) throw new Error('The sound file is missing')
    return this.place(boardId, basename(from), (tmp) => copyFile(from, tmp, constants.COPYFILE_FICLONE))
  }

  /** Save a downloaded sound into a board's folder, with the same care as copyTo. */
  async save(bytes: Buffer, fileName: string, boardId: string): Promise<{ path: string; size: number; mtimeMs: number }> {
    return this.place(boardId, basename(fileName), (tmp) => writeFile(tmp, bytes))
  }

  private async place(boardId: string, fileName: string, write: (tmp: string) => Promise<void>): Promise<{ path: string; size: number; mtimeMs: number }> {
    const dir = boardId ? this.resolve(boardId) : this.root
    if (!dir) throw new Error('The sound library folder isn’t set')
    await mkdir(dir, { recursive: true })
    const ext = extname(fileName)
    const base = basename(fileName, ext)
    const tmp = join(dir, `.copying-${randomUUID()}${ext}`)
    try {
      await write(tmp)
      const s = await stat(tmp)
      let name = base + ext
      for (let n = 2; existsSync(join(dir, name)); n++) name = `${base} ${n}${ext}`
      renameSync(tmp, join(dir, name))
      return { path: boardId ? `${boardId}/${name}` : name, size: s.size, mtimeMs: s.mtimeMs }
    } finally {
      await rm(tmp, { force: true })
    }
  }

  private lastRecheck = 0

  /** Hide tiles whose files were deleted without the watcher noticing (checked when the app comes to the front). */
  recheck(): void {
    const root = this.root
    if (!root || Date.now() - this.lastRecheck < 2000) return
    this.lastRecheck = Date.now()
    this.store.recheckFiles((rel) => existsSync(join(root, rel)))
  }

  async start(root: string | null): Promise<void> {
    await this.stop()
    this.root = root
    if (!root || !existsSync(root)) {
      this.store.markAllMissing()
      return
    }

    const seen = new Set<string>()
    let ready = false
    const toRel = (p: string): string => relative(root, p).split(sep).join('/')

    const watcher = watch(root, {
      ignored: (p, stats) => {
        const name = p.split(sep).pop() ?? ''
        if (name.startsWith('.') && p !== root) return true
        return !!stats?.isFile() && !AUDIO_EXTENSIONS.includes(extname(p).toLowerCase())
      },
      // Wait for large copies to finish before reading the file.
      awaitWriteFinish: { stabilityThreshold: 600, pollInterval: 100 },
      depth: 8
    })
    this.watcher = watcher

    const onFile = async (p: string): Promise<void> => {
      const rel = toRel(p)
      try {
        const info = await fingerprint(p, rel)
        if (this.watcher !== watcher) return
        if (!ready) seen.add(rel)
        this.store.fileSeen(info, (other) => existsSync(join(root, other)))
      } catch (err) {
        console.warn('Could not read', p, err)
      }
    }

    // Count files still being fingerprinted so the initial scan only
    // completes after all of them.
    let pending = 0
    let scanned = false
    const settle = (): void => {
      if (scanned && pending === 0 && !ready) {
        ready = true
        this.store.scanComplete(seen)
      }
    }
    const track = (p: string): void => {
      pending++
      void onFile(p).finally(() => {
        pending--
        settle()
      })
    }

    watcher
      .on('add', track)
      .on('change', track)
      .on('unlink', (p) => this.store.fileGone(toRel(p)))
      .on('ready', () => {
        scanned = true
        settle()
      })
      .on('error', (err) => console.error('Library watcher error:', err))
  }

  async stop(): Promise<void> {
    const w = this.watcher
    this.watcher = null
    if (w) await w.close()
  }
}

/** Size plus a hash of the first and last 64 KB: fast, and stable across renames. */
async function fingerprint(fullPath: string, relPath: string): Promise<FileInfo> {
  const s = await stat(fullPath)
  const hash = createHash('sha1').update(String(s.size))
  const fh = await open(fullPath, 'r')
  try {
    const head = Buffer.alloc(Math.min(SAMPLE_BYTES, s.size))
    await fh.read(head, 0, head.length, 0)
    hash.update(head)
    if (s.size > SAMPLE_BYTES * 2) {
      const tail = Buffer.alloc(SAMPLE_BYTES)
      await fh.read(tail, 0, SAMPLE_BYTES, s.size - SAMPLE_BYTES)
      hash.update(tail)
    }
  } finally {
    await fh.close()
  }
  return { path: relPath, fingerprint: hash.digest('hex'), size: s.size, mtimeMs: s.mtimeMs }
}
