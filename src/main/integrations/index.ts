import { type AppSettings, type DeviceAction, type PixelCommand, type PixelLive, type PixelStatus, type Scene, type SoundFrame, type TileAction, fixtureEnd, lyricsCommand, pixelsCommand, wallCommand } from '@shared/types'
import type { Store } from '../store'
import { DmxOutput } from './dmx'
import { MusicLights } from './music'
import { PixelOutput } from './pixels'
import { runOutlet } from './outlets'
import { SoundSync } from './soundsync'
import { SpotifyClient } from './spotify'
import { captureWled, runWled, wledEffects } from './wled'

/**
 * Runs the non-audio actions of a tile. Audio plays in the renderer; everything
 * that talks to hardware or a web service runs here in the main process.
 */
export class Integrations {
  readonly dmx: DmxOutput
  readonly spotify: SpotifyClient
  readonly soundSync: SoundSync
  readonly music: MusicLights
  readonly pixels: PixelOutput

  constructor(
    private readonly store: Store,
    private readonly onError: (msg: string) => void,
    onPixelStatus: (status: Record<string, PixelStatus>) => void,
    /** Lyrics and pixel effects run in the desktop window's pixel engine; this hands them over and reports what it shows. */
    private readonly pixelEngine: { command: (cmd: PixelCommand) => void; live: () => PixelLive }
  ) {
    this.dmx = new DmxOutput(onError)
    this.spotify = new SpotifyClient(store)
    this.soundSync = new SoundSync(onError)
    this.music = new MusicLights(this.dmx)
    this.pixels = new PixelOutput(onPixelStatus, onError)
  }

  applySettings(settings: AppSettings): void {
    this.dmx.configure(settings.integrations.dmx)
    this.dmx.setFlashSafe(settings.integrations.flashSafe)
    this.soundSync.configure(settings.integrations.soundSync, settings.integrations.flashSafe)
    this.music.configure(settings.integrations)
    this.pixels.configure(settings.integrations.wled, settings.integrations.pixels.simulate)
  }

  /** One frame of analysis from the desktop window: to WLED and to DMX music mode. */
  sendSoundFrame(frame: SoundFrame): void {
    this.soundSync.send(frame)
    this.music.frame(frame)
  }

  /**
   * Build scene actions from what's live now: current DMX levels and each
   * WLED device's state. Outlets and Spotify can't be read back, so add them by hand.
   */
  async capture(): Promise<{ actions: Scene['actions']; errors: string[] }> {
    const actions: Scene['actions'] = []
    const errors: string[] = []
    if (this.dmx.enabled) {
      // Every patched light's channels too, so a capture right after a restart still holds them all.
      const fixtures = this.store.settings.integrations.dmx.fixtures ?? []
      const channels = this.dmx.snapshot(Math.max(0, ...fixtures.map(fixtureEnd)))
      if (channels.length) actions.push({ type: 'dmx', channels, fadeMs: 0 })
    }
    // A pixel effect that's running is part of the look; devices it (or lyrics) draws on can't be read back from WLED.
    const live = this.pixelEngine.live()
    for (const effect of live.effects ?? []) actions.push({ type: 'pixels', op: 'effect', effect })
    const streaming = this.pixels.snapshot()
    await Promise.all(
      this.store.settings.integrations.wled.filter((d) => !streaming[d.id]?.streaming).map(async (device) => {
        try {
          const state = await captureWled(device)
          actions.push({ type: 'wled', deviceId: device.id, mode: 'state', state, preset: 1, color: '#ffffff', brightness: 255, effect: 0, fadeMs: 0 })
        } catch (err) {
          errors.push(errorText(err))
        }
      })
    )
    return { actions, errors }
  }

  private effectNames = new Map<string, string[]>()

  /** Whether a WLED effect strobes or blinks by design (checked by name, since ids differ between versions). */
  private async flashingEffect(deviceId: string, effect: number): Promise<boolean> {
    let names = this.effectNames.get(deviceId)
    if (!names) {
      try {
        names = await this.effects(deviceId)
        this.effectNames.set(deviceId, names)
      } catch {
        return false
      }
    }
    return FLASHING_EFFECT.test(names[effect] ?? '')
  }

  async effects(deviceId: string): Promise<string[]> {
    const device = this.store.settings.integrations.wled.find((d) => d.id === deviceId)
    if (!device) throw new Error('WLED: unknown device')
    return wledEffects(device)
  }

