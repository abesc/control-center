import {
  type PixelEffect,
  type PixelEffectStyle,
  type PixelPalette,
  type PixelReact,
  type WledDevice,
  PIXEL_EFFECT_LABELS,
  PIXEL_REACT_LABELS
} from '@shared/types'
import { TextInput } from './Field'

export const EFFECT_HINTS: Record<PixelEffectStyle, string> = {
  solid: 'One color. Reacting to the beat steps through the colors.',
  fade: 'Slowly through the colors. Reacting to the beat glides to the next one on each beat.',
  breathe: 'Slowly in and out, each breath in the next color.',
  gradient: 'The colors spread along the devices, drifting slowly.',
  wave: 'Soft bright and dark bands rolling along, each crest in the next color.',
  scanner: 'One light sweeping back and forth along the devices; each sweep in the next color.',
  comet: 'A bright head with a long tail running along the devices; each lap in the next color.',
  twinkle: 'Gentle stars fading in and out over a dim glow of the first color.',
  rain: 'Drops falling down the wall’s columns and down the sticks, in the colors.',
  fire: 'Flames rising up the sticks and the wall. Ignores the colors.',
  strobe: 'Quick flashes (or one on each beat). Flash-safe mode turns them into a slow glow.',
  chase: 'Bands of the colors running along: up the first device, on through the next, in the order below.',
  rainbow: 'Every hue, moving along the path. Ignores the colors.',
  sparkle: 'Twinkles in the colors. With the music: more of them when it’s loud, or a burst on each beat.',
  vu: 'Always follows the music: a level meter on strips, a spectrum (bass on the left) on walls. Colors go from bottom to top.'
}

const chip = 'h-6 w-6 shrink-0 rounded-md ring-1 ring-slate-700'

/** The effect styles as buttons; `null` is Off. */
export function StylePicker({ value, onChange }: { value: PixelEffectStyle | null; onChange: (style: PixelEffectStyle | null) => void }) {
  const styles: (PixelEffectStyle | null)[] = [null, ...(Object.keys(PIXEL_EFFECT_LABELS) as PixelEffectStyle[])]
  return (
    <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Effect">
      {styles.map((s) => (
        <button
          key={s ?? 'off'}
          role="radio"
          aria-checked={value === s}
          onClick={() => onChange(s)}
          title={s ? EFFECT_HINTS[s] : 'No effect'}
          className={`rounded-md px-1.5 py-1.5 text-xs ${value === s ? (s ? 'bg-sky-600 text-white' : 'bg-slate-600 text-white') : 'bg-slate-800 hover:bg-slate-700'}`}
        >
          {s === 'vu' ? 'VU' : s ? PIXEL_EFFECT_LABELS[s] : 'Off'}
        </button>
      ))}
    </div>
  )
}

/** The effect's colors: click one to change it, ✕ to remove it, + to add one. */
export function ColorList({ colors, onChange, max = 8 }: { colors: string[]; onChange: (colors: string[]) => void; max?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Colors">
      {colors.map((c, i) => (
        <span key={i} className="group relative">
          <input
            type="color"
            value={c}
            onChange={(e) => onChange(colors.map((x, j) => (j === i ? e.target.value : x)))}
            className="block h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
            aria-label={`Color ${i + 1}`}
          />
          {colors.length > 1 && (
            <button
              onClick={() => onChange(colors.filter((_, j) => j !== i))}
              className="absolute -right-1.5 -top-1.5 hidden h-4 w-4 rounded-full bg-slate-700 text-[9px] leading-4 text-white group-hover:block"
              aria-label={`Remove color ${i + 1}`}
            >
              ✕
            </button>
          )}
        </span>
      ))}
      {colors.length < max && (
        <button
          onClick={() => onChange([...colors, colors[colors.length - 1] ?? '#ffffff'])}
          className="h-6 w-7 rounded-md bg-slate-800 text-xs text-slate-300 hover:bg-slate-700"
          aria-label="Add a color"
          title="Add a color"
        >
          +
        </button>
      )}
    </div>
  )
}

