# CLAUDE.md

Control Center: a soundboard and show-control desktop app. It runs on a laptop beside the FreeShow laptop: FreeShow handles video and slides, Control Center handles sound effects, music and (later) lighting. `PROJECT_BRIEF.md` has the requirements and the decisions made so far.

## Commands

```bash
npm run dev        # electron-vite dev (hot reload)
npm run build      # typecheck, then build to out/
npm run typecheck
npm run dist:mac   # packaged app via electron-builder (dist:win for Windows)
```

No test runner or linter yet.

**If Electron starts as plain Node** ("Cannot read properties of undefined (reading 'setPath')"), the shell has `ELECTRON_RUN_AS_NODE=1` set (VS Code's terminal sets it). Run `env -u ELECTRON_RUN_AS_NODE npm run dev`.

Set `CC_USER_DATA=/some/dir` to use a separate settings folder, so you can test without touching the real one.

## Architecture

Electron + TypeScript + React 19 + Tailwind 4, built with electron-vite.

- `src/shared/types.ts`: the data model shared by every part of the app. Read it first.
- `src/main/`: the main process.
  - `store.ts` persists settings, tiles and boards to `userData/control-center.json`. It matches files to tile settings by path, then by content fingerprint, so a renamed or moved file keeps its settings.
  - `library.ts` watches the library folder with chokidar. **Boards are folders**: each folder that holds audio becomes a board, and files dropped in show up automatically.
  - `remote.ts` is the HTTP + WebSocket server for the tablet remote (`/`, `/ws`) and Companion (`/api/trigger/:id`, `/api/fade-all`, `/api/stop-all`, `/api/go`, `/api/cue/next|previous`, `/api/lyrics/next|previous|blank|stop`, `/api/lyrics/song/:id?line=n`, `/api/state`).
  - `integrations/` runs the non-audio tile actions: `dmx.ts` (Art-Net and sACN packets built by hand, 40 fps fades, 1 s keepalive), `wled.ts` (JSON API), `outlets.ts` (Shelly Gen1/Gen2, Tasmota, Kasa legacy TCP protocol, Sonoff DIY mode), `soundsync.ts` (WLED UDP Sound Sync V2: a 44-byte little-endian packet whose layout is copied from WLED's `usermods/audioreactive_v1/audio_reactive.cpp`), `music.ts` (DMX music mode), and `spotify.ts` (Web API with PKCE; the callback is a temporary server on 127.0.0.1:8974; tokens live in `secrets` in the store and never reach the renderer or the remote).
  - `index.ts` wires the window and IPC, and serves the `cc-media://library/…` and `cc-media://images/…` protocol, with Range support and CORS (CORS is required, or Web Audio outputs silence).
- `src/preload/`: the `window.cc` bridge. `api.ts` holds its types.
- `src/renderer/`: two pages from one codebase.
  - `index.html` → `DesktopApp`. The audio engine lives here.
  - `remote.html` → `RemoteApp`, the tablet page. It plays no audio and sends commands over WebSocket.
  - Remote commands go WebSocket → main → IPC → desktop renderer → engine. Playback state flows back the same way.
  - On a click, the renderer plays the audio, then calls `runActions`, so main runs the device actions. Cue previews (alt-click) play audio only.
- `src/renderer/src/audio/engine.ts`: Web Audio.
  - There are two AudioContexts. The main one (room) sends voice → tile gain → board gain → master → device. The cue one (headphones, alt-click) sends voice → cue master → device. Each picks its device with `setSinkId`.
  - Files up to 12 MB are decoded into memory for instant starts. Larger files stream through a media element.
  - Second-click behaviours are implemented in `trigger()`.
  - A 20 ms clock (`tick()`) fires **timed cues** (`AudioAction.cues`) as a voice's position passes them, and builds **sound frames** from an AnalyserNode on the `lightsBus` using WLED's 16 band edges. Only voices that drive the lights (`drivesLights()`: `AudioAction.lights`, else `music.sounds`) are tapped into that bus, after their own fades and volume but before board and master volume. Frames go to main over IPC (`soundsync:frame`) whenever WLED Sound Sync or DMX music mode is on; sensitivity is applied in main, separately for each.

## Conventions

- A tile has `actions: TileAction[]`, and `audio` is just one action type. Add lighting, WLED, outlets, Spotify and FreeShow as new action types; don't build them as special cases.
- Tile hotkeys use `KeyboardEvent.code` (layout-independent) and work on every board. `Escape` is Stop All (instant cut) and `` ` `` (Backquote) is Fade All; both are reserved. Space is GO while the cue list panel is open, and a tile hotkey otherwise.
- **Scenes** (`AppState.scenes`) are named lists of device actions. They are recalled with a `scene` action, which can appear on a tile, in a timed cue, or from the Scenes window. Scenes can't contain scenes. Capture snapshots DMX channels 1..highest-ever-set (zeros included) and each WLED's state (`mode: 'state'`).
- **Cue lists** (`AppState.cueLists`, `activeCueListId`; part of the layout, so profiles carry them):
  - A `Cue` plays a tile (`tileId`, always from the top, with the tile's own device actions) and/or runs `actions`, after an optional Fade All or Stop All (`stopOthers`). `continue` is 'manual', 'afterStart' or 'afterEnd', plus `waitSec`.
  - `standby` is saved in the list (0..cues.length; length means done). `Store.updateCueList` clamps it.
  - Adding cues: the dropdown, or drag mode (✋ Drag cues, in the panel's Edit mode). In drag mode tiles don't play; they drag as `CUE_TILE_MIME` (`BoardGrid`) into the list, and rows drag as `CUE_ROW_MIME` to reorder. Standby stays on the same cue, or at the top while it's 0.
  - GO runs in the desktop renderer (`lib/useCues.ts`), because the engine lives there. Remote commands `go`, `cueStandby` and `cueStep`, `/api/go`, `/api/cue/next|previous`, MIDI `go`/`cuePrevious`, and Space (only while the panel is open) all end up there. Auto-GO chains by index rather than reading standby back, because a state broadcast can lag a GO.
- **DMX music mode** (`settings.integrations.music`, 💡 Lights → 🎵 Music):
  - `main/integrations/music.ts` turns each sound frame into an **overlay** on `DmxOutput` (`setOverlay`/`clearOverlay`). The base values underneath are untouched, so faders, scenes and `current()` keep working on them, and turning music off returns the lights to them. `output()` is what goes on the wire; the dock's color dots show it.
  - Styles: follow (brightness follows bass or volume, colors as set), pulse (flash on each beat), step (palette color per beat, offset per light like a chase), spectrum (bass/mid/high → R/G/B). Dimmer-only lights only get brightness. Lights with a dimmer get dimmer = brightness and full color; lights without one get color × brightness. `floor` keeps them from going dark. Amber, UV, strobe and 'other' channels are left alone.
  - Beats come from its own adaptive detector (bass above mean + std of the last ~second), because the frame's `peak` (shared with WLED) misses steady grooves.
  - The `music` device action (on/off/toggle, optional style) works on tiles, cues and scenes. Blackout in the dock also turns music mode off.
- **Flash-safe mode** (`settings.integrations.flashSafe`, Settings → Lighting, 🛡 in the Lights dock), for light-sensitive people:
  - `DmxOutput.advance()` limits every channel on the wire to a full swing per `rampMs` (default 1 s), whatever asked for the change, and holds patched `strobe` channels at 0. `output()` returns these limited values.
  - Music mode steps colors at most every 2 s. WLED actions fade over at least `rampMs`, and color-mode effects whose names match `FLASHING_EFFECT` (strobe, blink, lightning…) become solid. WLED Sound Sync sends smoothed levels with no peaks. WLED presets, captured states and the strip's own running effect aren't checked.
- **Pixels** (🟪 Pixels in the 💡 Lights dock; `WledDevice.pixels` is the layout: a strip or a matrix):
  - Frames are drawn in the desktop renderer by `lib/pixels/engine.ts` (`PixelEngine`; for now the only layer is a test pattern from `lib/pixels/patterns.ts`), in logical order: strips from the first LED, matrices row by row from the top left. WLED's own 2D setup handles the wiring, as long as its "Respect LED Maps" is on.
  - The engine sends a frame only when it changes, or once a second while still (WLED's realtime timeout is ~2.5 s), and sends nothing when idle. It applies each device's `maxBrightness`, and in flash-safe mode limits every channel to a full swing per `rampMs` and fades to dark before handing back.
  - `main/integrations/pixels.ts` (`PixelOutput`) sends DDP over UDP (header copied from WLED's `e131.cpp` / `ESPAsyncE131.h`: 10 bytes, RGB type 0x0B, at most 1440 data bytes per packet, push flag on the last), hands devices back with `{"live": false}`, and polls `/json/info` every 4 s for status. `settings.integrations.pixels.simulate` draws without sending.
  - The popout (`pixels.html` → `PixelsWindow`) gets every sent frame from main over `pixels:frames`. `PixelPreview` draws both.
  - The whole Lights panel can pop out too (⧉ Pop out → `lights.html` → `LightsWindow`, the same `LightsDock` with `windowed`). Its Pixels view drives the desktop window's engine through a relay (`PixelControl`; `pixels:control` / `pixels:test` via main) and draws the sent frames. Esc and ` in that window still run Stop All and Fade All (`command:send`).
  - `main/windowPlaces.ts` remembers where the Lights and preview windows were and whether they were open (`userData/window-places.json`, not in profiles), and reopens them at launch. A saved place that's no longer on any screen is ignored.
- **Pixel effects** (✨ Effects in the Lights dock, `components/EffectsPanel.tsx`; controls shared with the action editor in `EffectControls.tsx`):
  - `lib/pixels/effects.ts` draws a `PixelEffect` (solid, fade, chase, rainbow, sparkle, vu) across its devices. `deviceIds` is the path order (empty = every pixel device), `reversed` runs a device backwards, and `span` makes one run through them all (a chase goes up stick A, across the wall's columns, down stick B); otherwise each device runs it on its own. Walls get one color per column, except sparkle (per pixel) and vu (a 16-band spectrum on walls, a loudness meter with a falling peak on strips).
  - `react` 'level' or 'beat' (and vu always) makes the engine take sound frames straight from the audio engine (`AudioEngine.onSoundFrame`, only while needed). `SoundFollower` has its own level, loudness, bands and beat detector (the same as DMX music mode's); flash-safe steps colors at most every 2 s.
  - Layers: a test pattern replaces everything on its devices; lyrics go over the effect, which dims to `LyricsSettings.backdrop` % on the walls; `LyricsSettings.colorFrom: 'effect'` takes the words' color from the effect's first color.
  - `settings.integrations.pixels.palettes` are the one-tap looks (teams, age groups): a swatch sends `effectColors`, which recolors what's running, or starts a solid in that color. The panel's last effect is kept in localStorage (`cc-pixel-effect`).
  - The `pixels` device action (`pixelsCommand()`: effect, colors only, stop, hand back) works on tiles, cues, timed cues and scenes; main hands it to the desktop window like lyrics. Scene capture adds the running effect and skips WLED devices that are streaming.
  - `PixelOutput` applies gamma 2.2 (`GAMMA`) to everything it sends, since WLED doesn't by default; the preview shows uncorrected colors. When a device starts streaming it saves WLED's `bri` and sets it to 255 (again after a dropout), and gives it back with `{"live": false, bri}`.
- **Lyrics** (🎤 Lyrics in the Lights dock, `components/LyricsPanel.tsx`): songs (`AppState.songs`, part of the layout, so profiles carry them) put on the pixel walls one line at a time.
  - A `Song` is a title, `lines` (each line a step; an empty line is a dark step) and a `direction`. Look settings are `settings.integrations.lyrics` (`LyricsSettings`); `deviceIds` empty means every matrix.
  - Everything goes through `PixelCommand`s (`lyricsLoad`, `lyricsStep`, `lyricsBlank`, `lyricsStop`, plus `test` and `handBack`) to `PixelEngine.command`, and the engine reports `PixelLive`. The popout sends the same commands through the relay. The index runs from -1 (dark before the first line) to `lines.length` (dark after the last). Loading a song stops a test pattern.
  - While the Lyrics view is showing, ←/→ step and B blanks (captured before the app's hotkeys, not while typing). Next with nothing up starts the selected song.
  - From outside the desktop window, everything is a `LyricsCommand` (the lyrics part of `PixelCommand`) that main hands to the desktop window as `pixels:control`: the remote command `{ type: 'lyrics', cmd }` (the tablet's 🎤 Lyrics bar; main checks each field, so tablets can't send test patterns or hand back), the Companion endpoints, MIDI `lyricsNext`/`lyricsPrevious`/`lyricsBlank` (through `sendCommand`), and the `lyrics` device action (tiles, cues, timed cues, scenes; `lyricsCommand()` maps it; its `line` is 1-based, null = dark before the first line, and its `blank` always blanks). Main keeps the last `PixelLive` and broadcasts `{ type: 'lyrics', live }` to tablets when it changes.
  - `ActionEditor` gets the songs from `SongsContext`, provided by `DesktopApp`.
  - `lib/pixels/text.ts`: strips Hebrew vowel marks unless `keepMarks`, orders mixed Hebrew/English with a simplified bidi pass (mirrors brackets), and lays a line out as one big line if it fits, else two balanced small lines, else a big line that scrolls (holding at each end; RTL starts from the right).
  - Fonts are bitmaps in `lib/pixels/fonts.generated.ts`, made by `scripts/build-pixel-fonts.py` from X11 misc-fixed (public domain: 5x8, 6x13, 7x14B) and GNU Unifont (OFL) 8x16, Latin and Hebrew only. Glyphs are stored as their inked columns and drawn with 1 px spacing. Rerun the script to add characters.
- **Custom tiles** (`tile.boardId` set) have no sound file and exist for device actions. Boards made in the app have `created: true` and also create a folder in the library.
- **Copying a tile to another board** (Edit mode: drag it onto a board in the sidebar, or Copy to board… in the editor; `tile:copy`): `Library.copyTo` copies the sound into that board's folder (hidden temp name, then a rename; never overwrites), then `Store.addTileCopy` adds the tile by its new path before the watcher reports the file. Settings are copied except the hotkey and MIDI pad.
- The remote server and Companion API need `settings.remote.password` (default `123`), sent as `?key=` or the `X-Control-Key` header. WebSocket clients with a wrong key are closed with code 4001. `remoteState()` in main blanks the password before state goes to the remote.
- Values a user types go through `TextInput`/`NumberInput` (`components/Field.tsx`). A plain controlled input drops keystrokes during the IPC round trip.
- **Trim** is non-destructive: `AudioAction.trimStartSec` / `trimEndSec` / `endFadeMs`. Positions and cue times are in file seconds; `TilePlayback.progress` and `durationSec` are relative to the trimmed part. A voice is source → `env` (fades, scheduled end fade) → `gain` (tile volume × auto-level), so a volume change never cancels a fade. Auditions (`previewFrom`, from the trim editor) play the whole file on the cue output.
- **Tile editor** (`TileEditor`) is a fixed-height dock along the bottom, with the Edit bar (`BoardSettingsBar`) under it, so the board keeps its width and tiles don't move. The Lights dock is hidden while it's open, and the board scrolls the selected tile into view.
- **Trim timeline** (`components/TrimDock.tsx`, Edit → ✂ Trim sounds): a zoomable waveform dock for trimming many tiles.
  - While it's open (`trimming` in `DesktopApp`), clicking a tile loads it in the dock, the tile editor, Edit bar and Lights dock are hidden, and tiles don't reorder.
  - `AudioEngine.waveView()` gives min/max samples for any time range. It holds the decoded audio, so only the open `Timeline` keeps one.
  - Its keys are captured before the app's hotkeys (Space plays and pauses in place rather than GO, and a click on the waveform only moves the playhead, stopping any audition; Enter plays from the start; I/O, arrows, +/−/0, ⌘Z). Esc and ` still stop and fade.
  - Auditions pass `until` to `previewFrom`, so they stop at the trimmed end with the end fade.
- **Auto-level** measures EBU R128 integrated loudness (`audio/loudness.ts`, run in a worker) of the trimmed part, stored in `tile.loudness`. `levelGainDb()` in shared/types applies it: cuts are unlimited, and boosts are capped by the -1 dBFS peak ceiling and +12 dB. Test the measurement with `node` against reference sines; it runs as plain TS.
- **Clicks:** `ClickMode` ('default', restart, stop, …, preview, edit, none). `lib/clicks.ts` maps the mouse button and modifiers to a mode from `settings.clicks.modifiers`; right-click and Mac Control-click count as 'right'. A tile's `secondClick: 'default'` resolves through `effectiveSecondClick()` to the short or long default (`LONG_SOUND_SEC`, measured length after trim, file size as a fallback before measuring). Data v2 migrated v1's automatic size-based values to 'default'.
- **Now playing** (`components/NowPlaying.tsx`, desktop and remote) shows sounds of 5 s or more, with seek, pause and stop; the bar is always there at a fixed height and several sounds share its row, so the board never shifts when one starts (phones show it only while playing); remote commands `seek`, `pauseResume` and `stopTile`. `Voice.seek()` keeps inside the trim, and cues that are jumped over don't fire.
- **Header** is one row that never wraps. `lib/useHeaderFit.ts` measures it and adds step names to `data-fit` in order (cue, title, size, labels, short, board, compact) until everything fits; elements react with `group-data-[fit~=name]/bar:` classes, and what's hidden shows in the ⋯ menu (`MoreMenu`). Master volume, Fade All and Stop All must stay visible down to the 800 px minimum width.
- **Theme:** `index.css` remaps Tailwind's slate (grays) and sky (accent) palettes onto `--bg`, `--fg` and `--accent` with `color-mix`. `lib/theme.ts` sets them from `settings.theme` in both the desktop and remote pages. Use slate and sky classes for themable colors.
- **Tile display:** `settings.tileDisplay` holds the defaults; `tile.display` overrides them per tile. `BoardGrid` measures its width (ResizeObserver) so rows stay in proportion at any zoom. Desktop zoom is the board's `columns`; tablet zoom is a per-device minimum tile width in localStorage.
- **Tile images** (`main/images.ts`):
  - Search uses Brave image search ("meme + name", SafeSearch strict) when a key is saved in `secrets.braveKey`, else Wikimedia Commons. GIFs are always excluded from search. (Openverse blocks apps behind Cloudflare; Google's and Bing's image APIs are closed.)
  - Drops, pastes and links go through `net.fetch` (Chromium's network stack) and are scaled to 800 px. `lib/imageDrop.ts` prefers the dragged `<img src>` over the link around it.
  - `tile.imageAuto` marks automatic picks, so "redo earlier picks" never replaces images the user added.
  - Electron 45's `clipboard` is the async, web-style API (`read()`, `readText()`).
- **MIDI:** `lib/useMidi.ts` uses Web MIDI in the desktop renderer, with no native module. It handles learn, note and CC triggers (a CC acting as a button fires when it rises past 64), CC volumes, and note/CC feedback to outputs with the same name.
- **Board order:** `BoardSettings.rank`, set by dragging boards in the sidebar in Edit mode (`board:reorder`), within one parent folder. Unranked boards follow by folder name. The tablet uses the same order.
- **Boards** can be `hidden`: they're left out of the sidebar and the remote, but their tiles still answer hotkeys and MIDI.
- **Packaging:** electron-builder config is in `package.json`, and the icon is `build/icon.svg` → `build/icon.png`. macOS builds are ad-hoc signed (`identity: "-"`, hardened runtime off, no notarization yet); Windows is NSIS x64. `.github/workflows/release.yml` builds both on every push to `main` that touches more than `.md` files, and publishes a GitHub Release. It uses the version in `package.json` if that's newer than the last `v*` tag, otherwise the last tag's patch number + 1.
- **Update notice** (`main/updates.ts`, Settings → Updates, ⬆ Update in the header):
  - Reads the latest GitHub Release of `abesc/control-center` 5 s after launch and every 6 h (packaged app only), without a login, so it only works while the repo is public.
  - Downloading and "Quit and install" are separate clicks. The installer goes to Downloads and must match the release's SHA-256. It isn't full auto-update because macOS needs a Developer ID signature for that.
  - `CC_UPDATE_FEED=<url>` points it at a stand-in feed for testing.
- **Starter sounds** (`starter/`): 36 sounds that are free to share. `starter.json` lists the boards, tiles and sample cue list; `generate.py` makes the synthesized ones; `CREDITS.md` records where the recordings came from. `npm run starter` (part of `build` and `dev`) packs them into `out/starter.ccprofile`, which ships inside the app and is attached to each release. `starter:install` unpacks it to `Music/Control Center Sounds` on first launch only (in `CC_USER_DATA` when that's set). The repo is public: only add sounds whose license allows sharing.
- **Walkthrough** (`lib/tour.ts` holds the steps, `components/Tour.tsx` draws them): starts by itself when a library is first chosen in a session that began without one, and from the ? button. Each step names a CSS selector to light up and what to open (`show`); `DesktopApp` arranges the app and restores it at the end. When UI it points at moves or is renamed, update the step (`data-tour`, `data-tile-id` and aria-labels are the anchors).
- **Freesound** (`main/freesound.ts`, Edit → 🔎 Find sounds): searches with the user's own API key (`secrets.freesoundKey`), previews on the cue output (the waveforms are Freesound's own pictures, allowed in the page's CSP), and saves the site's HQ MP3 preview into the board's folder (originals need OAuth). `tile.soundCredit` keeps the credit. The API is for non-commercial use. `CC_FREESOUND_API=<url>` points it at a stand-in server for testing.
- **Profiles** (`main/profile.ts`, Settings → Profile):
  - A `.ccprofile` is a plain zip written and read in a streaming way with fflate: `manifest.json` (always first, so `readManifest` stops early), then `settings.json`, `layout.json` (tiles, boards, scenes), `images/` and `sounds/`. fflate has no ZIP64, so exports over ~3.9 GB are refused.
  - `Store.exportSettings()` leaves out secrets, the library path and audio devices.
  - Import backs up the full current data to `userData/backups/` first, keeps this computer's library and devices unless sounds were imported, drops picture references whose files weren't imported, and rescans the library so tiles reattach by path or fingerprint.
  - Archive entries pass through `safeJoin`, so they can't write outside their folders.
- **Tile style:** `settings.tileStyle` is `'photo'` (the minimal layout with the tile's picture filling it behind the waveform; `settings.photoTile` holds both opacities, and tiles without a picture look minimal), `'colorful'` (per-tile colors, pictures full size) or `'minimal'` (one surface, the accent color, a waveform background, the title top-left and the length bottom-right). It only changes rendering (`TileButton` → `ColorfulTile` / `MinimalTile`). `theme.accentText` colors the text on Minimal tiles (and Photo tiles without a picture) through `--tile-text`. Waveforms come from `tile.loudness.wave` (240 points of the trimmed part, one `WAVE_CHARS` character each; `peaks` is the older 48-point form, drawn until the sound is re-measured), computed in the loudness worker, so the remote can draw them too.
- **Fade All / Stop All:** both use the `stopAll` command with a `hard` flag. Fade All (`hard: false`, the ` key, `/api/fade-all`, MIDI `fadeAll`) fades over `settings.fadeAllMs` (default 2000). Stop All (`hard: true`, Esc, `/api/stop-all`, MIDI `stopAll`) cuts with only a declick. `mergeSettings` carries over a customized legacy `stopAllFadeMs`.
- **App volume through FineTune** (macOS):
  - `main/finetune.ts` sends `finetune://set-volumes` and `finetune://toggle-mute` with `shell.openExternal(url, { activate: false })`, so FineTune stays in the background. Running apps are listed with `/usr/bin/lsappinfo list`, which needs no permission prompt.
  - Rows live in `settings.midi.appControls` (app ID, fader CC, mute pad, top %). `lib/appVolume.ts` throttles each app to one URL per 80 ms and always sends the last position.
  - FineTune can't be read back. Its own record is `~/Library/Application Support/FineTune/settings.json` (`appVolumes`, `appMutes`), which is handy for checking in tests.
