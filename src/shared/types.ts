// Data model shared by the main process, the desktop UI and the tablet remote.

/** What a click does while the tile's sound is already playing. */
export type SecondClick = 'restart' | 'pauseResume' | 'stop' | 'overlap' | 'fadeOut'

export const SECOND_CLICK_LABELS: Record<SecondClick, string> = {
  restart: 'Restart from the beginning',
  pauseResume: 'Pause / resume',
  stop: 'Stop',
  overlap: 'Play another overlapping copy',
  fadeOut: 'Fade out'
}

export type TileSize = '1x1' | '2x1' | '1x2' | '2x2'

/**
 * A tile runs a list of actions when it is clicked. Playing its sound file is
 * the first kind; lighting, outlets, Spotify and FreeShow get their own action
 * types here later, without changing how tiles or triggers work.
 */
/**
 * What a click does. 'default' is a plain click: play, or the tile's
 * second-click behaviour if it's already playing. Modifier clicks map to these.
 */
export type ClickMode = 'default' | 'restart' | 'stop' | 'fadeOut' | 'pauseResume' | 'overlap' | 'preview' | 'edit' | 'none'

export const CLICK_MODE_LABELS: Record<ClickMode, string> = {
  default: 'Same as a normal click',
  restart: 'Restart from the beginning',
  stop: 'Stop',
  fadeOut: 'Fade out',
  pauseResume: 'Pause / resume',
  overlap: 'Play another overlapping copy',
  preview: 'Preview in headphones (cue output)',
  edit: 'Open the tile editor',
  none: 'Nothing'
}

/** Click modes that only stop, preview or edit; they don't fire a tile's lights, outlets or Spotify. */
export const QUIET_CLICK_MODES: ReadonlySet<ClickMode> = new Set(['stop', 'fadeOut', 'preview', 'edit', 'none'])

export interface ClickSettings {
  /** What clicking a playing sound does, for tiles set to "Default". */
  shortSecondClick: SecondClick
  /** Same, for sounds of LONG_SOUND_SEC or more (music beds). */
  longSecondClick: SecondClick
  modifiers: {
    /** ⌘ on Mac, Ctrl on Windows. */
    primary: ClickMode
    shift: ClickMode
    /** ⌥ Option on Mac, Alt on Windows. */
    alt: ClickMode
    /** Right-click. */
    right: ClickMode
    /** ⌃ Control-click on a Mac (on Windows, Ctrl is the primary modifier). */
    control: ClickMode
  }
}

/** Sounds this long (after trim) count as long for the click defaults. */
export const LONG_SOUND_SEC = 30
/** Before a file is measured, fall back to its size to guess its length. */
const LONG_FILE_BYTES = 5 * 1024 * 1024

export interface AudioAction {
  type: 'audio'
  /** 'default' follows Settings → Clicks (short or long sound default). */
  secondClick: SecondClick | 'default'
  /** 0..1, applied before the board and master volume. */
  volume: number
  loop: boolean
  fadeInMs: number
  fadeOutMs: number
  /** Device actions fired at set times while the track plays. */
  cues?: TimedCue[]
  /** Auto-level this sound to the target loudness (default on). */
  normalize?: boolean
  /** Play only part of the file (non-destructive). Seconds in the file. */
  trimStartSec?: number
  /** null or absent plays to the end of the file. */
  trimEndSec?: number | null
  /** Fade out over this long before the trimmed end. */
  endFadeMs?: number
  /** Whether this sound drives music lights (DMX music mode and WLED Sound Sync). Absent: 'auto'. */
  lights?: SoundLights
}

/** 'auto' follows Settings → Lighting → "Sounds that drive the lights". */
export type SoundLights = 'auto' | 'always' | 'never'

/** The part of the file a tile plays: [start, end]; end null means the file's end. */
export function trimOf(action: AudioAction | undefined): [number, number | null] {
  return [Math.max(0, action?.trimStartSec ?? 0), action?.trimEndSec ?? null]
}

/** A mark on a track's timeline, e.g. "at 0:32, go red". */
export interface TimedCue {
  id: string
  atSec: number
  label: string
  actions: DeviceAction[]
}

/** Set DMX channels (1-512) on the configured universe, optionally fading. */
export interface DmxAction {
  type: 'dmx'
  channels: { channel: number; value: number }[]
  fadeMs: number
}

/** 'state' replays a full WLED state captured from the device (used by scenes). */
export type WledMode = 'preset' | 'color' | 'on' | 'off' | 'toggle' | 'state'

export interface WledAction {
  type: 'wled'
  deviceId: string
  mode: WledMode
  preset: number
  /** #rrggbb */
  color: string
  /** 0..255 */
  brightness: number
  /** WLED effect id; 0 is solid. */
  effect: number
  fadeMs: number
  /** Captured WLED state for mode 'state'. */
  state?: Record<string, unknown>
}

export type SwitchState = 'on' | 'off' | 'toggle'

export interface OutletAction {
  type: 'outlet'
  deviceId: string
  state: SwitchState
}

export type SpotifyCommand = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'volume'

export interface SpotifyAction {
  type: 'spotify'
  command: SpotifyCommand
  /** Track, album, playlist or artist: a spotify: URI or open.spotify.com link. Empty resumes. */
  uri: string
  /** 0..100, for the volume command. */
  volume: number
}

/** Recall a saved scene; fadeMs overrides the scene's fades when set. */
export interface SceneAction {
  type: 'scene'
  sceneId: string
  fadeMs: number | null
}

/** Turn DMX music mode on or off; style, when set, switches the look too. */
export interface MusicAction {
  type: 'music'
  state: SwitchState
  style: MusicStyle | null
}

export type LyricsOp = 'load' | 'next' | 'previous' | 'blank' | 'stop'

export const LYRICS_OP_LABELS: Record<LyricsOp, string> = {
  load: 'Put a song up',
  next: 'Next line',
  previous: 'Previous line',
  blank: 'Blank the wall',
  stop: 'Take the song down'
}

/**
 * Lyrics on the pixel walls. 'load' puts songId up, dark before its first line
 * unless line (1-based) is set. Runs in the desktop window, where the pixel engine is.
 */
export interface LyricsAction {
  type: 'lyrics'
  op: LyricsOp
  songId: string | null
  line: number | null
}

