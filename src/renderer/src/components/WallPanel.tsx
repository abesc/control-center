import { useCallback, useEffect, useState } from 'react'
import { type AppState, type WallSettings, type WallShow, type WallTeam, formatCountdown } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { PixelControl } from '@/lib/pixels/engine'
import { usePixelLive, usePixelStatus } from '@/lib/pixels/usePixels'
import { PixelPreview } from './PixelPreview'
import { NumberInput, TextInput } from './Field'
import { Block } from './Block'
import { scoreboardLayout } from '@/lib/pixels/text'

const btn = 'rounded-md bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-40'
const input = 'min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100'

/** One line about what the wall extras show. */
export function wallText(w: WallShow | null, leftMs?: number): string {
  if (!w) return ''
  switch (w.kind) {
    case 'message':
      return `Message: ${w.text}`
    case 'clock':
      return 'The clock'
    case 'countdown':
      return `Countdown ${formatCountdown(leftMs ?? (w.endsAt !== null ? w.endsAt - Date.now() : w.leftMs))}${w.endsAt === null ? ' (paused)' : ''}`
    case 'scoreboard':
      return 'The scoreboard'
    case 'loop':
      return 'The walk-in loop'
  }
}

/** A countdown's time left, ticking while it runs. */
function useLeft(w: WallShow | null): number | undefined {
  const [, tick] = useState(0)
  const running = w?.kind === 'countdown' && w.endsAt !== null
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(id)
  }, [running])
  if (w?.kind !== 'countdown') return undefined
  return w.endsAt !== null ? Math.max(0, w.endsAt - Date.now()) : w.leftMs
}

/**
 * The Wall view of the Lights dock: messages, the clock, a countdown, the
 * scoreboard and the walk-in loop, shown on the lyric walls over any lyrics.
 */