export function ReactPicker({ value, onChange }: { value: PixelReact; onChange: (react: PixelReact) => void }) {
  return (
    <div className="flex rounded-md bg-slate-900 p-0.5 text-xs" role="radiogroup" aria-label="Follow the music">
      {(Object.keys(PIXEL_REACT_LABELS) as PixelReact[]).map((r) => (
        <button
          key={r}
          role="radio"
          aria-checked={value === r}
          onClick={() => onChange(r)}
          className={`flex-1 rounded px-2 py-0.5 ${value === r ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
        >
          {PIXEL_REACT_LABELS[r]}
        </button>
      ))}
    </div>
  )
}

/**
 * One-tap looks: a swatch gives the effect that one color (a team's), a palette's
 * name gives it all of them. In edit mode, the palettes can be renamed and recolored.
 */
export function PaletteLooks({
  palettes,
  current,
  onPick,
  editing = false,
  onEdit
}: {
  palettes: PixelPalette[]
  current?: string[]
  onPick: (colors: string[]) => void
  editing?: boolean
  onEdit?: (palettes: PixelPalette[]) => void
}) {
  const same = (a: string[]): boolean => !!current && a.length === current.length && a.every((c, i) => c.toLowerCase() === current[i]?.toLowerCase())
  const edit = (i: number, p: Partial<PixelPalette>): void => onEdit?.(palettes.map((x, j) => (j === i ? { ...x, ...p } : x)))
  if (editing && onEdit) {
    return (
      <div className="flex flex-col gap-2">
        {palettes.map((p, i) => (
          <div key={p.id} className="flex flex-col gap-1 rounded-md bg-slate-900 p-1.5">
            <div className="flex items-center gap-1">
              <TextInput value={p.name} onCommit={(name) => edit(i, { name })} className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs" aria-label="Palette name" />
              <button onClick={() => onEdit(palettes.filter((_, j) => j !== i))} className="rounded px-1 text-xs text-slate-400 hover:bg-slate-800" aria-label={`Delete ${p.name}`} title="Delete this palette">
                ✕
              </button>
            </div>
            {p.colors.map((c, k) => (
              <div key={k} className="flex items-center gap-1">
                <input
                  type="color"
                  value={c.color}
                  onChange={(e) => edit(i, { colors: p.colors.map((x, j) => (j === k ? { ...x, color: e.target.value } : x)) })}
                  className="h-5 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                  aria-label={`${c.name} color`}
                />
                <TextInput
                  value={c.name}
                  onCommit={(name) => edit(i, { colors: p.colors.map((x, j) => (j === k ? { ...x, name } : x)) })}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs"
                  aria-label="Color name"
                />
                <button onClick={() => edit(i, { colors: p.colors.filter((_, j) => j !== k) })} className="rounded px-1 text-xs text-slate-500 hover:bg-slate-800" aria-label={`Remove ${c.name}`}>
                  ✕
                </button>
              </div>
            ))}
            <button
              onClick={() => edit(i, { colors: [...p.colors, { name: `Color ${p.colors.length + 1}`, color: '#ffffff' }] })}
              className="self-start rounded px-1.5 text-xs text-sky-300 hover:bg-slate-800"
            >
              + Color
            </button>
          </div>
        ))}
        <button
          onClick={() => onEdit([...palettes, { id: crypto.randomUUID(), name: 'New palette', colors: [{ name: 'Color 1', color: '#ffffff' }] }])}
          className="self-start rounded px-1.5 text-xs text-sky-300 hover:bg-slate-800"
        >
          + Palette
        </button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      {palettes.map((p) => (
        <div key={p.id} className="flex items-center gap-1">
          <button
            onClick={() => p.colors.length && onPick(p.colors.map((c) => c.color))}
            className={`mr-1 min-w-0 shrink truncate rounded px-1.5 py-0.5 text-left text-xs ${same(p.colors.map((c) => c.color)) ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
            title={`All of ${p.name} together`}
          >
            {p.name}
          </button>
          {p.colors.map((c, i) => (
            <button
              key={i}
              onClick={() => onPick([c.color])}
              className={`${chip} hover:scale-110 ${same([c.color]) ? 'ring-2 ring-white' : ''}`}
              style={{ backgroundColor: c.color }}
              title={c.name}
              aria-label={c.name}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

/**
 * Which devices an effect runs on, in order along its path, and which run
 * backwards. An empty list means every device, in settings order.
 */
export function PathPicker({ devices, effect, onChange }: { devices: WledDevice[]; effect: PixelEffect; onChange: (patch: Partial<PixelEffect>) => void }) {
  const chosen = effect.deviceIds.length ? effect.deviceIds.filter((id) => devices.some((d) => d.id === id)) : devices.map((d) => d.id)
  const rest = devices.filter((d) => !chosen.includes(d.id))
  const setIds = (ids: string[]): void => onChange({ deviceIds: ids.length === devices.length && ids.every((id, i) => id === devices[i].id) ? [] : ids })
  const name = (id: string): string => devices.find((d) => d.id === id)?.name ?? '?'
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      {chosen.map((id, i) => {
        const back = effect.reversed.includes(id)
        return (
          <div key={id} className="flex items-center gap-1.5">
            <input type="checkbox" checked disabled={chosen.length === 1} onChange={() => setIds(chosen.filter((x) => x !== id))} className="accent-sky-400" aria-label={`Run on ${name(id)}`} />
            <span className="w-4 text-right text-slate-500">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-slate-200">{name(id)}</span>
            <button
              onClick={() => onChange({ reversed: back ? effect.reversed.filter((x) => x !== id) : [...effect.reversed, id] })}
              className={`rounded px-1 ${back ? 'bg-slate-700 text-white' : 'text-slate-500 hover:bg-slate-800'}`}
              title={back ? 'Runs backwards (from its far end): click to run forwards' : 'Runs forwards (strips from the first LED, walls left to right): click to run backwards'}
              aria-label={`${name(id)} backwards`}
              aria-pressed={back}
            >
              ⇅
            </button>
            <button
              onClick={() => setIds(chosen.map((x, j) => (j === i - 1 ? id : j === i ? chosen[i - 1] : x)))}
              disabled={i === 0}
              className="rounded px-1 text-slate-400 hover:bg-slate-800 disabled:opacity-30"
              title="Earlier along the path"
              aria-label={`Move ${name(id)} earlier`}
            >
              ↑
            </button>
          </div>
        )
      })}
      {rest.map((d) => (
        <label key={d.id} className="flex items-center gap-1.5 text-slate-500">
          <input type="checkbox" checked={false} onChange={() => setIds([...chosen, d.id])} className="accent-sky-400" />
          <span className="w-4" />
          <span className="truncate">{d.name}</span>
        </label>
      ))}
      {chosen.length > 1 && (
        <label className="mt-1 flex items-center gap-1.5 text-slate-300" title="On: one run through the devices in this order, so a chase goes up the first, across the next and on. Off: the same effect on each device.">
          <input type="checkbox" checked={effect.span} onChange={(e) => onChange({ span: e.target.checked })} className="accent-sky-400" />
          One run across them, in this order
        </label>
      )}
    </div>
  )
}