/** The engine command a lyrics action stands for; null when it names no song. */
export function lyricsCommand(action: LyricsAction): LyricsCommand | null {
  switch (action.op) {
    case 'load':
      return action.songId ? { type: 'lyricsLoad', songId: action.songId, index: action.line ? action.line - 1 : -1 } : null
    case 'next':
      return { type: 'lyricsStep', delta: 1 }
    case 'previous':
      return { type: 'lyricsStep', delta: -1 }
    case 'blank':
      return { type: 'lyricsBlank', blank: true }
    case 'stop':
      return { type: 'lyricsStop' }
  }
}

export type PixelsOp = 'effect' | 'colors' | 'stop' | 'handBack'

export const PIXELS_OP_LABELS: Record<PixelsOp, string> = {
  effect: 'Run an effect',
  colors: 'Change the colors only',
  stop: 'Stop the effect (on its devices)',
  handBack: 'Hand every device back to WLED'
}

/**
 * Pixel effects (lib/pixels/effects.ts), drawn in the desktop window like lyrics.
 * 'colors' keeps whatever effect is running and gives it effect.colors (one-tap team looks);
 * with nothing running, it starts effect as given.
 */
export interface PixelsAction {
  type: 'pixels'
  op: PixelsOp
  effect: PixelEffect
}

/** The engine command a pixels action stands for. */
export function pixelsCommand(action: PixelsAction): PixelCommand {
  switch (action.op) {
    case 'effect':
      return { type: 'effect', effect: action.effect }
    case 'colors':
      return { type: 'effectColors', colors: action.effect.colors, fallback: action.effect, deviceIds: action.effect.deviceIds }
    case 'stop':
      return { type: 'effect', effect: null, deviceIds: action.effect.deviceIds }
    case 'handBack':
      return { type: 'handBack' }
  }
}

export type WallOp = 'message' | 'clock' | 'countdown' | 'pause' | 'scoreboard' | 'loop' | 'clear' | 'score'

export const WALL_OP_LABELS: Record<WallOp, string> = {
  message: 'Show a message',
  clock: 'Show the clock',
  countdown: 'Start a countdown',
  pause: 'Pause / resume the countdown',
  scoreboard: 'Show the scoreboard',
  loop: 'Start the walk-in loop',
  clear: 'Clear the wall',
  score: 'Change a score'
}

/**
 * The wall extras: a message, the clock, a countdown, the scoreboard or the
 * walk-in loop, over lyrics (the next lyrics step takes the wall back).
 * 'score' adds delta to team (0-based) without changing what's showing.
 */
export interface WallAction {
  type: 'wall'
  op: WallOp
  text: string
  sec: number
  team: number
  delta: number
}

/** The engine command a wall action stands for; null for 'score', which main handles itself. */
export function wallCommand(action: WallAction): WallCommand | null {
  switch (action.op) {
    case 'message':
      return { type: 'wallMessage', text: action.text }
    case 'countdown':
      return { type: 'wallCountdown', sec: action.sec }
    case 'pause':
      return { type: 'wallCountdownPause' }
    case 'clock':
    case 'scoreboard':
    case 'loop':
      return { type: 'wallShow', kind: action.op }
    case 'clear':
      return { type: 'wallClear' }
    case 'score':
      return null
  }
}

/** Actions that run in the main process and talk to hardware or services. */
export type DeviceAction = DmxAction | WledAction | OutletAction | SpotifyAction | SceneAction | MusicAction | LyricsAction | PixelsAction | WallAction

/** A saved lighting setup: a named list of actions, recalled together. */
export interface Scene {
  id: string
  name: string
  color: string
  /** DMX, WLED, outlet or Spotify actions. Scenes can't contain other scenes. */
  actions: Exclude<DeviceAction, SceneAction>[]
}

export type TileAction = AudioAction | DeviceAction

/** What happens to sounds already playing when a cue fires. */
export type CueStopOthers = 'none' | 'fade' | 'stop'

export const CUE_STOP_LABELS: Record<CueStopOthers, string> = {
  none: 'Keep playing',
  fade: 'Fade out (Fade All time)',
  stop: 'Cut at once'
}

/**
 * After a cue fires: wait for the next GO, or GO the next cue by itself,
 * waitSec after this cue starts, or waitSec after its sound ends.
 */
export type CueContinue = 'manual' | 'afterStart' | 'afterEnd'

export const CUE_CONTINUE_LABELS: Record<CueContinue, string> = {
  manual: 'Wait for GO',
  afterStart: 'Auto-GO the next cue after this one starts',
  afterEnd: 'Auto-GO the next cue after this sound ends'
}

/** One step in a cue list: play a tile's sound and/or run device actions. */
export interface Cue {
  id: string
  /** '' shows the tile's title. */
  label: string
  /** For the operator, e.g. "when the speaker says welcome". */
  notes: string
  /** Tile to play (from the top, with its own lights and outlets); null for a cue that only runs actions. */
  tileId: string | null
  stopOthers: CueStopOthers
  /** Lights, WLED, outlets, Spotify or scenes, run as the cue fires. */
  actions: DeviceAction[]
  continue: CueContinue
  /** Seconds to wait before an auto-GO. */
  waitSec: number
}

/** An ordered show: GO fires the standby cue and moves standby down one. */
export interface CueList {
  id: string
  name: string
  cues: Cue[]
  /** Index of the cue the next GO fires; cues.length means the list is done. */
  standby: number
}

export function cueLabel(cue: Cue, tiles: Record<string, Tile>): string {
  if (cue.label.trim()) return cue.label
  const tile = cue.tileId ? tiles[cue.tileId] : undefined
  if (tile) return `${tile.emoji ? `${tile.emoji} ` : ''}${tile.title}`
  if (cue.actions.length) return cue.actions.map((a) => ACTION_LABELS[a.type]).join(', ')
  return 'Empty cue'
}

export const ACTION_LABELS: Record<DeviceAction['type'], string> = {
  scene: 'Scene',
  dmx: 'DMX lighting',
  wled: 'WLED',
  outlet: 'Smart outlet',
  spotify: 'Spotify',
  music: 'Music lights',
  lyrics: 'Lyrics',
  pixels: 'Pixel effect',
  wall: 'Wall'
}

export const ACTION_ICONS: Record<DeviceAction['type'], string> = {
  scene: '🎬',
  dmx: '💡',
  wled: '🌈',
  outlet: '🔌',
  spotify: '🟢',
  music: '🎵',
  lyrics: '🎤',
  pixels: '✨',
  wall: '🪧'
}