export function WallPanel({ state, api, engine, fill = false }: { state: AppState; api: DesktopApi; engine: PixelControl; fill?: boolean }) {
  const walls = state.settings.integrations.wled.filter((d) => d.pixels?.kind === 'matrix')
  const wall = state.settings.integrations.wall
  const live = usePixelLive(engine)
  const status = usePixelStatus(api)
  const subscribe = useCallback((cb: (f: Map<string, Uint8Array> | null) => void) => engine.subscribe(cb), [engine])
  const [text, setText] = useState('')
  const [minutes, setMinutes] = useState(5)
  const [editLoop, setEditLoop] = useState(false)
  const left = useLeft(live.wall)
  const setWall = (patch: Partial<WallSettings>): void =>
    void api.updateSettings({ integrations: { ...state.settings.integrations, wall: { ...wall, ...patch } } })
  const setTeams = (teams: WallTeam[]): void => setWall({ teams })
  // Scores too wide for their column on a lyric wall, and the most digits that fit on all of them.
  const lyrics = state.settings.integrations.lyrics
  const chosen = walls.filter((d) => lyrics.deviceIds.includes(d.id))
  const scoreWalls = chosen.length ? chosen : walls
  const fonts = { big: lyrics.font, small: lyrics.smallFont }
  const tooWide = new Set<number>()
  for (const d of scoreWalls) for (const c of scoreboardLayout(d.pixels!, wall.teams, fonts)) if (!c.fits) tooWide.add(c.team)
  const fitsUpTo = [999, 99, 9].find((v) => scoreWalls.every((d) => scoreboardLayout(d.pixels!, wall.teams.map(() => ({ score: v })), fonts).every((c) => c.fits))) ?? 0
  const score = (team: number, delta: number): void => api.sendCommand({ type: 'score', team, delta })
  const show = (t: string): void => {
    if (t.trim()) engine.command({ type: 'wallMessage', text: t })
  }
  const kind = live.wall?.kind
  const on = (k: WallShow['kind']): string => (kind === k ? 'bg-emerald-700 text-white hover:bg-emerald-600' : '')

  if (!walls.length) {
    return (
      <p className="px-4 py-6 text-sm text-slate-400">
        No pixel walls yet. In Settings → Lighting, set a WLED device's <b>Pixels</b> to a matrix, and messages, the clock and the scoreboard can go on it.
      </p>
    )
  }

  const now = new Date()
  const clockText = (h24: boolean): string =>
    `${h24 ? String(now.getHours()).padStart(2, '0') : String(now.getHours() % 12 || 12)}:${String(now.getMinutes()).padStart(2, '0')}`
  const seg = (active: boolean): string => `flex-1 rounded px-2 py-0.5 ${active ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`

  return (
    <div className={`flex min-h-0 gap-3 overflow-x-auto px-4 py-3 ${fill ? 'flex-1' : 'h-[17.5rem]'}`}>
      <div className="flex min-w-[14rem] flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg ring-1 ring-slate-800">
          <PixelPreview devices={walls} subscribe={subscribe} status={status} complete={engine.complete} />
        </div>
        <div className="flex h-7 shrink-0 items-center gap-2 text-xs text-slate-400">
          {live.wall ? (
            <>
              <span className="min-w-0 truncate text-emerald-400">On the wall: {wallText(live.wall, left)}</span>
              <button onClick={() => engine.command({ type: 'wallClear' })} className={`ml-auto ${btn}`} title={live.lyrics ? 'Fade back to the lyrics' : 'Fade the wall out'}>
                ✕ Clear{live.lyrics ? ' (back to lyrics)' : ''}
              </button>
            </>
          ) : (
            <span className="truncate">Shown over lyrics; the next lyrics step takes the wall back.</span>
          )}
        </div>
      </div>

      <Block title="Message" live={kind === 'message'} className="w-64 shrink-0">
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            show(text)
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" className={`${input} flex-1`} aria-label="Message" dir="auto" />
          <button type="submit" disabled={!text.trim()} className={`${btn} bg-sky-700 text-white hover:bg-sky-600`}>
            Show
          </button>
          <button
            type="button"
            disabled={!text.trim() || wall.messages.includes(text.trim())}
            onClick={() => setWall({ messages: [...wall.messages, text.trim()] })}
            className={btn}
            title="Save it to the list below"
            aria-label="Save message"
          >
            ☆
          </button>
        </form>
        <ul className="min-h-0 flex-1 overflow-y-auto rounded-md bg-slate-950/60 p-1 text-xs" aria-label="Saved messages">
          {wall.messages.map((m, i) => (
            <li key={i} className="group flex items-center">
              <button
                onClick={() => show(m)}
                dir="auto"
                className={`min-w-0 flex-1 truncate rounded px-1.5 py-0.5 text-left hover:bg-slate-800 ${live.wall?.kind === 'message' && live.wall.text === m ? 'text-emerald-400' : 'text-slate-200'}`}
              >
                {m}
              </button>
              <button onClick={() => setWall({ messages: wall.messages.filter((_, j) => j !== i) })} className="hidden rounded px-1 text-slate-500 hover:bg-slate-800 group-hover:block" aria-label={`Remove ${m}`}>
                ✕
              </button>
            </li>
          ))}
          {!wall.messages.length && <li className="px-1.5 py-0.5 text-slate-500">Saved messages show here (☆).</li>}
        </ul>
      </Block>

      <div className="flex w-52 shrink-0 flex-col gap-2">
        <Block title="Clock" live={kind === 'clock'} actions={<button onClick={() => engine.command({ type: 'wallShow', kind: 'clock' })} className={`${btn} ${on('clock')}`}>Show</button>}>
          <div className="flex rounded-md bg-slate-950 p-0.5 text-xs" role="radiogroup" aria-label="Clock format">
            <button role="radio" aria-checked={!wall.clock24} onClick={() => setWall({ clock24: false })} className={seg(!wall.clock24)}>
              12h · {clockText(false)}
            </button>
            <button role="radio" aria-checked={wall.clock24} onClick={() => setWall({ clock24: true })} className={seg(wall.clock24)}>
              24h · {clockText(true)}
            </button>
          </div>
        </Block>
        <Block title="Countdown" live={kind === 'countdown'} className="min-h-0 flex-1">
          <div className={`text-center text-2xl font-bold tabular-nums ${kind === 'countdown' ? 'text-emerald-400' : 'text-slate-600'}`}>
            {kind === 'countdown' ? formatCountdown(left ?? 0) : formatCountdown(minutes * 60000)}
          </div>
          <div className="flex items-center gap-1">
            <NumberInput min={0.25} max={600} decimals={2} value={minutes} onCommit={setMinutes} className={`${input} w-14`} aria-label="Countdown minutes" />
            <span className="text-xs text-slate-400">min</span>
            <button onClick={() => engine.command({ type: 'wallCountdown', sec: minutes * 60 })} className={`ml-auto ${btn} bg-sky-700 text-white hover:bg-sky-600`}>
              Start
            </button>
          </div>
          <div className="flex gap-1">
            <button onClick={() => engine.command({ type: 'wallCountdownPause' })} disabled={kind !== 'countdown'} className={`flex-1 ${btn}`}>
              {live.wall?.kind === 'countdown' && live.wall.endsAt === null ? '▶ Resume' : '❚❚ Pause'}
            </button>
            <button onClick={() => engine.command({ type: 'wallCountdownAdd', sec: 60 })} disabled={kind !== 'countdown'} className={btn}>
              +1 min
            </button>
          </div>
        </Block>
      </div>

      <div className="flex w-52 shrink-0 flex-col gap-2">
        <Block
          title="Walk-in loop"
          live={kind === 'loop'}
          className="min-h-0 flex-1"
          actions={
            <>
              <button onClick={() => setEditLoop((x) => !x)} className={`${btn} ${editLoop ? 'bg-sky-600 text-white' : ''}`} title="Edit the loop's messages">
                {editLoop ? 'Done' : 'Edit'}
              </button>
              <button onClick={() => engine.command({ type: 'wallShow', kind: 'loop' })} disabled={!wall.loop.length} className={`${btn} ${on('loop')}`}>
                Start
              </button>
            </>
          }
        >
          {editLoop ? (
            <>
              <textarea
                defaultValue={wall.loop.join('\n')}
                onBlur={(e) => setWall({ loop: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean) })}
                className={`${input} min-h-0 flex-1 resize-none font-mono`}
                placeholder="One message per line"
                aria-label="Walk-in loop messages"
                dir="auto"
              />
              <label className="flex items-center gap-1 text-xs text-slate-400" title="Long messages scroll through first">
                Each for
                <NumberInput min={2} max={120} value={wall.loopSec} onCommit={(loopSec) => setWall({ loopSec })} className={`${input} w-12`} />s
              </label>
            </>
          ) : (
            <p className="min-h-0 flex-1 overflow-y-auto text-xs text-slate-300" dir="auto">
              {wall.loop.length ? wall.loop.join(' · ') : <span className="text-slate-500">No messages yet: Edit to add some.</span>}
              {wall.loop.length > 1 && <span className="text-slate-500"> ({wall.loopSec} s each)</span>}
            </p>
          )}
        </Block>
        <Block title="Text">
          <div className="flex items-center gap-1.5 text-xs">
            {wall.colorFrom !== 'effect' && (
              <input type="color" value={wall.color} onChange={(e) => setWall({ color: e.target.value })} className="h-6 w-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="Text color" />
            )}
            <div className="flex flex-1 rounded-md bg-slate-950 p-0.5" role="radiogroup" aria-label="Text color from">
              <button role="radio" aria-checked={wall.colorFrom !== 'effect'} onClick={() => setWall({ colorFrom: 'set' })} className={seg(wall.colorFrom !== 'effect')}>
                Color
              </button>
              <button
                role="radio"
                aria-checked={wall.colorFrom === 'effect'}
                onClick={() => setWall({ colorFrom: 'effect' })}
                className={seg(wall.colorFrom === 'effect')}
                title="The first color of the effect on the wall, e.g. the team color picked in ✨ Effects"
              >
                Effect's
              </button>
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-slate-400" title="How fast messages too long for the wall scroll">
            Scroll
            <input type="range" min={8} max={80} step={2} value={wall.scrollSpeed} onChange={(e) => setWall({ scrollSpeed: Number(e.target.value) })} className="h-1.5 min-w-0 flex-1 accent-sky-400" />
            <span className="w-10 text-right tabular-nums">{wall.scrollSpeed} px/s</span>
          </label>
        </Block>
      </div>

      <Block title="Scoreboard" live={kind === 'scoreboard'} className="w-60 shrink-0" actions={<button onClick={() => engine.command({ type: 'wallShow', kind: 'scoreboard' })} className={`${btn} ${on('scoreboard')}`}>Show</button>}>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {wall.teams.map((t, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                type="color"
                value={t.color}
                onChange={(e) => setTeams(wall.teams.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
                className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                aria-label={`${t.name} color`}
              />
              <TextInput value={t.name} onCommit={(name) => setTeams(wall.teams.map((x, j) => (j === i ? { ...x, name } : x)))} className={`${input} w-0 flex-1`} aria-label="Team name" />
              <button onClick={() => score(i, -1)} className={btn} aria-label={`${t.name} minus 1`}>−</button>
              <NumberInput
                min={-99999}
                max={99999}
                value={t.score}
                onCommit={(v) => api.sendCommand({ type: 'score', team: i, set: v })}
                className={`${input} w-14 text-center tabular-nums ${tooWide.has(i) ? 'text-amber-300 ring-1 ring-amber-500' : ''}`}
                aria-label={`${t.name} score`}
              />
              <button onClick={() => score(i, 1)} className={btn} aria-label={`${t.name} plus 1`}>+</button>
              <button onClick={() => setTeams(wall.teams.filter((_, j) => j !== i))} className="rounded px-1 text-xs text-slate-500 hover:bg-slate-800" aria-label={`Remove ${t.name}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
        {tooWide.size > 0 && (
          <p className="text-xs text-amber-300" role="alert">
            ⚠ {[...tooWide].map((t) => wall.teams[t]?.name).join(', ')}: too wide for {scoreWalls.length === 1 ? scoreWalls[0].name : 'the wall'}, so the edges are cut off.{' '}
            {fitsUpTo ? `With ${wall.teams.length} teams, scores up to ${fitsUpTo} fit.` : 'Try fewer teams.'}
          </p>
        )}
        <div className="flex gap-1">
          <button
            onClick={() => setTeams([...wall.teams, { name: `Team ${wall.teams.length + 1}`, color: state.settings.integrations.pixels.palettes?.[0]?.colors[wall.teams.length]?.color ?? '#ffffff', score: 0 }])}
            disabled={wall.teams.length >= 6}
            className={btn}
          >
            + Team
          </button>
          <button onClick={() => window.confirm('Set every score back to 0?') && api.sendCommand({ type: 'score', team: null, set: 0 })} className={`ml-auto ${btn}`}>
            Reset scores
          </button>
        </div>
      </Block>
    </div>
  )
}
