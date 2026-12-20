import { useCallback, useEffect, useRef, useState } from 'react'
import { type AppState, type MidiBinding, type PlaybackState, sameMidiControl } from '@shared/types'
import type { DesktopApi } from '../../../preload/api'
import { sendAppVolume } from './appVolume'

/** What the next MIDI message will be bound to. */
export type MidiLearnTarget =
  | { kind: 'tile'; tileId: string }
  | { kind: 'stopAll' }
  | { kind: 'fadeAll' }
  | { kind: 'go' }
  | { kind: 'cuePrevious' }
  | { kind: 'lyricsNext' }
  | { kind: 'lyricsPrevious' }
  | { kind: 'lyricsBlank' }
  | { kind: 'appVolume'; id: string }
  | { kind: 'appMute'; id: string }
  | { kind: 'masterVolume' }
  | { kind: 'cueVolume' }

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export function describeMidi(b: MidiBinding): string {
  const what = b.kind === 'note' ? `Note ${NOTE_NAMES[b.number % 12]}${Math.floor(b.number / 12) - 1} (${b.number})` : `CC ${b.number}`
  return `${what} · ch ${b.channel + 1}${b.device ? ` · ${b.device}` : ''}`
}

interface Options {
  api: DesktopApi
  state: AppState | null
  playback: PlaybackState
  trigger: (tileId: string) => void
  /** hard: cut at once (Stop All); otherwise fade (Fade All). */
  stopAll: (hard?: boolean) => void
  /** Cue list: GO, or step standby back one. */
  cueCommand: (cmd: 'go' | 'previous') => void
  /** Called after a tile is given a pad or key (mapping mode uses it to move on). */
  onTileLearned?: (tileId: string) => void
}

/**
 * USB MIDI through Web MIDI (built into Chromium, so no drivers or native
 * modules, on Mac and Windows). Notes and CC buttons fire tiles and Stop All;
 * CC faders set volumes. With feedback on, pads light while their tile plays.
 */
/** Short label for a tile badge: "C1 · 36" or "CC 21". */
export function shortMidi(b: MidiBinding): string {
  return b.kind === 'note' ? `${NOTE_NAMES[b.number % 12]}${Math.floor(b.number / 12) - 1} · ${b.number}` : `CC ${b.number}`
}