/**
 * How DMX lights follow the music.
 * follow: brightness follows the level, colors stay as set.
 * pulse: the set colors flash on each beat.
 * step: each beat moves the lights to the next palette color (a chase across lights).
 * spectrum: bass, mids and highs drive red, green and blue.
 */
export type MusicStyle = 'follow' | 'pulse' | 'step' | 'spectrum'

export const MUSIC_STYLE_LABELS: Record<MusicStyle, string> = {
  follow: 'Follow the level',
  pulse: 'Pulse on the beat',
  step: 'Color step on the beat',
  spectrum: 'Spectrum (bass/mid/high → R/G/B)'
}

export interface MusicLightsSettings {
  /** Music mode is running. */
  enabled: boolean
  /** Fixtures (Fixture.id) that follow the music. */
  fixtureIds: string[]
  style: MusicStyle
  /** What brightness follows in 'follow' and 'step', and for dimmer-only lights. */
  drive: 'bass' | 'volume'
  /** Lowest brightness, 0..100 %, so lights never go fully dark between beats. */
  floor: number
  /** Multiplies the analysed levels; 0.3..3. */
  sensitivity: number
  /** #rrggbb colors for 'step' (and for black lights in 'follow' and 'pulse'). */
  palette: string[]
  /** Which sounds drive the lights (WLED Sound Sync too); a sound's own setting overrides it. */
  sounds: 'all' | 'long'
}

/**
 * Flash-safe mode. Every DMX channel changes no faster than a full swing over
 * rampMs (so at most one full flash every 2 × rampMs, well under the 3 flashes
 * a second that photosensitivity guidelines set as the limit), strobe channels
 * stay at 0, WLED actions fade over at least rampMs, and WLED Sound Sync gets
 * smoothed levels with no beat flags.
 */
export interface FlashSafeSettings {
  enabled: boolean
  rampMs: number
}

export const DEFAULT_MUSIC_PALETTE = ['#ff0040', '#ff8000', '#ffe000', '#00ff60', '#00b0ff', '#8040ff']

/** Whether a sound feeds the music-light analysis. */
export function drivesLights(tile: Tile, sounds: MusicLightsSettings['sounds']): boolean {
  const mode = tile.actions.find((a): a is AudioAction => a.type === 'audio')?.lights ?? 'auto'
  if (mode !== 'auto') return mode === 'always'
  return sounds === 'all' || isLongSound(tile)
}

/** What one DMX channel of a light does. */
export type FixtureChannel = 'dimmer' | 'red' | 'green' | 'blue' | 'white' | 'amber' | 'uv' | 'strobe' | 'other'

export const FIXTURE_CHANNEL_LABELS: Record<FixtureChannel, string> = {
  dimmer: 'Dimmer',
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  white: 'White',
  amber: 'Amber',
  uv: 'UV',
  strobe: 'Strobe',
  other: 'Other'
}

/** Short fader caption. */
export const FIXTURE_CHANNEL_SHORT: Record<FixtureChannel, string> = {
  dimmer: 'DIM', red: 'R', green: 'G', blue: 'B', white: 'W', amber: 'A', uv: 'UV', strobe: 'STR', other: '·'
}

/** A light on the DMX universe: channels in order from its start address. */
export interface Fixture {
  id: string
  name: string
  /** First DMX channel, 1-512 (the address set on the light). */
  address: number
  channels: FixtureChannel[]
}

export const FIXTURE_PRESETS: { name: string; channels: FixtureChannel[] }[] = [
  { name: 'Dimmer (1 ch)', channels: ['dimmer'] },
  { name: 'RGB (3 ch)', channels: ['red', 'green', 'blue'] },
  { name: 'RGBW (4 ch)', channels: ['red', 'green', 'blue', 'white'] },
  { name: 'Dimmer + RGB (4 ch)', channels: ['dimmer', 'red', 'green', 'blue'] },
  { name: 'Dimmer + RGBW (5 ch)', channels: ['dimmer', 'red', 'green', 'blue', 'white'] }
]

export function fixturePresetName(channels: FixtureChannel[]): string | null {
  return FIXTURE_PRESETS.find((p) => p.channels.join() === channels.join())?.name ?? null
}

/** Last channel a fixture uses. */
export function fixtureEnd(f: Fixture): number {
  return f.address + f.channels.length - 1
}

/** "Stage left · Red" for a DMX channel, or null if no fixture uses it. */
export function describeDmxChannel(fixtures: Fixture[], channel: number): string | null {
  for (const f of fixtures) {
    const i = channel - f.address
    if (i >= 0 && i < f.channels.length) return `${f.name} · ${FIXTURE_CHANNEL_LABELS[f.channels[i]]}`
  }
  return null
}

/**
 * DMX values for a color on a fixture. RGBW lights take the shared white part
 * on their white channel, which looks cleaner than mixing it from R, G and B.
 */
export function colorChannels(f: Fixture, hex: string): { channel: number; value: number }[] {
  let r = parseInt(hex.slice(1, 3), 16)
  let g = parseInt(hex.slice(3, 5), 16)
  let b = parseInt(hex.slice(5, 7), 16)
  const out: { channel: number; value: number }[] = []
  const has = (role: FixtureChannel): boolean => f.channels.includes(role)
  let w = 0
  if (has('white') && (has('red') || has('green') || has('blue'))) {
    w = Math.min(r, g, b)
    r -= w
    g -= w
    b -= w
  } else if (has('white')) w = Math.max(r, g, b)
  const values: Partial<Record<FixtureChannel, number>> = { red: r, green: g, blue: b, white: w }
  f.channels.forEach((role, i) => {
    const v = values[role]
    if (v !== undefined) out.push({ channel: f.address + i, value: v })
  })
  return out
}

export interface WledDevice {
  id: string
  name: string
  host: string
  /** Set when Control Center draws this device's pixels itself and streams them (DDP). */
  pixels?: PixelLayout
}

/**
 * The shape of a WLED device's LEDs, as Control Center draws them. Pixels are sent in logical
 * order (a strip from its first LED; a matrix left to right, top to bottom) and WLED's own 2D
 * panel settings handle the wiring, as long as Config → Sync Interfaces → "Respect LED Maps" is on.
 */
export interface PixelLayout {
  kind: 'strip' | 'matrix'
  /** Strip: number of LEDs. Matrix: columns. */
  width: number
  /** Matrix: rows. Ignored for strips. */
  height: number
  /** Strips only, for the preview: drawn standing up (first LED at the bottom) or lying across. */
  upright: boolean
  /** Upper limit on brightness, 10-100 %, applied to everything sent. */
  maxBrightness: number
  /** DDP port; WLED listens on 4048. */
  port: number
}

