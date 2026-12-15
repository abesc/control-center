import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, net, shell } from 'electron'
import type { UpdateStatus } from '../preload/api'
import { errorText } from './integrations'

/**
 * Looks for a newer release on GitHub and downloads its installer. The app can't
 * replace itself: macOS only allows that for apps signed with a Developer ID.
 * Nothing downloads or installs without a click, so a show is never interrupted.
 */
const REPO = 'abesc/control-center'
// CC_UPDATE_FEED points at a stand-in for GitHub's "latest release" answer (testing).
const TEST_FEED = process.env.CC_UPDATE_FEED
const FEED = TEST_FEED || `https://api.github.com/repos/${REPO}/releases/latest`
const FIRST_CHECK_MS = 5_000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

interface Asset {
  name: string
  size: number
  browser_download_url: string
  digest?: string | null
}

/** True when version a is newer than b ("0.10.0" > "0.9.2"). */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string): number[] => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** The end of this computer's installer name; see `artifactName` in package.json. */
function installerSuffix(): string {
  if (process.platform === 'win32') return '-win-x64.exe'
  const arm = process.arch === 'arm64' || app.runningUnderARM64Translation
  return `-mac-${arm ? 'arm64' : 'x64'}.dmg`
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject)
  })
}

export class Updates {
  private status: UpdateStatus = { current: app.getVersion(), phase: 'idle' }
  private asset: Asset | null = null
  private file: string | null = null

  constructor(private readonly onChange: (s: UpdateStatus) => void) {}

  get(): UpdateStatus {
    return this.status
  }

  /** Checks shortly after launch, then every few hours. Development runs only check when asked. */
  start(): void {
    if (!app.isPackaged && !TEST_FEED) return
    setTimeout(() => void this.check(false), FIRST_CHECK_MS)
    setInterval(() => void this.check(false), CHECK_EVERY_MS)
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, error: undefined, ...patch }
    this.onChange(this.status)
  }

  /** `asked`: someone pressed the button, so say why a check failed. Background checks fail quietly (the laptop may be offline). */
  async check(asked: boolean): Promise<void> {
    const before = this.status.phase
    if (before === 'checking' || before === 'downloading') return
    // A downloaded update stays ready; only a click on Check now looks past it.
    if (before === 'ready' && !asked) return
    if (asked) this.set({ phase: 'checking' })
    try {
      const res = await net.fetch(FEED, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000)
      })
      if (!res.ok) throw new Error(res.status === 404 ? 'No releases found on GitHub.' : `GitHub answered with error ${res.status}.`)
      const release = (await res.json()) as { tag_name: string; assets: Asset[] }
      const latest = release.tag_name.replace(/^v/, '')
      if (before === 'ready' && latest === this.status.latest) return this.set({ phase: 'ready' })
      this.file = null
      this.asset = null
      if (!isNewer(latest, this.status.current)) return this.set({ phase: 'current', latest })
      const asset = release.assets.find((a) => a.name.endsWith(installerSuffix()))
      if (!asset) throw new Error(`Version ${latest} has no installer for this computer.`)
      this.asset = asset
      this.set({ phase: 'available', latest, sizeBytes: asset.size })
    } catch (err) {
      if (asked) this.set({ phase: before, error: `Couldn't check for updates. ${errorText(err)}` })
    }
  }

  async download(): Promise<void> {
    const asset = this.asset
    if (!asset || this.status.phase !== 'available') return
    // Fixed folder and a bare file name, whatever the release calls it.
    const dest = join(app.getPath('downloads'), basename(asset.name))
    const part = `${dest}.part`
    this.set({ phase: 'downloading', doneBytes: 0 })
    try {
      if (!TEST_FEED && !asset.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`)) {
        throw new Error('The download link isn’t from this app’s releases.')
      }
      const want = asset.digest?.startsWith('sha256:') ? asset.digest.slice(7) : null
      if (!want) throw new Error('The release has no checksum to verify.')
      if (!existsSync(dest) || (await sha256(dest)) !== want) {
        const res = await net.fetch(asset.browser_download_url, { cache: 'no-store' })
        if (!res.ok || !res.body) throw new Error(`GitHub answered with error ${res.status}.`)
        const out = await open(part, 'w')
        try {
          let done = 0
          let shown = 0
          const reader = res.body.getReader()
          for (;;) {
            const { done: end, value } = await reader.read()
            if (end) break
            await out.writeFile(value)
            done += value.length
            if (Date.now() - shown > 200) {
              shown = Date.now()
              this.set({ doneBytes: done })
            }
          }
        } finally {
          await out.close()
        }
        if ((await sha256(part)) !== want) throw new Error('The file didn’t arrive intact. Try again.')
        await rename(part, dest)
      }
      this.file = dest
      this.set({ phase: 'ready', doneBytes: undefined })
    } catch (err) {
      await rm(part, { force: true })
      this.set({ phase: 'available', doneBytes: undefined, error: `Couldn't download the update. ${errorText(err)}` })
    }
  }

  /** Opens the installer and quits, because a running app can't be replaced. */
  async install(): Promise<void> {
    if (this.status.phase !== 'ready' || !this.file) return
    const problem = existsSync(this.file) ? await shell.openPath(this.file) : 'The installer is no longer in Downloads.'
    if (problem) return this.set({ phase: 'available', error: problem })
    app.quit()
  }
}
