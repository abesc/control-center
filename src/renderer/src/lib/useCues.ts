import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, ClickMode, CueList } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import type { AudioEngine } from '@/audio/engine'

/** An auto-GO that's counting down, or waiting for a sound to end. */
export interface PendingCue {
  listId: string
  /** The cue that will fire. */
  index: number
  /** Set while waiting for this tile's sound to end. */
  waitingForTile: string | null
  /** When it fires (ms since epoch), once the countdown has started. */
  fireAt: number | null
}

/** Give up on "after the sound ends" if the sound never starts (a missing file). */
const START_TIMEOUT_MS = 10_000
const POLL_MS = 50

/**
 * The cue list's GO. It runs in the desktop window, beside the audio engine,
 * so GO from Space, the tablet, Companion and MIDI all end up here.
 */
export function useCues(opts: {
  api: DesktopApi
  engine: AudioEngine
  stateRef: React.RefObject<AppState | null>
  state: AppState | null
  trigger: (tileId: string, mode?: ClickMode) => void
  stopAll: (hard?: boolean) => void
}) {
  const { api, engine, stateRef, state } = opts
  const fns = useRef(opts)
  fns.current = opts
  const [pending, setPending] = useState<PendingCue | null>(null)
  const pendingRef = useRef<PendingCue | null>(null)
  const watch = useRef<{ sawPlaying: boolean; since: number; waitSec: number } | null>(null)

  const setPend = useCallback((p: PendingCue | null) => {
    pendingRef.current = p
    setPending(p)
  }, [])

  // Standby as this window last set it. A state broadcast can briefly lag behind
  // a GO, so a quick second GO trusts this until main's value changes.
  const localStandby = useRef<{ listId: string; index: number } | null>(null)
  const active = state?.cueLists.find((l) => l.id === state.activeCueListId)
  useEffect(() => {
    localStandby.current = active ? { listId: active.id, index: active.standby } : null
  }, [active?.id, active?.standby])

  const activeList = useCallback((): CueList | undefined => {
    const st = stateRef.current
    return st?.cueLists.find((l) => l.id === st.activeCueListId)
  }, [stateRef])

  const standbyOf = useCallback((list: CueList): number => {
    const local = localStandby.current
    return local && local.listId === list.id ? local.index : list.standby
  }, [])

  const setStandby = useCallback(
    (list: CueList, index: number) => {
      const i = Math.max(0, Math.min(list.cues.length, index))
      localStandby.current = { listId: list.id, index: i }
      void api.updateCueList(list.id, { standby: i })
    },
    [api]
  )

  /** Fire cue `index` of `list`, move standby past it, and arm its auto-GO. */
  const fire = useCallback(
    (list: CueList, index: number) => {
      const cue = list.cues[index]
      if (!cue) return
      const { trigger, stopAll } = fns.current
      const tile = cue.tileId ? stateRef.current?.tiles[cue.tileId] : undefined
      if (cue.stopOthers !== 'none') stopAll(cue.stopOthers === 'stop')
      // From the top, even if it's already playing; fires the tile's own lights and outlets too.
      if (tile) trigger(tile.id, 'restart')
      if (cue.actions.length) void api.runActionList(cue.actions)
      setStandby(list, index + 1)

      const next = index + 1
      if (cue.continue === 'manual' || next >= list.cues.length) return setPend(null)
      if (cue.continue === 'afterEnd' && tile) {
        watch.current = { sawPlaying: false, since: Date.now(), waitSec: cue.waitSec }
        return setPend({ listId: list.id, index: next, waitingForTile: tile.id, fireAt: null })
      }
      watch.current = null
      setPend({ listId: list.id, index: next, waitingForTile: null, fireAt: Date.now() + cue.waitSec * 1000 })
    },
    [api, setStandby, setPend, stateRef]
  )

  /** GO: fire the standby cue. A GO during an auto-GO countdown fires it now. */
  const go = useCallback(() => {
    const list = activeList()
    if (!list) return
    setPend(null)
    fire(list, standbyOf(list))
  }, [activeList, fire, standbyOf, setPend])

  const cancelPending = useCallback(() => setPend(null), [setPend])

  /** Move standby to a cue (clicking a row) without firing anything. */
  const standbyAt = useCallback(
    (index: number) => {
      const list = activeList()
      if (!list) return
      setPend(null)
      setStandby(list, index)
    },
    [activeList, setStandby, setPend]
  )

  const step = useCallback(
    (delta: number) => {
      const list = activeList()
      if (list) standbyAt(standbyOf(list) + delta)
    },
    [activeList, standbyAt, standbyOf]
  )

  // Run the auto-GO clock.
  useEffect(() => {
    if (!pending) return
    const id = setInterval(() => {
      const p = pendingRef.current
      if (!p) return
      const st = stateRef.current
      const list = st?.cueLists.find((l) => l.id === p.listId)
      // The list was edited or switched away from: drop the auto-GO.
      if (!list || st?.activeCueListId !== list.id || !list.cues[p.index]) return setPend(null)
      if (p.waitingForTile) {
        const w = watch.current
        if (!w) return setPend(null)
        const playing = !!engine.playback('main')[p.waitingForTile]
        if (playing) w.sawPlaying = true
        else if (w.sawPlaying) setPend({ ...p, waitingForTile: null, fireAt: Date.now() + w.waitSec * 1000 })
        else if (Date.now() - w.since > START_TIMEOUT_MS) setPend(null)
        return
      }
      if (p.fireAt !== null && Date.now() >= p.fireAt) {
        setPend(null)
        fire(list, p.index)
      }
    }, POLL_MS)
    return () => clearInterval(id)
  }, [pending !== null, engine, fire, setPend, stateRef])

  return { go, step, standbyAt, pending, cancelPending }
}
