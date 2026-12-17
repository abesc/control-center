import type { SettingsTab } from '@/components/SettingsDialog'

export type TourName = 'app' | 'settings'

export interface TourStep {
  title: string
  /** Paragraphs. `code` marks a key. */
  text: string[]
  /** What to light up (a CSS selector). Without one, or if it isn't on screen, the card sits in the middle. */
  target?: string
  /** How the app should look during this step. Everything not named is closed. */
  show?: { settings?: SettingsTab; editing?: boolean; editTile?: boolean; cues?: boolean; lights?: boolean; sidebar?: boolean }
}

const tour = (name: string): string => `[data-tour="${name}"]`

const APP: TourStep[] = [
  {
    title: 'Welcome to Control Center',
    text: ['This short tour shows how to play sounds, run a show and change things. It takes about two minutes.', 'You can leave at any time and come back with the ? button at the top.']
  },
  {
    title: 'Boards are folders',
    target: 'nav[aria-label="Boards"]',
    show: { sidebar: true },
    text: ['Each folder in your sound library is a board. Click one to open it.', 'Drop an audio file into a folder on your computer and its tile appears here by itself.']
  },
  {
    title: 'Click a tile to play it',
    target: `${tour('board')} [data-tile-id]`,
    text: ['Try it now: click this tile.', 'Click it again while it plays to restart a short sound or fade out a long one. Right-click plays it only on your headphone output.']
  },
  {
    title: 'Stop everything',
    target: tour('stops'),
    text: ['FADE ALL brings every sound down smoothly. Its key is ` (left of the 1).', 'STOP ALL cuts everything at once. Its key is Esc. Both work from anywhere in the app.']
  },
  {
    title: 'Volume and tile size',
    target: tour('volumes'),
    text: ['The first slider is for this board and Master is for everything.', 'Make tiles bigger or smaller with ⌘+ and ⌘− (Ctrl on Windows), or pinch on a trackpad.']
  },
  {
    title: 'Edit mode',
    target: 'section[aria-label="Edit board"]',
    show: { editing: true },
    text: ['The Edit button at the top opens this bar. While it’s on, clicking a tile edits it instead of playing it, and dragging a tile moves it.', '🔎 Find sounds searches Freesound.org and adds what you pick to this board.']
  },
  {
    title: 'Change a tile',
    target: 'section[aria-label="Edit tile"]',
    show: { editing: true, editTile: true },
    text: ['Give a tile a name, picture, color, volume or keyboard shortcut. It can also switch lights and outlets when it plays.', '✂ Trim plays only part of a sound. Your audio files are never changed.']
  },
  {
    title: 'Cue lists',
    target: 'aside[aria-label="Cue list"]',
    show: { cues: true },
    text: ['A cue list is the running order for a show. Press GO, or Space, to play the next cue.', 'A cue can fade what’s playing first, and can start the next one by itself.']
  },
  {
    title: 'Lights and scenes',
    target: tour('lights'),
    text: ['💡 Lights has live faders for DMX lights and can make them follow the music.', '🎬 Scenes saves a lighting look so you can bring it back with one click. Both need your lights set up in Settings first.']
  },
  {
    title: 'That’s the app',
    target: tour('settings'),
    text: ['Next, a quick walk through Settings. You can also skip it and take it later from the ? button.']
  }
]

const inSettings = (settings: SettingsTab, title: string, ...text: string[]): TourStep => ({
  title, text, target: '[role="dialog"][aria-label="Settings"]', show: { settings }
})

const SETTINGS: TourStep[] = [
  inSettings('General', 'General: start here', 'Choose your sound folder, the Main output (the speakers everyone hears) and the Cue output (your headphones).', 'Until you pick a separate Cue output, previews play on your computer’s normal output, so the room may hear them.'),
  inSettings('Appearance', 'Appearance', 'Colors, how tiles look, and what they show.', 'Try the tile styles: Colorful, Minimal, and Photo + waveform.'),
  inSettings('Clicks', 'Clicks', 'Decide what happens when you click a sound that’s already playing, and what right-click and clicks with a held key do.'),
  inSettings('MIDI', 'MIDI', 'Plug in a USB pad or fader controller, then use it for Stop All, GO and the volumes.', 'To put sounds on pads, use the 🎹 button at the top of the app.'),
  inSettings('Remote', 'Remote', 'Open the address shown here on a tablet on the same network to run your boards from it. It works with Bitfocus Companion too.', 'The password starts as 123, so change it before a show.'),
  inSettings('Lighting', 'Lighting', 'Add DMX lights and WLED strips.', 'Turn on Flash-safe mode if anyone in the room is sensitive to flashing lights. It limits fast changes and strobes sent from this app, but can’t check presets saved on a WLED strip.'),
  inSettings('Outlets', 'Outlets', 'Add smart plugs (Shelly, Tasmota, Kasa or Sonoff) so a tile or cue can switch them on and off.'),
  inSettings('Spotify', 'Spotify', 'Connect a Spotify Premium account so tiles and cues can control its music. This one needs the internet.'),
  inSettings('Profile', 'Profile', 'Save your whole setup to one file, as a backup or to move to another computer. Tick Sound files to include the sounds.'),
  inSettings('Updates', 'Updates', 'New versions show up here and as an Update button at the top. Nothing installs until you click.'),
  { title: 'You’re ready', target: tour('help'), text: ['Open this ? button any time to repeat either tour or see the keyboard shortcuts.'] }
]

export const TOURS: Record<TourName, TourStep[]> = { app: APP, settings: SETTINGS }