  /**
   * Scoreboard: add delta to a team's score, or set it; team null means every team
   * (e.g. set 0 to reset). Scores are saved, so they last between sessions.
   */
  score(team: number | null, delta?: number, set?: number): void {
    const { integrations } = this.store.settings
    const teams = integrations.wall.teams
    if (team !== null && !teams[team]) throw new Error(`Scoreboard: there's no team ${team + 1}`)
    const next = teams.map((t, i) => {
      if (team !== null && i !== team) return t
      const score = set !== undefined && Number.isFinite(set) ? set : t.score + (Number.isFinite(delta) ? (delta as number) : 0)
      return { ...t, score: Math.max(-99999, Math.min(99999, Math.round(score))) }
    })
    this.store.updateSettings({ integrations: { ...integrations, wall: { ...integrations.wall, teams: next } } })
  }

  /** Run every device action at once; one failing doesn't stop the others. */
  async run(actions: TileAction[]): Promise<void> {
    const device = actions.filter((a): a is DeviceAction => a.type !== 'audio')
    await Promise.all(device.map((a) => this.runOne(a).catch((err) => this.onError(errorText(err)))))
  }

  /** Run one action and throw on failure (used by the Test buttons). */
  async runOne(action: DeviceAction): Promise<void> {
    const { integrations } = this.store.settings
    switch (action.type) {
      case 'dmx':
        if (!this.dmx.enabled) throw new Error('DMX is turned off (Settings → Lighting)')
        this.dmx.set(action.channels, action.fadeMs)
        return
      case 'wled': {
        const device = integrations.wled.find((d) => d.id === action.deviceId)
        if (!device) throw new Error('WLED: choose a device for this action')
        // Flash-safe: every WLED change fades over at least the safe ramp time.
        const safe = integrations.flashSafe
        if (!safe.enabled) return runWled(device, action)
        let effect = action.effect
        if (action.mode === 'color' && effect !== 0 && (await this.flashingEffect(device.id, effect))) effect = 0
        return runWled(device, { ...action, effect, fadeMs: Math.max(action.fadeMs, safe.rampMs) })
      }
      case 'outlet': {
        const device = integrations.outlets.find((d) => d.id === action.deviceId)
        if (!device) throw new Error('Outlet: choose a device for this action')
        return runOutlet(device, action.state)
      }
      case 'spotify':
        return this.spotify.run(action, integrations.spotify.deviceId)
      case 'music': {
        const { integrations: current } = this.store.settings
        const music = current.music
        const enabled = action.state === 'toggle' ? !music.enabled : action.state === 'on'
        if (enabled && !this.dmx.enabled) throw new Error('DMX is turned off (Settings → Lighting)')
        if (enabled && !music.fixtureIds.length) throw new Error('Music lights: choose lights in 💡 Lights → Music first')
        this.store.updateSettings({ integrations: { ...current, music: { ...music, enabled, ...(action.style ? { style: action.style } : {}) } } })
        return
      }
      case 'lyrics': {
        const cmd = lyricsCommand(action)
        if (!cmd) throw new Error('Lyrics: choose a song for this action')
        if (cmd.type === 'lyricsLoad' && !this.store.songs.some((s) => s.id === cmd.songId)) throw new Error('Lyrics: that song was deleted')
        this.pixelEngine.command(cmd)
        return
      }
      case 'wall': {
        if (action.op === 'score') return this.score(action.team, action.delta)
        const cmd = wallCommand(action)
        if (cmd?.type === 'wallMessage' && !cmd.text.trim()) throw new Error('Wall: type the message for this action')
        if (!integrations.wled.some((d) => d.pixels?.kind === 'matrix')) throw new Error('Wall: no pixel walls yet (Settings → Lighting → a WLED device\'s Pixels → matrix)')
        if (cmd) this.pixelEngine.command(cmd)
        return
      }
      case 'pixels':
        if (!integrations.wled.some((d) => d.pixels)) throw new Error('Pixel effect: no pixel devices yet (Settings → Lighting → a WLED device\'s Pixels)')
        this.pixelEngine.command(pixelsCommand(action))
        return
      case 'scene': {
        const scene = this.store.scenes.find((s) => s.id === action.sceneId)
        if (!scene) throw new Error('Scene: choose a scene for this action')
        const fade = action.fadeMs
        // Run the scene's actions together; a fade set on the tile overrides the scene's.
        const results = await Promise.allSettled(
          scene.actions.map((a) =>
            this.runOne(fade !== null && (a.type === 'dmx' || a.type === 'wled') ? { ...a, fadeMs: fade } : a)
          )
        )
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failed.length) throw new Error(`Scene "${scene.name}": ${failed.map((f) => errorText(f.reason)).join('; ')}`)
        return
      }
    }
  }

  close(): void {
    this.music.close()
    this.pixels.close()
    this.dmx.close()
    this.soundSync.close()
  }
}

/** WLED effects that strobe, blink or flash; swapped for solid color in flash-safe mode. */
const FLASHING_EFFECT = /strobe|blink|lightning|flash|police|fireworks starburst|sparkle dark|glitter/i

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