export const DEFAULT_PIXEL_LAYOUT: PixelLayout = { kind: 'strip', width: 120, height: 1, upright: true, maxBrightness: 60, port: 4048 }

export function pixelCount(l: PixelLayout): number {
  return l.kind === 'strip' ? l.width : l.width * l.height
}

/** Columns × rows as drawn: an upright strip is one column. */
export function pixelGrid(l: PixelLayout): { cols: number; rows: number } {
  if (l.kind === 'matrix') return { cols: l.width, rows: l.height }
  return l.upright ? { cols: 1, rows: l.width } : { cols: l.width, rows: 1 }
}

/** What main knows about one pixel device. */
export interface PixelStatus {
  /** null until the first check. */
  reachable: boolean | null
  /** Frames went out in the last 2 s (or would have, in Simulate). */
  streaming: boolean
  /** WLED reports it's showing streamed data. */
  live: boolean
  /** From WLED's /json/info, to compare with the layout here. */
  ledCount?: number
  matrix?: { w: number; h: number }
  version?: string
}

export type PixelTestPattern = 'first' | 'dot' | 'orientation' | 'colors'

/** A song for the LED wall: one step per line. A blank line is a dark step. */
export interface Song {
  id: string
  title: string
  lines: string[]
  /** 'auto' decides each line from its letters. */
  direction: 'auto' | 'rtl' | 'ltr'
  /** The tile that plays this song's track, if any. */
  tileId?: string
  /**
   * Tap to time: when each line starts, in seconds of the track's file (null: not
   * timed). With times, the lines follow the track whenever its tile plays.
   */
  times?: (number | null)[]
  /** When the wall goes dark after the last line; null or missing: it stays until the track ends. */
  endSec?: number | null
  /** Let the lines follow the track (on unless turned off). */
  follow?: boolean
}

/** A song that has tap timing and follows its track. */
export function songFollows(song: Song): boolean {
  return !!song.tileId && song.follow !== false && !!song.times?.some((t) => typeof t === 'number')
}

/** The step a timed song is on at sec in its track: -1 before the first line, lines.length after endSec. */
export function timedIndex(song: Song, sec: number): number {
  if (song.endSec != null && sec >= song.endSec) return song.lines.length
  let index = -1
  song.times?.forEach((t, i) => {
    if (typeof t === 'number' && t <= sec && i < song.lines.length) index = i
  })
  return index
}

/** The bitmap fonts bundled for the wall (lib/pixels/fonts.generated.ts). */
export type PixelFontId = 'small' | 'large' | 'bold' | 'tall'

export interface LyricsSettings {
  /** Walls (matrix devices) that show lyrics; empty means every matrix. */
  deviceIds: string[]
  /** One big line, two small lines, or whichever fits (scrolling when neither does). */
  layout: 'auto' | 'one' | 'two'
  /** For one line. */
  font: PixelFontId
  /** For two lines. */
  smallFont: PixelFontId
  /** #rrggbb */
  color: string
  /** 'start' puts Hebrew lines on the right and English on the left. */
  align: 'center' | 'start'
  transition: 'cut' | 'fade'
  /** Pixels per second for lines too long to fit. */
  scrollSpeed: number
  /** Words in the color above, or in the running effect's first color (e.g. the team color). */
  colorFrom: 'set' | 'effect'
  /** How bright a running effect stays behind the words, 0..100 %. */
  backdrop: number
  /** Hebrew vowel points and cantillation marks; off by default, as they don't fit at this size. */
  keepMarks: boolean
}

export const DEFAULT_LYRICS: LyricsSettings = {
  deviceIds: [],
  layout: 'auto',
  font: 'bold',
  smallFont: 'small',
  color: '#ffffff',
  align: 'center',
  transition: 'fade',
  scrollSpeed: 24,
  colorFrom: 'set',
  backdrop: 20,
  keepMarks: false
}

/**
 * solid: the first color (each beat steps to the next when reacting to beats).
 * fade: slowly through the colors. chase: bands of the colors running along.
 * rainbow: every hue, moving. sparkle: twinkles in the colors.
 * vu: a level meter on strips, a spectrum on walls (always follows the music).
 */
export type PixelEffectStyle =
  | 'solid'
  | 'fade'
  | 'breathe'
  | 'gradient'
  | 'chase'
  | 'wave'
  | 'scanner'
  | 'comet'
  | 'rainbow'
  | 'sparkle'
  | 'twinkle'
  | 'rain'
  | 'fire'
  | 'strobe'
  | 'vu'

export const PIXEL_EFFECT_LABELS: Record<PixelEffectStyle, string> = {
  solid: 'Solid',
  fade: 'Fade',
  breathe: 'Breathe',
  gradient: 'Gradient',
  chase: 'Chase',
  wave: 'Wave',
  scanner: 'Scanner',
  comet: 'Comet',
  rainbow: 'Rainbow',
  sparkle: 'Sparkle',
  twinkle: 'Twinkle',
  rain: 'Rain',
  fire: 'Fire',
  strobe: 'Strobe',
  vu: 'VU meter'
}

/** off: runs at its own pace. level: brightness follows the music. beat: flashes (and steps colors) on each beat. */
export type PixelReact = 'off' | 'level' | 'beat'

export const PIXEL_REACT_LABELS: Record<PixelReact, string> = {
  off: 'No',
  level: 'Level',
  beat: 'Beat'
}

export interface PixelEffect {
  style: PixelEffectStyle
  /** #rrggbb, at least one (rainbow ignores them). */
  colors: string[]
  /** 0.25..4, 1 is the normal pace. */
  speed: number
  /** 5..100 %, under each device's own limit. */
  brightness: number
  react: PixelReact
  /** The devices it runs on, in order along the path; empty means every pixel device, in settings order. */
  deviceIds: string[]
  /** Devices run backwards (e.g. down the second stick). */
  reversed: string[]
  /** One run through the devices in order, so a chase goes up one stick, across the wall and on; or the same on each. */
  span: boolean
}

export const DEFAULT_PIXEL_EFFECT: PixelEffect = {
  style: 'chase',
  colors: ['#ff0040', '#00b0ff'],
  speed: 1,
  brightness: 100,
  react: 'off',
  deviceIds: [],
  reversed: [],
  span: true
}

