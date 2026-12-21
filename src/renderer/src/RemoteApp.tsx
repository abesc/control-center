import { useEffect, useState } from 'react'
import { BoardGrid } from '@/components/BoardGrid'
import { NowPlaying } from '@/components/NowPlaying'
import { VolumeSlider } from '@/components/VolumeSlider'
import { useRemote } from '@/lib/useRemote'
import { type AppState, type ClientMessage, type LyricsCommand, type LyricsLive, type WallCommand, type WallShow, cueLabel, formatCountdown } from '@shared/types'

/** Tablet remote: pick a board, fire tiles, stop all, set volumes. Plays no audio itself. */
export function RemoteApp() {
  const { state, playback, lyrics, wall, status, send, login } = useRemote()
  const [showLyrics, setShowLyrics] = useRemembered('cc-remote-lyrics')
  const [showWall, setShowWall] = useRemembered('cc-remote-wall')
  const hasWall = !!state?.settings.integrations.wled.some((d) => d.pixels?.kind === 'matrix')
  const [activeId, setActiveId] = useState<string | null>(null)
  // Zoom is per tablet: a minimum tile width, remembered on this device.
  const [tilePx, setTilePx] = useState(() => {
    try {
      return Number(localStorage.getItem('cc-remote-tile-px')) || 140
    } catch {
      return 140
    }
  })
  const zoom = (delta: number): void => {
    const next = Math.min(400, Math.max(80, tilePx + delta * 30))
    setTilePx(next)
    try {
      localStorage.setItem('cc-remote-tile-px', String(next))
    } catch {
      /* private mode */
    }
  }

  if (status === 'unauthorized') return <PasswordScreen onSubmit={login} />

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-slate-400">
        {status === 'closed' ? 'Can’t reach Control Center. Retrying…' : 'Connecting to Control Center…'}
      </div>
    )
  }

  const boards = state.boards.filter((b) => !b.hidden)
  const board = boards.find((b) => b.id === activeId) ?? boards[0]
  const playingCount = Object.keys(playback).length
  const cueList = state.cueLists.find((l) => l.id === state.activeCueListId)
  const standbyCue = cueList?.cues[cueList.standby]

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-col gap-2 border-b border-slate-800 bg-slate-950 px-4 py-2">
        <div className="flex items-center gap-3">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${status === 'open' ? 'bg-emerald-400' : 'bg-red-500'}`} title={status} />
          <select
            value={board?.id ?? ''}
            onChange={(e) => setActiveId(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-base"
            aria-label="Board"
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>{b.group ? `${b.group} / ${b.label}` : b.label}</option>
            ))}
          </select>
          <button
            onPointerDown={() => send({ type: 'stopAll', hard: false })}
            className={`shrink-0 rounded-lg px-3 py-2.5 font-bold text-white ${playingCount ? 'bg-amber-600' : 'bg-amber-900/60'}`}
          >
            FADE
          </button>
          <button
            onPointerDown={() => send({ type: 'stopAll', hard: true })}
            className={`shrink-0 rounded-lg px-3 py-2.5 font-bold text-white ${playingCount ? 'bg-red-600' : 'bg-red-900/70'}`}
          >
            STOP
          </button>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <VolumeSlider label="Master" value={state.settings.masterVolume} onChange={(v) => send({ type: 'setMasterVolume', volume: v })} />
          {board && <VolumeSlider label="Board" value={board.volume} onChange={(v) => send({ type: 'setBoardVolume', boardId: board.id, volume: v })} />}
          <div className="ml-auto flex items-center gap-1" role="group" aria-label="Tile size">
            <button onClick={() => zoom(-1)} className="h-8 w-8 rounded-md bg-slate-800 text-lg" aria-label="Smaller tiles">−</button>
            <button onClick={() => zoom(1)} className="h-8 w-8 rounded-md bg-slate-800 text-lg" aria-label="Bigger tiles">+</button>
            {state.songs.length > 0 && (
              <button
                onClick={() => setShowLyrics(!showLyrics)}
                className={`ml-1 h-8 rounded-md px-2 text-sm ${showLyrics || lyrics ? 'bg-sky-700 text-white' : 'bg-slate-800'}`}
                aria-pressed={showLyrics || !!lyrics}
                title="Lyrics on the wall"
              >
                🎤 Lyrics
              </button>
            )}
            {hasWall && (
              <button
                onClick={() => setShowWall(!showWall)}
                className={`ml-1 h-8 rounded-md px-2 text-sm ${showWall || wall ? 'bg-sky-700 text-white' : 'bg-slate-800'}`}
                aria-pressed={showWall || !!wall}
                title="Messages, clock, countdown and scoreboard on the wall"
              >
                🪧 Wall
              </button>
            )}
          </div>
        </div>
        {cueList && cueList.cues.length > 0 && (
          <div className="flex items-stretch gap-2 border-t border-slate-800 pt-2">
            <div className="flex min-w-0 flex-1 flex-col justify-center">
              <span className="truncate text-xs uppercase tracking-wide text-slate-500">{cueList.name} · standby</span>
              <span className="truncate font-medium">
                {standbyCue ? `${cueList.standby + 1}. ${cueLabel(standbyCue, state.tiles)}` : 'End of list'}
              </span>
              {standbyCue?.notes && <span className="truncate text-xs text-amber-300">{standbyCue.notes}</span>}
            </div>
            <button onPointerDown={() => send({ type: 'cueStep', delta: -1 })} className="w-11 shrink-0 rounded-lg bg-slate-800 text-lg" aria-label="Previous cue">▲</button>
            <button onPointerDown={() => send({ type: 'cueStep', delta: 1 })} className="w-11 shrink-0 rounded-lg bg-slate-800 text-lg" aria-label="Next cue">▼</button>
            <button
              onPointerDown={() => send({ type: 'go' })}
              disabled={!standbyCue}
              className="w-28 shrink-0 rounded-lg bg-emerald-600 py-3 text-xl font-black tracking-widest text-white disabled:bg-slate-800 disabled:text-slate-500"
            >
              GO
            </button>
          </div>
        )}
        {state.songs.length > 0 && (showLyrics || lyrics) && <LyricsBar state={state} live={lyrics} send={send} />}
        {hasWall && (showWall || wall) && <WallBar state={state} wall={wall} send={send} />}
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        {board ? (
          <BoardGrid
            board={board}
            tiles={state.tiles}
            playback={playback}
            columns={{ minTilePx: tilePx }}
            displayDefaults={state.settings.tileDisplay}
            highlight={state.settings.playingHighlight}
            tileStyle={state.settings.tileStyle}
            photoTile={state.settings.photoTile}
            spacing={state.settings.tileSpacing}
            onPress={(id) => send({ type: 'trigger', tileId: id })}
          />
        ) : (
          <p className="p-8 text-center text-slate-400">No boards yet.</p>
        )}
      </main>
      <NowPlaying
        tiles={state.tiles}
        playback={playback}
        onSeek={(tileId, sec) => send({ type: 'seek', tileId, sec })}
        onPauseResume={(tileId) => send({ type: 'pauseResume', tileId })}
        onStop={(tileId) => send({ type: 'stopTile', tileId })}
      />
    </div>
  )
}

/** The wall extras from the tablet: messages, clock, countdown, scoreboard, walk-in loop. */
function WallBar({ state, wall, send }: { state: AppState; wall: { live: WallShow; endsAt: number | null } | null; send: (msg: ClientMessage) => void }) {
  const [text, setText] = useState('')
  const [, tick] = useState(0)
  const running = wall?.live.kind === 'countdown' && wall.endsAt !== null
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(id)
  }, [running])
  const cmd = (c: WallCommand): void => send({ type: 'wall', cmd: c })
  const settings = state.settings.integrations.wall
  const w = wall?.live
  const status = !w
    ? 'Nothing extra on the wall'
    : w.kind === 'message'
      ? w.text
      : w.kind === 'countdown'
        ? `⏱ ${formatCountdown(wall.endsAt !== null ? wall.endsAt - Date.now() : w.leftMs)}${w.endsAt === null ? ' (paused)' : ''}`
        : { clock: '🕐 Clock', scoreboard: '🏆 Scoreboard', loop: '🔁 Walk-in loop' }[w.kind]
  const b = 'shrink-0 rounded-lg bg-slate-800 px-3 py-2 text-sm'
  const on = (k: WallShow['kind']): string => (w?.kind === k ? '!bg-sky-700 text-white' : '')
  return (
    <div className="flex flex-col gap-2 border-t border-slate-800 pt-2">
      <div className="flex items-center gap-2">
        <span className={`min-w-0 flex-1 truncate font-medium ${w ? 'text-emerald-400' : 'text-slate-500'}`} dir="auto">{status}</span>
        {w && (
          <button onPointerDown={() => cmd({ type: 'wallClear' })} className={b}>✕ Clear</button>
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) cmd({ type: 'wallMessage', text })
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" dir="auto" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm" aria-label="Message" />
        <button type="submit" disabled={!text.trim()} className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:bg-slate-800 disabled:text-slate-500">Show</button>
      </form>
      {settings.messages.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {settings.messages.map((m, i) => (
            <button key={i} onPointerDown={() => cmd({ type: 'wallMessage', text: m })} dir="auto" className={`${b} max-w-[14rem] truncate ${w?.kind === 'message' && w.text === m ? '!bg-sky-700 text-white' : ''}`}>
              {m}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button onPointerDown={() => cmd({ type: 'wallShow', kind: 'clock' })} className={`${b} ${on('clock')}`}>🕐 Clock</button>
        {settings.loop.length > 0 && <button onPointerDown={() => cmd({ type: 'wallShow', kind: 'loop' })} className={`${b} ${on('loop')}`}>🔁 Loop</button>}
        <span className="ml-1 self-center text-sm text-slate-400">⏱</span>
        {[1, 3, 5, 10].map((m) => (
          <button key={m} onPointerDown={() => cmd({ type: 'wallCountdown', sec: m * 60 })} className={b}>{m} min</button>
        ))}
        {w?.kind === 'countdown' && (
          <>
            <button onPointerDown={() => cmd({ type: 'wallCountdownPause' })} className={b} aria-label={w.endsAt === null ? 'Resume' : 'Pause'}>{w.endsAt === null ? '▶' : '❚❚'}</button>
            <button onPointerDown={() => cmd({ type: 'wallCountdownAdd', sec: 60 })} className={b}>+1</button>
          </>
        )}
      </div>
      {settings.teams.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button onPointerDown={() => cmd({ type: 'wallShow', kind: 'scoreboard' })} className={`${b} ${on('scoreboard')}`}>🏆 Scores</button>
          {settings.teams.map((t, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className="h-4 w-4 shrink-0 rounded" style={{ backgroundColor: t.color }} />
              <span className="max-w-[6rem] truncate text-sm">{t.name}</span>
              <button onPointerDown={() => send({ type: 'score', team: i, delta: -1 })} className="h-9 w-9 rounded-lg bg-slate-800 text-lg" aria-label={`${t.name} minus 1`}>−</button>
              <span className="w-10 text-center text-lg font-bold tabular-nums">{t.score}</span>
              <button onPointerDown={() => send({ type: 'score', team: i, delta: 1 })} className="h-9 w-9 rounded-lg bg-slate-800 text-lg" aria-label={`${t.name} plus 1`}>+</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** A flag remembered on this tablet. */
function useRemembered(key: string): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  const set = (v: boolean): void => {
    setValue(v)
    try {
      localStorage.setItem(key, v ? '1' : '0')
    } catch {
      /* private mode */
    }
  }
  return [value, set]
}

/** Lyrics on the wall from the tablet: pick a song, then step through it. */
function LyricsBar({ state, live, send }: { state: AppState; live: LyricsLive | null; send: (msg: ClientMessage) => void }) {
  const lyric = (cmd: LyricsCommand): void => send({ type: 'lyrics', cmd })
  const song = live ? state.songs.find((s) => s.id === live.songId) : undefined
  const line = (i: number): string | null => (!song ? null : i < 0 ? 'Start (dark)' : i >= song.lines.length ? 'End (dark)' : song.lines[i] || '(dark)')
  const now = live ? (live.blank ? `Blank · ${line(live.index)}` : line(live.index)) : 'Nothing on the wall'
  const next = live ? line(live.index + 1) : null
  return (
    <div className="flex items-stretch gap-2 border-t border-slate-800 pt-2">
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <select
          value={live?.songId ?? ''}
          onChange={(e) => e.target.value && lyric({ type: 'lyricsLoad', songId: e.target.value })}
          className="max-w-full truncate rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
          aria-label="Song"
          dir="auto"
        >
          {!live && <option value="">Put a song up…</option>}
          {state.songs.map((s) => <option key={s.id} value={s.id}>{s.title || 'Untitled'}</option>)}
        </select>
        <span className={`truncate font-medium ${live?.blank ? 'text-amber-300' : ''}`} dir="auto">{now}</span>
        {next !== null && <span className="truncate text-xs text-slate-500" dir="auto">Next: {next}</span>}
      </div>
      {live && (
        <button onPointerDown={() => lyric({ type: 'lyricsStop' })} className="w-11 shrink-0 rounded-lg bg-slate-800 text-sm" aria-label="Take the song down">✕</button>
      )}
      <button onPointerDown={() => lyric({ type: 'lyricsStep', delta: -1 })} disabled={!live} className="w-11 shrink-0 rounded-lg bg-slate-800 text-lg disabled:opacity-40" aria-label="Previous line">◀</button>
      <button
        onPointerDown={() => lyric({ type: 'lyricsBlank' })}
        disabled={!live}
        className={`w-16 shrink-0 rounded-lg text-sm font-semibold disabled:opacity-40 ${live?.blank ? 'bg-amber-500 text-black' : 'bg-slate-800'}`}
        aria-pressed={!!live?.blank}
      >
        Blank
      </button>
      <button
        onPointerDown={() => lyric({ type: 'lyricsStep', delta: 1 })}
        disabled={!live}
        className="w-28 shrink-0 rounded-lg bg-emerald-600 py-3 text-xl font-black text-white disabled:bg-slate-800 disabled:text-slate-500"
        aria-label="Next line"
      >
        NEXT ▶
      </button>
    </div>
  )
}

function PasswordScreen({ onSubmit }: { onSubmit: (key: string) => void }) {
  const [key, setKey] = useState('')
  return (
    <form
      className="mx-auto flex h-full max-w-xs flex-col justify-center gap-3 px-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(key)
      }}
    >
      <h1 className="text-lg font-semibold">Control Center</h1>
      <label className="text-sm text-slate-400" htmlFor="pw">Password</label>
      <input
        id="pw"
        type="password"
        autoFocus
        value={key}
        onChange={(e) => setKey(e.target.value)}
        className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-base"
      />
      <button className="rounded-md bg-sky-600 px-3 py-2 font-medium text-white">Connect</button>
      <p className="text-xs text-slate-500">Set in Control Center under Settings → Remote.</p>
    </form>
  )
}
