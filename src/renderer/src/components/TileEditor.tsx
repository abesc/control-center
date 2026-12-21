import { useEffect, useState } from 'react'
import {
  type AudioAction,
  type DeviceAction,
  type IntegrationSettings,
  type Scene,
  type SecondClick,
  type SoundLights,
  type Tile,
  type TilePlayback,
  type ClickSettings,
  type ImageResult,
  type TileDisplay,
  type TileSize,
  effectiveSecondClick,
  isLongSound,
  levelGainDb,
  SECOND_CLICK_LABELS,
  TILE_COLORS
} from '@shared/types'
import { ActionEditor, AddActionSelect } from './ActionEditor'
import { TimedCues } from './TimedCues'
import { TrimEditor } from './TrimEditor'
import { ImagePicker } from './ImagePicker'
import { imageUrl } from '@/lib/media'
import { describeMidi, type MidiLearnTarget } from '@/lib/useMidi'
import { NumberInput, TextInput } from './Field'
import { comboFromEvent, formatHotkey, RESERVED_HOTKEYS } from '@/lib/hotkeys'

interface Props {
  tile: Tile
  tiles: Record<string, Tile>
  integrations: IntegrationSettings
  scenes: Scene[]
  level: { enabled: boolean; targetLufs: number }
  clicks: ClickSettings
  displayDefaults: TileDisplay
  onSearchImages: (query: string) => Promise<{ results?: ImageResult[]; thumbs?: Record<string, string>; error?: string }>
  onUseImage: (result: ImageResult) => Promise<string | null>
  imageSearch: 'brave' | 'wikimedia'
  imageBusy: boolean
  onImageUrl: (url: string) => void
  onPasteImage: () => void
  onDropImage: (dt: DataTransfer) => void
  midi: { devices: string[]; learning: MidiLearnTarget | null; learn: (t: MidiLearnTarget | null) => void }
  playback?: TilePlayback
  cuePlayback?: TilePlayback
  getWaveform: (tileId: string) => Promise<{ peaks: number[]; durationSec: number }>
  onPreviewFrom: (sec: number) => void
  onStopPreview: () => void
  loadEffects: (deviceId: string) => Promise<string[] | null>
  onChange: (patch: Partial<Tile>) => void
  onChooseImage: () => void
  onReveal: () => void
  onPreview: () => void
  onTestAction: (action: DeviceAction) => Promise<string | null>
  /** The other boards, to copy this tile to. */
  otherBoards: { id: string; label: string }[]
  onCopyTo: (boardId: string) => void
  /** Open this tile in the trim timeline. */
  onTrim: () => void
  /** Only for custom tiles. */
  onDelete: () => void
  onClose: () => void
  /** The editor captures keys while recording a hotkey. */
  onRecordingChange: (recording: boolean) => void
}

const field = 'w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100'
const label = 'mb-1 block text-xs font-medium uppercase tracking-wide text-slate-400'