/** Named colors for one-tap looks: teams for color war, age groups. */
export interface PixelPalette {
  id: string
  name: string
  colors: { name: string; color: string }[]
}

export const DEFAULT_PIXEL_PALETTES: PixelPalette[] = [
  {
    id: 'teams',
    name: 'Teams',
    colors: [
      { name: 'Red', color: '#ff1030' },
      { name: 'Blue', color: '#1060ff' },
      { name: 'Green', color: '#10d040' },
      { name: 'Yellow', color: '#ffc800' }
    ]
  },
  {
    id: 'ages',
    name: 'Age groups',
    colors: [
      { name: 'Group 1', color: '#ff6000' },
      { name: 'Group 2', color: '#a020ff' },
      { name: 'Group 3', color: '#00d0c0' },
      { name: 'Group 4', color: '#ff40a0' }
    ]
  }
]

/** What's on the wall: a song and its step. -1 is before the first line, lines.length after the last. */
export interface LyricsLive {
  songId: string
  index: number
  /** Dark for now, keeping the place. */
  blank: boolean
}

export interface PixelTest {
  pattern: PixelTestPattern
  /** One device, or null for every pixel device. */
  deviceId: string | null
}

/** What the pixel engine is drawing right now. */
export interface PixelLive {
  test: PixelTest | null
  lyrics: LyricsLive | null
  /** Effects running now, each on its own devices (none share a device). */
  effects: PixelEffect[]
  wall: WallShow | null
}

/**
 * What the wall extras are showing, over any lyrics. A countdown runs to endsAt
 * (the desktop computer's clock) or, while paused, holds leftMs.
 */
export type WallShow =
  | { kind: 'message'; text: string }
  | { kind: 'clock' }
  | { kind: 'countdown'; endsAt: number | null; leftMs: number }
  | { kind: 'scoreboard' }
  | { kind: 'loop' }

export interface WallTeam {
  name: string
  /** #rrggbb */
  color: string
  score: number
}

export interface WallSettings {
  /** Saved messages, one tap to show. */
  messages: string[]
  /** The walk-in loop's messages, shown in turn. */
  loop: string[]
  /** Seconds per loop message (longer when one has to scroll). */
  loopSec: number
  clock24: boolean
  /** Text color, or the running effect's first color on the wall (e.g. the team color). */
  color: string
  colorFrom: 'set' | 'effect'
  /** Pixels per second for messages too long to fit. */
  scrollSpeed: number
  /** The scoreboard, kept between sessions (color war runs for days). */
  teams: WallTeam[]
}

export interface FreeShowSettings {
  /** Following: ask FreeShow for the live slide about twice a second. */
  enabled: boolean
  /** The FreeShow computer, e.g. 192.168.1.20 (127.0.0.1 when it's this one). */
  host: string
  /** FreeShow's REST API port: its WebSocket port + 1 (5506 by default). */
  port: number
  /** FreeShow's API password, if one is set there. */
  key: string
}

export const DEFAULT_FREESHOW: FreeShowSettings = { enabled: false, host: '127.0.0.1', port: 5506, key: '' }

/** How following FreeShow is going, for the Lyrics panel. */
export interface FreeShowStatus {
  enabled: boolean
  /** Reached FreeShow on the last try. */
  connected: boolean
  error: string | null
  /** The live slide's text ('' when the output is clear). */
  text: string
}

export const DEFAULT_WALL: WallSettings = {
  messages: ['Welcome!', 'Lights out in 5 minutes'],
  loop: ['Welcome!'],
  loopSec: 6,
  clock24: false,
  color: '#ffffff',
  colorFrom: 'set',
  scrollSpeed: 24,
  teams: [
    { name: 'Red', color: '#ff1030', score: 0 },
    { name: 'Blue', color: '#1060ff', score: 0 }
  ]
}

/** m:ss, or h:mm:ss from an hour up; whole seconds, rounded up so 0:00 is the end. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** Everything that can drive the pixel engine (the desktop window, the Lights window, later the tablet and cues). */
export type PixelCommand =
  | { type: 'test'; test: PixelTest | null }
  /** Stop everything and give every device back to WLED. */
  | { type: 'handBack' }
  /** Put a song on the wall (before its first line unless an index is given). */
  | { type: 'lyricsLoad'; songId: string; index?: number }
  | { type: 'lyricsStep'; delta: number }
  /** Dark while keeping the place; toggles without a value. */
  | { type: 'lyricsBlank'; blank?: boolean }
  | { type: 'lyricsStop' }
  /** The slide FreeShow has live (main sends it while following FreeShow); null stops following. */
  | { type: 'freeshowText'; text: string | null }
  /**
   * Run an effect on its devices (taking them from any other effect), or with null
   * stop effects on deviceIds (empty or left out: every device).
   */
  | { type: 'effect'; effect: PixelEffect | null; deviceIds?: string[] }
  /** Recolor the effects on deviceIds (empty or left out: all of them); with none running there, start fallback. */
  | { type: 'effectColors'; colors: string[]; fallback?: PixelEffect; deviceIds?: string[] }
  | WallCommand

/** The wall extras: what the tablet, Companion and actions may send. */
export type WallCommand =
  | { type: 'wallMessage'; text: string }
  | { type: 'wallShow'; kind: 'clock' | 'scoreboard' | 'loop' }
  /** Start a countdown from sec. */
  | { type: 'wallCountdown'; sec: number }
  | { type: 'wallCountdownPause' }
  /** Add (or take off) time on the countdown showing. */
  | { type: 'wallCountdownAdd'; sec: number }
  | { type: 'wallClear' }

/** The lyrics part of PixelCommand: what the remote, Companion, MIDI and actions may send. */
export type LyricsCommand = Extract<PixelCommand, { type: 'lyricsLoad' | 'lyricsStep' | 'lyricsBlank' | 'lyricsStop' }>

export type OutletKind = 'shelly-gen1' | 'shelly-gen2' | 'tasmota' | 'kasa' | 'sonoff-diy'

export const OUTLET_KIND_LABELS: Record<OutletKind, string> = {
  'shelly-gen1': 'Shelly (Gen 1)',
  'shelly-gen2': 'Shelly (Plus / Pro / Gen 2+)',
  tasmota: 'Tasmota',
  kasa: 'TP-Link Kasa',
  'sonoff-diy': 'Sonoff (DIY / LAN mode)'
}

export interface OutletDevice {
  id: string
  name: string
  host: string
  kind: OutletKind
  /** Relay index on multi-relay devices; 0 for single outlets. */
  channel: number
}

