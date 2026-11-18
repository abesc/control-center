import type { AppSettings, DeviceAction, Scene, SoundFrame, TileAction } from '@shared/types'
import type { Store } from '../store'
import { DmxOutput } from './dmx'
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

  constructor(
    private readonly store: Store,
    private readonly onError: (msg: string) => void
  ) {
    this.dmx = new DmxOutput(onError)
    this.spotify = new SpotifyClient(store)
    this.soundSync = new SoundSync(onError)
  }

  applySettings(settings: AppSettings): void {
    this.dmx.configure(settings.integrations.dmx)
    this.soundSync.configure(settings.integrations.soundSync)
  }

  sendSoundFrame(frame: SoundFrame): void {
    this.soundSync.send(frame)
  }

  /**
   * Build scene actions from what's live now: current DMX levels and each
   * WLED device's state. Outlets and Spotify can't be read back, so add them by hand.
   */
  async capture(): Promise<{ actions: Scene['actions']; errors: string[] }> {
    const actions: Scene['actions'] = []
    const errors: string[] = []
    if (this.dmx.enabled) {
      const channels = this.dmx.snapshot()
      if (channels.length) actions.push({ type: 'dmx', channels, fadeMs: 0 })
    }
    await Promise.all(
      this.store.settings.integrations.wled.map(async (device) => {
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

  async effects(deviceId: string): Promise<string[]> {
    const device = this.store.settings.integrations.wled.find((d) => d.id === deviceId)
    if (!device) throw new Error('WLED: unknown device')
    return wledEffects(device)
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
        return runWled(device, action)
      }
      case 'outlet': {
        const device = integrations.outlets.find((d) => d.id === action.deviceId)
        if (!device) throw new Error('Outlet: choose a device for this action')
        return runOutlet(device, action.state)
      }
      case 'spotify':
        return this.spotify.run(action, integrations.spotify.deviceId)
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
    this.dmx.close()
    this.soundSync.close()
  }
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
