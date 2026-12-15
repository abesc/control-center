import type { DesktopApi, UpdateStatus } from '../../../preload/api'
import { label } from './ActionEditor'

const mb = (bytes: number): string => `${Math.round(bytes / 1e6)} MB`
const primary = 'rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50'

/** Settings → Updates: check, download, then quit into the installer. */
export function UpdatesTab({ update, api, playing }: { update: UpdateStatus; api: DesktopApi; playing: boolean }) {
  const { phase, current, latest, sizeBytes = 0, doneBytes = 0, error } = update
  const mac = navigator.platform.startsWith('Mac')
  const percent = sizeBytes ? Math.min(100, Math.round((doneBytes / sizeBytes) * 100)) : 0

  return (
    <section className="flex flex-col items-start gap-3 text-sm">
      <div>
        <span className={label}>This version</span>
        <p className="text-slate-100">Control Center {current}</p>
      </div>

      {phase === 'current' && <p className="text-slate-300">You have the latest version.</p>}

      {phase === 'available' && (
        <>
          <p className="text-slate-100">Version {latest} is ready to download ({mb(sizeBytes)}).</p>
          <button onClick={() => void api.downloadUpdate()} className={primary}>Download {latest}</button>
        </>
      )}

      {phase === 'downloading' && (
        <div className="w-full max-w-sm">
          <p className="mb-2 text-slate-300">Downloading {latest}: {mb(doneBytes)} of {mb(sizeBytes)}</p>
          <div className="h-2 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress">
            <div className="h-full bg-sky-500" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      {phase === 'ready' && (
        <>
          <p className="text-slate-100">Version {latest} is in your Downloads folder.</p>
          <p className="text-slate-400">
            {mac
              ? 'Control Center will quit and the installer will open. Drag Control Center onto Applications and choose Replace, then open it again.'
              : 'Control Center will quit and the installer will open. Follow its steps, then open Control Center again.'}
          </p>
          <button onClick={() => void api.installUpdate()} disabled={playing} className={primary}>Quit and install</button>
          {playing && <p className="text-amber-400">Sounds are playing. Stop them first.</p>}
        </>
      )}

      {error && <p className="text-red-300" role="alert">{error}</p>}

      {phase !== 'downloading' && (
        <button
          onClick={() => void api.checkForUpdate()}
          disabled={phase === 'checking'}
          className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-60"
        >
          {phase === 'checking' ? 'Checking…' : 'Check now'}
        </button>
      )}
      <p className="text-xs text-slate-500">
        Checks GitHub when the app opens and every 6 hours. Nothing downloads or installs until you click. Your settings, boards and sounds stay as they are.
      </p>
    </section>
  )
}