export interface IntegrationSettings {
  dmx: {
    enabled: boolean
    protocol: 'artnet' | 'sacn'
    /** Art-Net: target IP or broadcast address. sACN: blank for multicast. */
    host: string
    universe: number
    /** The lights on this universe, for the live faders. */
    fixtures: Fixture[]
  }
  wled: WledDevice[]
  outlets: OutletDevice[]
  /** Streams analysis of the playing audio to WLED's audio-reactive effects. */
  soundSync: {
    enabled: boolean
    /** '' sends to WLED's multicast group 239.0.0.1; or a single device IP. */
    host: string
    port: number
    /** Multiplies levels before sending, for quiet or loud mixes. */
    gain: number
  }
  /** DMX lights following the music, from the same analysis as WLED Sound Sync. */
  music: MusicLightsSettings
  /** For light-sensitive people: no sudden light changes anywhere. */
  flashSafe: FlashSafeSettings
  /** Pixels that Control Center draws and streams to WLED devices (see WledDevice.pixels). */
  pixels: {
    /** Draw frames and show them in the preview without sending anything. */
    simulate: boolean
    /** One-tap looks in ✨ Effects. */
    palettes: PixelPalette[]
  }
  lyrics: LyricsSettings
  wall: WallSettings
  /** Show the slide FreeShow has live on the lyric walls (its API, Settings → Connections in FreeShow). */
  freeshow: FreeShowSettings
  spotify: {
    /** From the user's own app at developer.spotify.com. */
    clientId: string
    /** Spotify Connect device to play on; '' uses whichever is active. */
    deviceId: string
  }
}

export const SPOTIFY_REDIRECT_URI = 'http://127.0.0.1:8974/callback'

/**
 * Settings for one sound file. Stored apart from the audio itself and matched
 * to files by path first, then by content fingerprint, so a renamed or moved
 * file keeps its settings.
 */
export interface Tile {
  id: string
  /** Path relative to the library folder, using forward slashes. '' for custom tiles. */
  path: string
  /**
   * Set only on custom tiles: tiles made in the app, with no sound file, that
   * run device actions (e.g. "Blackout"). File tiles take their board from their folder.
   */
  boardId?: string
  fingerprint: string
  size: number
  mtimeMs: number
  /** True while the file is not on disk. The tile is kept so it can reattach. */
  missing: boolean
  title: string
  emoji: string
  /** File name inside the app's image store. */
  image: string | null
  color: string
  tileSize: TileSize
  /** Where a looked-up image came from (title, creator, license, link). */
  imageCredit?: string
  /** Where a downloaded sound came from (title, maker, license, link). */
  soundCredit?: string
  /** Chosen by the automatic lookup (so a later lookup may replace it). */
  imageAuto?: boolean
  /** Left off the board (and the tablet). Its hotkey and MIDI pad still work; the file is untouched. */
  hidden?: boolean
  /** USB MIDI pad, key or button that fires this tile. */
  midi?: MidiBinding
  /** What the tile shows; absent uses Settings → Appearance. */
  display?: TileDisplay
  /** e.g. "KeyA", "Shift+Digit1", "F5". */
  hotkey: string | null
  actions: TileAction[]
  /** Measured loudness, valid while mtimeMs matches the file's. */
  loudness?: TileLoudness
}

export interface TileLoudness {
  /** Integrated loudness in LUFS; null for silence. */
  lufs: number | null
  /** Sample peak in dBFS; null for silence. */
  peakDb: number | null
  mtimeMs: number
  /** The trimmed part that was measured. */
  trim?: [number, number | null]
  /** Length of the whole file. */
  durationSec?: number
  /** Where the sound starts in the whole file, just before it gets audible: what Auto trim uses. 0 when it starts at once. */
  startSec?: number
  /** Waveform of the trimmed part, for tiles: loudest point per slice, one WAVE_CHARS character each (0-63). */
  wave?: string
  /** The same from older versions: 48 points, 0-100. Drawn until the sound is measured again. */
  peaks?: number[]
  /** Set when the file couldn't be measured (too large, can't decode). */
  error?: string
}

/** Seconds the tile plays (after trim), once the file has been measured. */
export function playLengthSec(tile: Tile): number | null {
  const audio = tile.actions.find((a): a is AudioAction => a.type === 'audio')
  const d = tile.loudness?.durationSec
  if (!audio || d === undefined || tile.loudness?.mtimeMs !== tile.mtimeMs) return null
  const [start, end] = trimOf(audio)
  return Math.max(0, Math.min(end ?? d, d) - start)
}

export function isLongSound(tile: Tile): boolean {
  const len = playLengthSec(tile)
  return len === null ? tile.size > LONG_FILE_BYTES : len >= LONG_SOUND_SEC
}

/** The second-click behaviour that applies to a tile, resolving "Default". */
export function effectiveSecondClick(tile: Tile, clicks: ClickSettings): SecondClick {
  const audio = tile.actions.find((a): a is AudioAction => a.type === 'audio')
  const own = audio?.secondClick ?? 'default'
  if (own !== 'default') return own
  return isLongSound(tile) ? clicks.longSecondClick : clicks.shortSecondClick
}

/** Most a quiet clip is boosted, so noise and hiss aren't pulled up too far. */
export const MAX_LEVEL_BOOST_DB = 12
/** Boosts stop where the loudest sample would reach this. */
export const PEAK_CEILING_DB = -1

/**
 * Gain in dB that brings a tile to the target loudness. Cuts are unlimited;
 * boosts are limited by the peak ceiling and MAX_LEVEL_BOOST_DB.
 * Returns null when auto-level doesn't apply.
 */
export function levelGainDb(tile: Tile, targetLufs: number): { db: number; limited: boolean } | null {
  const audio = tile.actions.find((a): a is AudioAction => a.type === 'audio')
  const l = tile.loudness
  if (!audio || audio.normalize === false || !l || l.mtimeMs !== tile.mtimeMs || l.lufs === null) return null
  const wanted = targetLufs - l.lufs
  if (wanted <= 0) return { db: wanted, limited: false }
  const headroom = l.peakDb === null ? MAX_LEVEL_BOOST_DB : Math.max(0, PEAK_CEILING_DB - l.peakDb)
  const db = Math.min(wanted, headroom, MAX_LEVEL_BOOST_DB)
  return { db, limited: db < wanted }
}