export function useMidi({ api, state, playback, trigger, stopAll, cueCommand, onTileLearned }: Options) {
  const [access, setAccess] = useState<MIDIAccess | null>(null)
  const [devices, setDevices] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [learning, setLearning] = useState<MidiLearnTarget | null>(null)
  const latest = useRef({ state, trigger, stopAll, cueCommand, learning, api, onTileLearned })
  latest.current = { state, trigger, stopAll, cueCommand, learning, api, onTileLearned }
  const ccValues = useRef(new Map<string, number>())

  const enabled = state?.settings.midi.enabled ?? false

  useEffect(() => {
    if (!enabled) {
      setAccess(null)
      setDevices([])
      return
    }
    let live = true
    navigator
      .requestMIDIAccess({ sysex: false })
      .then((a) => {
        if (!live) return
        setAccess(a)
        setError(null)
      })
      .catch((err) => setError(`MIDI unavailable: ${String(err)}`))
    return () => {
      live = false
    }
  }, [enabled])

  // Listen to every input, and keep the device list current as things are plugged in.
  useEffect(() => {
    if (!access) return
    const onMessage = (e: MIDIMessageEvent): void => {
      const data = e.data
      if (!data || data.length < 3) return
      const device = (e.target as MIDIInput).name ?? null
      const status = data[0] & 0xf0
      const channel = data[0] & 0x0f
      const number = data[1]
      const value = data[2]
      const isNoteOn = status === 0x90 && value > 0
      const isCC = status === 0xb0
      if (!isNoteOn && !isCC) return
      const binding: MidiBinding = { kind: isCC ? 'cc' : 'note', channel, number, device }
      const { state: st, trigger: fire, stopAll: stop, cueCommand: cue, learning: learn, api: a, onTileLearned: learned } = latest.current
      if (!st) return

      if (learn) {
        // Volumes need a fader or knob (CC); everything else takes a note or a CC button.
        if ((learn.kind === 'masterVolume' || learn.kind === 'cueVolume' || learn.kind === 'appVolume') && !isCC) return
        if (learn.kind === 'appVolume' || learn.kind === 'appMute') {
          const field = learn.kind === 'appVolume' ? 'volume' : 'mute'
          const id = learn.id
          void a.updateSettings({
            midi: { ...st.settings.midi, appControls: st.settings.midi.appControls.map((c) => (c.id === id ? { ...c, [field]: binding } : c)) }
          })
          setLearning(null)
          return
        }
        if (learn.kind === 'tile') {
          // One pad, one tile: giving a pad to this tile takes it off any other.
          for (const other of Object.values(st.tiles)) {
            if (other.id !== learn.tileId && other.midi && sameMidiControl(other.midi, binding)) void a.updateTile(other.id, { midi: undefined })
          }
          void a.updateTile(learn.tileId, { midi: binding })
          setLearning(null)
          learned?.(learn.tileId)
          return
        }
        void a.updateSettings({ midi: { ...st.settings.midi, [learn.kind]: binding } })
        setLearning(null)
        return
      }

      const m = st.settings.midi
      if (isCC) {
        const key = `${device}|${channel}|${number}`
        const prev = ccValues.current.get(key) ?? 0
        ccValues.current.set(key, value)
        if (m.masterVolume && sameMidiControl(m.masterVolume, binding)) return void a.updateSettings({ masterVolume: value / 127 })
        if (m.cueVolume && sameMidiControl(m.cueVolume, binding)) return void a.updateSettings({ cueVolume: value / 127 })
        // App volume faders (FineTune).
        let handled = false
        for (const c of m.appControls) {
          if (c.volume && sameMidiControl(c.volume, binding)) {
            sendAppVolume(a, c.bundleId, (value / 127) * c.maxPercent)
            handled = true
          }
        }
        if (handled) return
        // A CC used as a button fires as it crosses the middle going up.
        if (!(prev < 64 && value >= 64)) return
      }
      for (const c of m.appControls) if (c.mute && sameMidiControl(c.mute, binding)) void a.toggleAppMute(c.bundleId)
      if (m.stopAll && sameMidiControl(m.stopAll, binding)) return stop(true)
      if (m.fadeAll && sameMidiControl(m.fadeAll, binding)) return stop(false)
      if (m.go && sameMidiControl(m.go, binding)) return cue('go')
      if (m.cuePrevious && sameMidiControl(m.cuePrevious, binding)) return cue('previous')
      // Lyrics go through main to the pixel engine, like the remote's.
      if (m.lyricsNext && sameMidiControl(m.lyricsNext, binding)) return a.sendCommand({ type: 'lyrics', cmd: { type: 'lyricsStep', delta: 1 } })
      if (m.lyricsPrevious && sameMidiControl(m.lyricsPrevious, binding)) return a.sendCommand({ type: 'lyrics', cmd: { type: 'lyricsStep', delta: -1 } })
      if (m.lyricsBlank && sameMidiControl(m.lyricsBlank, binding)) return a.sendCommand({ type: 'lyrics', cmd: { type: 'lyricsBlank' } })
      for (const tile of Object.values(st.tiles)) {
        if (tile.midi && sameMidiControl(tile.midi, binding)) fire(tile.id)
      }
    }
    const attach = (): void => {
      access.inputs.forEach((input) => (input.onmidimessage = onMessage))
      setDevices([...access.inputs.values()].map((i) => i.name ?? 'MIDI device'))
    }
    attach()
    access.onstatechange = attach
    return () => {
      access.inputs.forEach((input) => (input.onmidimessage = null))
      access.onstatechange = null
    }
  }, [access])

  // Pad lights: tell the controller which tiles are playing.
  const lit = useRef(new Map<string, number>())
  useEffect(() => {
    if (!access || !state?.settings.midi.feedback) return
    for (const tile of Object.values(state.tiles)) {
      const b = tile.midi
      if (!b) continue
      const p = playback[tile.id]
      const level = !p ? 0 : p.paused ? 40 : 127
      if (lit.current.get(tile.id) === level) continue
      lit.current.set(tile.id, level)
      const msg = b.kind === 'note' ? [0x90 | b.channel, b.number, level] : [0xb0 | b.channel, b.number, level]
      access.outputs.forEach((out) => {
        // Controllers name their input and output ports the same.
        if (b.device === null || out.name === b.device) out.send(msg)
      })
    }
  }, [access, playback, state])

  const learn = useCallback((target: MidiLearnTarget | null) => setLearning(target), [])
  return { devices, error, learning, learn }
}