export function TileEditor({
  tile,
  tiles,
  integrations,
  scenes,
  level,
  clicks,
  displayDefaults,
  onSearchImages,
  onUseImage,
  imageSearch,
  imageBusy,
  onImageUrl,
  onPasteImage,
  onDropImage,
  midi,
  playback,
  cuePlayback,
  getWaveform,
  onPreviewFrom,
  onStopPreview,
  loadEffects,
  onChange,
  onChooseImage,
  onReveal,
  onPreview,
  onTestAction,
  otherBoards,
  onCopyTo,
  onTrim,
  onDelete,
  onClose,
  onRecordingChange
}: Props) {
  const custom = tile.boardId !== undefined
  const shown = tile.display ?? displayDefaults
  // Changing the menu's key after each copy gives a fresh, empty one.
  const [copies, setCopies] = useState(0)
  const [searching, setSearching] = useState(false)
  useEffect(() => setSearching(false), [tile.id])
  const audio = tile.actions.find((a): a is AudioAction => a.type === 'audio')
  const [recording, setRecording] = useState(false)
  const [title, setTitle] = useState(tile.title)
  useEffect(() => setTitle(tile.title), [tile.id, tile.title])

  const setAudio = (patch: Partial<AudioAction>): void =>
    onChange({ actions: tile.actions.map((a) => (a.type === 'audio' ? { ...a, ...patch } : a)) })

  useEffect(() => {
    onRecordingChange(recording)
    if (!recording) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') return setRecording(false)
      if (e.code === 'Backspace' || e.code === 'Delete') {
        onChange({ hotkey: null })
        return setRecording(false)
      }
      const combo = comboFromEvent(e)
      if (!combo || RESERVED_HOTKEYS.has(combo)) return
      onChange({ hotkey: combo })
      setRecording(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, onChange, onRecordingChange])

  const clash = tile.hotkey
    ? Object.values(tiles).find((t) => t.id !== tile.id && t.hotkey === tile.hotkey)
    : undefined

  return (
    // Along the bottom, at a fixed height, so opening it or going from tile to tile never resizes or moves the board.
    <section className="cc-dock-in flex h-[44vh] max-h-[420px] shrink-0 flex-col border-t border-slate-800 bg-slate-950" aria-label="Edit tile">
      <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex min-w-0 flex-1 basis-0 items-center gap-2">
          <h2 className="shrink-0 text-sm font-semibold text-slate-100">Edit tile</h2>
          <p className="min-w-0 truncate text-xs text-slate-500" title={tile.path}>{custom ? 'Custom tile (no sound file)' : tile.path}</p>
        </div>
        {tile.soundCredit && (
          <p className="min-w-0 max-w-72 select-text truncate text-xs text-slate-500" title={`Sound: ${tile.soundCredit}`}>Sound: {tile.soundCredit}</p>
        )}
        {audio && !custom && (
          <button onClick={onTrim} className="shrink-0 rounded-md bg-slate-800 px-4 py-1.5 text-sm hover:bg-slate-700" title="Trim this sound on the wide, zoomable timeline">
            ✂ Trim
          </button>
        )}
        <div className="flex min-w-0 flex-1 basis-0 items-center justify-end gap-2">
          {audio && <button onClick={onPreview} className="shrink-0 rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium hover:bg-sky-600">🎧 Preview on cue output</button>}
          {otherBoards.length > 0 && (
            <select
              className="w-44 shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100"
              key={copies}
              value=""
              onChange={(e) => {
                onCopyTo(otherBoards[Number(e.target.value)].id)
                setCopies((n) => n + 1)
              }}
              aria-label="Copy to another board"
              title={custom ? 'Copies the tile with its settings' : 'Copies the tile with its settings, and the sound file into that board’s folder'}
            >
              <option value="" disabled>Copy to board…</option>
              {otherBoards.map((b, i) => (
                <option key={b.id} value={i}>{b.label}</option>
              ))}
            </select>
          )}
          {custom ? (
            <button onClick={onDelete} className="shrink-0 rounded-md bg-red-950 px-3 py-1.5 text-sm text-red-200 hover:bg-red-900">Delete tile</button>
          ) : (
            <button onClick={onReveal} className="shrink-0 rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">Show file in folder</button>
          )}
          <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-800" aria-label="Done editing" title="Done editing">✕</button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] items-start gap-x-6 gap-y-4 overflow-y-auto overflow-x-hidden p-4">
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <span className={label}>Title</span>
            <input
              className={field}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => title !== tile.title && onChange({ title })}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className={label}>Emoji</span>
              <TextInput className={field} value={tile.emoji} maxLength={8} onCommit={(emoji) => onChange({ emoji })} placeholder="🎺" />
            </div>
            <div>
              <span className={label}>Size</span>
              <select className={field} value={tile.tileSize} onChange={(e) => onChange({ tileSize: e.target.value as TileSize })}>
                <option value="1x1">Normal</option>
                <option value="2x1">Wide</option>
                <option value="1x2">Tall</option>
                <option value="2x2">Large</option>
              </select>
            </div>
          </div>

          <div>
            <span className={label}>Color</span>
            <div className="flex flex-wrap gap-1.5">
              {TILE_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => onChange({ color: c })}
                  className={`h-6 w-6 rounded-md ${tile.color === c ? 'ring-2 ring-white' : ''}`}
                  style={{ backgroundColor: c }}
                  aria-label={`Color ${c}`}
                />
              ))}
              <input type="color" value={tile.color} onChange={(e) => onChange({ color: e.target.value })} className="h-6 w-8 cursor-pointer rounded bg-transparent" aria-label="Custom color" />
            </div>
          </div>

          <div>
            <label className="mb-3 flex items-center gap-2 text-sm text-slate-200">
              <input type="checkbox" checked={!!tile.hidden} onChange={(e) => onChange({ hidden: e.target.checked })} className="accent-sky-400" />
              Hide this tile
              <span className="text-xs text-slate-500">(hotkey and MIDI pad still work)</span>
            </label>
            <span className={label}>Show on tile</span>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {(
                [
                  ['image', 'Picture'],
                  ['emoji', 'Emoji'],
                  ['title', 'Name'],
                  ['fileName', 'File name']
                ] as const
              ).map(([key, text]) => (
                <label key={key} className="flex items-center gap-2 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={shown[key]}
                    onChange={(e) => onChange({ display: { ...shown, [key]: e.target.checked } })}
                    className="accent-sky-400"
                  />
                  {text}
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {tile.display ? (
                <button onClick={() => onChange({ display: undefined })} className="text-sky-300 hover:underline">
                  Use the app defaults
                </button>
              ) : (
                'Using the app defaults (Settings → Appearance).'
              )}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <span className={label}>Image</span>
            {tile.image && (
              <div className="mb-2 flex items-start gap-2">
                <img src={imageUrl(tile.image)} alt="" className="h-16 w-16 shrink-0 rounded-md object-cover" />
                {tile.imageCredit && <p className="line-clamp-4 break-all text-[10px] leading-snug text-slate-500">{tile.imageCredit}</p>}
              </div>
            )}
            <div
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
              }}
              onDrop={(e) => {
                e.preventDefault()
                onDropImage(e.dataTransfer)
              }}
              className="mb-2 rounded-md border border-dashed border-slate-700 px-2 py-2 text-center text-[11px] text-slate-500"
            >
              {imageBusy ? 'Adding picture…' : 'Drop a picture here or on the tile, or copy one (Copy Image) and press ⌘V'}
            </div>
            <form
              className="mb-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const input = (e.currentTarget.elements.namedItem('url') as HTMLInputElement)
                if (input.value.trim()) onImageUrl(input.value.trim())
                input.value = ''
              }}
            >
              <input name="url" className={field} placeholder="…or paste an image link" aria-label="Image link" />
              <button className="rounded-md bg-slate-800 px-3 text-sm hover:bg-slate-700">Use</button>
            </form>
            {searching ? (
              <ImagePicker
                defaultQuery={imageSearch === 'brave' ? `meme ${queryFromTitle(tile.title)}` : queryFromTitle(tile.title)}
                search={onSearchImages}
                onPick={onUseImage}
                onClose={() => setSearching(false)}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setSearching(true)} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">Find online…</button>
                <button onClick={onPasteImage} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">Paste</button>
                <button onClick={onChooseImage} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700">From file…</button>
                {tile.image && (
                  <button onClick={() => onChange({ image: null, imageCredit: undefined })} className="rounded-md px-3 py-1.5 text-sm text-slate-400 hover:bg-slate-800">
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>

          <div>
            <span className={label}>Hotkey</span>
            <button
              onClick={() => setRecording((r) => !r)}
              className={`${field} text-left ${recording ? 'border-sky-400 text-sky-300' : ''}`}
            >
              {recording ? 'Press a key… (Backspace clears, Esc cancels)' : tile.hotkey ? formatHotkey(tile.hotkey) : 'None, click to set'}
            </button>
            {clash && <p className="mt-1 text-xs text-amber-400">Also used by “{clash.title}”. Pressing it fires both.</p>}
          </div>

          <div>
            <span className={label}>MIDI</span>
            {(() => {
              const isLearning = midi.learning?.kind === 'tile' && midi.learning.tileId === tile.id
              return (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => midi.learn(isLearning ? null : { kind: 'tile', tileId: tile.id })}
                    disabled={!midi.devices.length}
                    className={`${field} text-left disabled:opacity-50 ${isLearning ? 'border-sky-400 text-sky-300' : ''}`}
                  >
                    {isLearning
                      ? 'Press a pad or key on your controller…'
                      : tile.midi
                        ? describeMidi(tile.midi)
                        : midi.devices.length
                          ? 'None, click to learn'
                          : 'No MIDI device connected'}
                  </button>
                  {tile.midi && !isLearning && (
                    <button onClick={() => onChange({ midi: undefined })} className="px-1 text-slate-500 hover:text-slate-200" aria-label="Clear MIDI">✕</button>
                  )}
                </div>
              )
            })()}
          </div>
        </div>
        {audio && (
          <div className="flex min-w-0 flex-col gap-4">
              <TrimEditor
                tileId={tile.id}
                audio={audio}
                playback={playback}
                cuePlayback={cuePlayback}
                getWaveform={getWaveform}
                onPreviewFrom={onPreviewFrom}
                onStopPreview={onStopPreview}
                onChange={setAudio}
                autoStart={tile.loudness?.mtimeMs === tile.mtimeMs ? tile.loudness.startSec : undefined}
              />

              <div>
                <span className={label}>Volume · {Math.round(audio.volume * 100)}</span>
                <input type="range" min={0} max={1} step={0.01} value={audio.volume} onChange={(e) => setAudio({ volume: Number(e.target.value) })} className="w-full accent-sky-400" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className={label}>Fade in (ms)</span>
                  <NumberInput min={0} step={100} className={field} value={audio.fadeInMs} onCommit={(fadeInMs) => setAudio({ fadeInMs })} />
                </div>
                <div>
                  <span className={label}>Fade out (ms)</span>
                  <NumberInput min={0} step={100} className={field} value={audio.fadeOutMs} onCommit={(fadeOutMs) => setAudio({ fadeOutMs })} />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-200">
                <input type="checkbox" checked={audio.loop} onChange={(e) => setAudio({ loop: e.target.checked })} className="accent-sky-400" />
                Loop
              </label>

              <div className="rounded-md bg-slate-900 p-2">
                <label className="flex items-center gap-2 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={audio.normalize !== false}
                    disabled={!level.enabled}
                    onChange={(e) => setAudio({ normalize: e.target.checked })}
                    className="accent-sky-400"
                  />
                  Auto-level
                </label>
                <p className="mt-1 text-xs text-slate-400">{levelSummary(tile, level)}</p>
              </div>
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <span className={label}>{audio ? 'Also on click' : 'On click'}</span>
            <div className="flex flex-col gap-2">
              {tile.actions.map((a, i) =>
                a.type === 'audio' ? null : (
                  <ActionEditor
                    key={i}
                    action={a}
                    integrations={integrations}
                    scenes={scenes}
                    loadEffects={loadEffects}
                    onChange={(next) => onChange({ actions: tile.actions.map((x, j) => (j === i ? next : x)) })}
                    onRemove={() => onChange({ actions: tile.actions.filter((_, j) => j !== i) })}
                    onTest={() => onTestAction(a)}
                  />
                )
              )}
              <AddActionSelect
                integrations={integrations}
                scenes={scenes}
                placeholder="+ Add a scene, lights, outlet or Spotify…"
                onAdd={(a) => onChange({ actions: [...tile.actions, a] })}
              />
            </div>
          </div>

          {audio && (
            <TimedCues
              cues={audio.cues ?? []}
              onChange={(cues) => setAudio({ cues })}
              positionSec={playback && !playback.paused ? playback.positionSec : null}
              integrations={integrations}
              scenes={scenes}
              loadEffects={loadEffects}
              onTestAction={onTestAction}
            />
          )}

          {audio && (
            <>
              <div>
                <span className={label}>Clicking while it plays</span>
                <select
                  className={field}
                  value={audio.secondClick ?? 'default'}
                  onChange={(e) => setAudio({ secondClick: e.target.value as SecondClick | 'default' })}
                >
                  <option value="default">
                    Default: {SECOND_CLICK_LABELS[effectiveSecondClick({ ...tile, actions: tile.actions.map((a) => (a.type === 'audio' ? { ...a, secondClick: 'default' } : a)) }, clicks)]} ({isLongSound(tile) ? 'long' : 'short'} sound)
                  </option>
                  {Object.entries(SECOND_CLICK_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">Defaults and modifier clicks (⌘, right-click…) are in Settings → Clicks.</p>
              </div>
              <div>
                <span className={label}>Drives the music lights</span>
                <select className={field} value={audio.lights ?? 'auto'} onChange={(e) => setAudio({ lights: e.target.value as SoundLights })}>
                  <option value="auto">Default (💡 Lights → Music)</option>
                  <option value="always">Always</option>
                  <option value="never">Never</option>
                </select>
                <p className="mt-1 text-[11px] text-slate-500">DMX music mode and WLED Sound Sync. Applies from the next play.</p>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function levelSummary(tile: Tile, level: { enabled: boolean; targetLufs: number }): string {
  if (!level.enabled) return 'Auto-level is off in Settings → General.'
  const l = tile.loudness
  if (!l || l.mtimeMs !== tile.mtimeMs) return 'Measuring loudness…'
  if (l.error) return `Not measured: ${l.error}.`
  if (l.lufs === null) return 'Silent file.'
  const measured = `Measured ${l.lufs.toFixed(1)} LUFS, peak ${l.peakDb?.toFixed(1)} dB.`
  const gain = levelGainDb(tile, level.targetLufs)
  if (!gain) return `${measured} Not leveled; plays at its own level.`
  const sign = gain.db >= 0 ? '+' : ''
  return `${measured} Leveled ${sign}${gain.db.toFixed(1)} dB${gain.limited ? ' (boost limited so it won’t clip)' : ''}. The volume slider trims on top.`
}

/** Same cleanup the main process uses for automatic image search. */
function queryFromTitle(title: string): string {
  return title.replace(/[([{].*?[)\]}]/g, ' ').replace(/[_\-–—.:;,!?#"'*]+/g, ' ').replace(/\s+/g, ' ').trim()
}