/**
 * A board is a folder in the library that holds sound files. Its id is the
 * folder path relative to the library ('' is the library root).
 */
export interface BoardSettings {
  name: string | null
  tags: string[]
  /** Tile ids in display order. Tiles not listed are appended by title. */
  order: string[]
  volume: number
  columns: number
  /** Place in the board list. Boards without one come after, by folder name. */
  rank?: number
  /** Made in the app, so it is shown even with no tiles. */
  created?: boolean
  /** Left out of the sidebar and the tablet's board list. Its tiles still answer hotkeys and MIDI. */
  hidden?: boolean
}

export interface Board extends BoardSettings {
  id: string
  /** Display name: settings name, else the folder's own name. */
  label: string
  /** Parent folder path, used to group boards in the sidebar. */
  group: string
  tileIds: string[]
}

export interface AppSettings {
  libraryPath: string | null
  /** '' means the system default output. */
  mainDeviceId: string
  cueDeviceId: string
  masterVolume: number
  cueVolume: number
  /** How long Fade All (and the ` key) takes. Stop All (Esc) cuts at once. */
  fadeAllMs: number
  /** Combine left and right into one channel, sent to both speakers. Files are untouched. */
  mono: { main: boolean; cue: boolean }
  /** Auto-level every sound to the same average loudness. */
  normalize: { enabled: boolean; targetLufs: number }
  /** Trim the silence before new sounds start, when they're first measured. */
  autoTrim: boolean
  clicks: ClickSettings
  theme: ThemeSettings
  tileDisplay: TileDisplay
  /** How tiles are drawn. Only the look changes; tile colors and pictures are kept either way. */
  tileStyle: TileStyle
  /** How strong the picture and the waveform are in the 'photo' style. */
  photoTile: PhotoTileSettings
  /** Space between tiles, as a share of tile width so it scales with zoom. */
  tileSpacing: TileSpacing
  playingHighlight: PlayingHighlight
  midi: MidiSettings
  remote: { enabled: boolean; port: number; password: string }
  integrations: IntegrationSettings
}

export interface AppState {
  settings: AppSettings
  boards: Board[]
  tiles: Record<string, Tile>
  /** Addresses a tablet on the same network can open. */
  remoteUrls: string[]
  spotify: { connected: boolean; user: string | null }
  scenes: Scene[]
  cueLists: CueList[]
  /** Lyrics for the LED wall. */
  songs: Song[]
  /** The list GO (Space, the tablet, Companion, MIDI) runs. */
  activeCueListId: string | null
  /** Which image search the app uses: Brave with a key, otherwise Wikimedia. */
  imageSearch: 'brave' | 'wikimedia'
  /** True when a Freesound API key is saved. */
  freesound: boolean
}

/** A search on Freesound.org. */
export interface FreesoundSearch {
  query: string
  /** cc0: no credit needed; credit: CC0 or CC BY; any: also non-commercial and older licenses. */
  license: 'cc0' | 'credit' | 'any'
  /** 0 for any length. */
  maxSec: number
  /** From 1. */
  page: number
}

export interface FreesoundResult {
  id: number
  name: string
  user: string
  license: string
  durationSec: number
  pageUrl: string
  previewUrl: string
  /** Freesound's picture of the whole sound's waveform. */
  waveformUrl?: string
}

/** One frame of audio analysis, in the units WLED's sound sync expects. */
export interface SoundFrame {
  /** 0..255 */
  sampleRaw: number
  /** 0..255, smoothed */
  sampleSmth: number
  /** A beat was detected since the last frame. */
  peak: boolean
  /** 16 frequency bands, 0..254 each. */
  fft: number[]
  magnitude: number
  /** Dominant frequency in Hz. */
  majorPeakHz: number
}

export interface TilePlayback {
  voices: number
  paused: boolean
  /** 0..1 through the (trimmed) part the tile plays. */
  progress: number
  /** Length of the part the tile plays. */
  durationSec: number
  /** Position in the file, seconds. */
  positionSec: number
}

export type PlaybackState = Record<string, TilePlayback>

/** Commands that can come from the tablet, Companion or another client. */
export type RemoteCommand =
  | { type: 'trigger'; tileId: string }
  | { type: 'stopAll'; hard?: boolean }
  /** Now-playing controls: jump to a point in the file, pause or resume, stop. */
  | { type: 'seek'; tileId: string; sec: number }
  | { type: 'pauseResume'; tileId: string }
  | { type: 'stopTile'; tileId: string }
  /** Cue list: fire the standby cue of the active list; move standby to a cue, or by a step. */
  | { type: 'go' }
  | { type: 'cueStandby'; index: number }
  | { type: 'cueStep'; delta: number }
  /** Lyrics on the pixel walls; main hands these to the desktop window's pixel engine. */
  | { type: 'lyrics'; cmd: LyricsCommand }
  /** Wall extras; main hands these to the desktop window's pixel engine. */
  | { type: 'wall'; cmd: WallCommand }
  /** Scoreboard: add delta to a team (0-based), or set its score; team null sets every team. */
  | { type: 'score'; team: number | null; delta?: number; set?: number }

/** WebSocket messages, server to client. */
export type ServerMessage =
  | { type: 'state'; state: AppState }
  | { type: 'playback'; playback: PlaybackState }
  /** What's on the lyric wall now (null: nothing). */
  | { type: 'lyrics'; live: LyricsLive | null }
  /** leftMs: a countdown's time left when this was sent, so tablets needn't share the desktop's clock. */
  | { type: 'wall'; live: WallShow | null; leftMs?: number }

/** WebSocket messages, client to server. */
export type ClientMessage =
  | RemoteCommand
  | { type: 'setMasterVolume'; volume: number }
  | { type: 'setBoardVolume'; boardId: string; volume: number }

export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus', '.webm']

/** A freely licensed image found online (Wikimedia Commons). */
export interface ImageResult {
  id: string
  title: string
  imageUrl: string
  /** Second place to download from if the original site refuses. */
  fallbackUrl?: string
  thumbUrl: string
  pageUrl: string
  license: string
  author: string
}

/** A MIDI control, learned by pressing it. */
export interface MidiBinding {
  kind: 'note' | 'cc'
  /** 0-15 (shown as 1-16). */
  channel: number
  /** Note number or controller number, 0-127. */
  number: number
  /** Input device name; null matches any device. */
  device: string | null
}

/**
 * A fader and/or button for one app's volume through FineTune (macOS per-app
 * volume, controlled with finetune:// URLs). Only on a Mac with FineTune.
 */
export interface AppVolumeControl {
  id: string
  /** macOS bundle ID, e.g. com.spotify.client */
  bundleId: string
  name: string
  /** CC fader for the volume. */
  volume: MidiBinding | null
  /** Pad or button that toggles mute. */
  mute: MidiBinding | null
  /** Fader top: 100 = normal, up to 400 with FineTune's boost. */
  maxPercent: number
}

export interface MidiSettings {
  enabled: boolean
  /** Light pads on the controller while their tile plays (note on/off back to it). */
  feedback: boolean
  stopAll: MidiBinding | null
  fadeAll: MidiBinding | null
  /** Cue list: fire the standby cue, and step standby back one. */
  go: MidiBinding | null
  cuePrevious: MidiBinding | null
  /** Lyrics on the wall: next line, previous line, blank (toggles). */
  lyricsNext?: MidiBinding | null
  lyricsPrevious?: MidiBinding | null
  lyricsBlank?: MidiBinding | null
  /** Faders or knobs (CC) for volumes. */
  masterVolume: MidiBinding | null
  cueVolume: MidiBinding | null
  /** Per-app volume faders and mute buttons through FineTune. */
  appControls: AppVolumeControl[]
}

export function sameMidiControl(a: MidiBinding, b: MidiBinding): boolean {
  return a.kind === b.kind && a.channel === b.channel && a.number === b.number && (a.device === null || b.device === null || a.device === b.device)
}

/** Which parts of a tile are visible. Any combination works. */
export type TileStyle = 'colorful' | 'minimal' | 'photo'

/** Opacity in percent. */
export interface PhotoTileSettings {
  image: number
  wave: number
}

export interface TileDisplay {
  image: boolean
  emoji: boolean
  /** The tile's name (editable; starts as the file name). */
  title: boolean
  /** The sound file's name. */
  fileName: boolean
}

export const DEFAULT_TILE_DISPLAY: TileDisplay = { image: true, emoji: true, title: true, fileName: false }

export type TileSpacing = 'compact' | 'normal' | 'roomy'

/** Gap between tiles as a fraction of tile width. Roomy matches the airy look of dedicated soundboard apps. */
export const TILE_GAP_RATIO: Record<TileSpacing, number> = { compact: 0.04, normal: 0.08, roomy: 0.13 }

/** How a tile looks while its sound plays. */
export interface PlayingHighlight {
  /** #rrggbb */
  color: string
  style: 'outline' | 'glow' | 'both'
}

export const HIGHLIGHT_PRESETS = ['#22c55e', '#ffffff', '#facc15', '#22d3ee', '#ef4444', '#d946ef']

/** CSS box-shadow for a playing tile. */
export function highlightShadow(h: PlayingHighlight): string {
  const outline = `0 0 0 4px ${h.color}`
  const glow = `0 0 22px 6px ${h.color}`
  return h.style === 'outline' ? outline : h.style === 'glow' ? glow : `${outline}, ${glow}`
}

export interface ThemeSettings {
  /** #rrggbb page background; panels and text are derived from it. */
  background: string
  /** #rrggbb accent for buttons, sliders and highlights. */
  accent: string
  /** Names, lengths and shortcuts on Minimal and Photo tiles use the accent color. Text over a picture stays white. */
  accentText: boolean
}

export const THEME_PRESETS: { name: string; theme: Pick<ThemeSettings, 'background' | 'accent'> }[] = [
  { name: 'Midnight', theme: { background: '#0b0f17', accent: '#38bdf8' } },
  { name: 'Charcoal', theme: { background: '#161616', accent: '#f59e0b' } },
  { name: 'Navy', theme: { background: '#0a1631', accent: '#60a5fa' } },
  { name: 'Forest', theme: { background: '#0c1a12', accent: '#34d399' } },
  { name: 'Grape', theme: { background: '#150d24', accent: '#c084fc' } },
  { name: 'Graphite', theme: { background: '#1c1c1c', accent: '#b070ff' } },
  { name: 'Light', theme: { background: '#f4f6fa', accent: '#2563eb' } }
]

export const DEFAULT_SETTINGS: AppSettings = {
  libraryPath: null,
  mainDeviceId: '',
  cueDeviceId: '',
  masterVolume: 1,
  cueVolume: 0.8,
  fadeAllMs: 2000,
  mono: { main: false, cue: false },
  normalize: { enabled: true, targetLufs: -16 },
  autoTrim: true,
  theme: { background: '#0b0f17', accent: '#38bdf8', accentText: false },
  tileDisplay: DEFAULT_TILE_DISPLAY,
  tileStyle: 'colorful',
  photoTile: { image: 75, wave: 50 },
  tileSpacing: 'normal',
  playingHighlight: { color: '#22c55e', style: 'both' },
  midi: { enabled: true, feedback: true, stopAll: null, fadeAll: null, go: null, cuePrevious: null, masterVolume: null, cueVolume: null, appControls: [] },
  clicks: {
    shortSecondClick: 'restart',
    longSecondClick: 'fadeOut',
    modifiers: { primary: 'stop', shift: 'fadeOut', alt: 'preview', right: 'preview', control: 'edit' }
  },
  remote: { enabled: true, port: 7420, password: '123' },
  integrations: {
    dmx: { enabled: false, protocol: 'artnet', host: '', universe: 0, fixtures: [] },
    wled: [],
    outlets: [],
    soundSync: { enabled: false, host: '', port: 11988, gain: 1 },
    music: {
      enabled: false,
      fixtureIds: [],
      style: 'pulse',
      drive: 'bass',
      floor: 15,
      sensitivity: 1,
      palette: DEFAULT_MUSIC_PALETTE,
      sounds: 'all'
    },
    flashSafe: { enabled: false, rampMs: 1000 },
    pixels: { simulate: false, palettes: DEFAULT_PIXEL_PALETTES },
    lyrics: DEFAULT_LYRICS,
    wall: DEFAULT_WALL,
    freeshow: DEFAULT_FREESHOW,
    spotify: { clientId: '', deviceId: '' }
  }
}

export const DEFAULT_BOARD: BoardSettings = {
  name: null,
  tags: [],
  order: [],
  volume: 1,
  columns: 6
}

export const TILE_COLORS = [
  '#334155', '#b91c1c', '#c2410c', '#a16207', '#4d7c0f',
  '#047857', '#0e7490', '#1d4ed8', '#6d28d9', '#a21caf', '#be185d'
]
