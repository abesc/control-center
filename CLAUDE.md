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
  - `remote.ts` is the HTTP + WebSocket server for the tablet remote (`/`, `/ws`) and Companion (`/api/trigger/:id`, `/api/stop-all`, `/api/state`).
  - `integrations/` runs the non-audio tile actions: `dmx.ts` (Art-Net and sACN packets built by hand, 40 fps fades, 1 s keepalive), `wled.ts` (JSON API), `outlets.ts` (Shelly Gen1/Gen2, Tasmota, Kasa legacy TCP protocol, Sonoff DIY mode), `soundsync.ts` (WLED UDP Sound Sync V2: a 44-byte little-endian packet whose layout is copied from WLED's `usermods/audioreactive_v1/audio_reactive.cpp`), and `spotify.ts` (Web API with PKCE; the callback is a temporary server on 127.0.0.1:8974; tokens live in `secrets` in the store and never reach the renderer or the remote).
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
  - A 20 ms clock (`tick()`) fires **timed cues** (`AudioAction.cues`) as a voice's position passes them, and builds **sound frames** from an AnalyserNode on the `mix` bus (before master volume) using WLED's 16 band edges. Frames go to main over IPC (`soundsync:frame`) and are sent as UDP.

## Conventions

- A tile has `actions: TileAction[]`, and `audio` is just one action type. Add lighting, WLED, outlets, Spotify and FreeShow as new action types; don't build them as special cases.
- Tile hotkeys use `KeyboardEvent.code` (layout-independent) and work on every board. `Escape` is Stop All (instant cut) and `` ` `` (Backquote) is Fade All; both are reserved.
- **Scenes** (`AppState.scenes`) are named lists of device actions. They are recalled with a `scene` action, which can appear on a tile, in a timed cue, or from the Scenes window. Scenes can't contain scenes. Capture snapshots DMX channels 1..highest-ever-set (zeros included) and each WLED's state (`mode: 'state'`).
- **Custom tiles** (`tile.boardId` set) have no sound file and exist for device actions. Boards made in the app have `created: true` and also create a folder in the library.
- The remote server and Companion API need `settings.remote.password` (default `123`), sent as `?key=` or the `X-Control-Key` header. WebSocket clients with a wrong key are closed with code 4001. `remoteState()` in main blanks the password before state goes to the remote.
- Values a user types go through `TextInput`/`NumberInput` (`components/Field.tsx`). A plain controlled input drops keystrokes during the IPC round trip.
- **Trim** is non-destructive: `AudioAction.trimStartSec` / `trimEndSec` / `endFadeMs`. Positions and cue times are in file seconds; `TilePlayback.progress` and `durationSec` are relative to the trimmed part. A voice is source → `env` (fades, scheduled end fade) → `gain` (tile volume × auto-level), so a volume change never cancels a fade. Auditions (`previewFrom`, from the trim editor) play the whole file on the cue output.
- **Auto-level** measures EBU R128 integrated loudness (`audio/loudness.ts`, run in a worker) of the trimmed part, stored in `tile.loudness`. `levelGainDb()` in shared/types applies it: cuts are unlimited, and boosts are capped by the -1 dBFS peak ceiling and +12 dB. Test the measurement with `node` against reference sines; it runs as plain TS.
- **Clicks:** `ClickMode` ('default', restart, stop, …, preview, edit, none). `lib/clicks.ts` maps the mouse button and modifiers to a mode from `settings.clicks.modifiers`; right-click and Mac Control-click count as 'right'. A tile's `secondClick: 'default'` resolves through `effectiveSecondClick()` to the short or long default (`LONG_SOUND_SEC`, measured length after trim, file size as a fallback before measuring). Data v2 migrated v1's automatic size-based values to 'default'.
- **Now playing** (`components/NowPlaying.tsx`, desktop and remote) shows sounds of 5 s or more, with seek, pause and stop; remote commands `seek`, `pauseResume` and `stopTile`. `Voice.seek()` keeps inside the trim, and cues that are jumped over don't fire.
- **Theme:** `index.css` remaps Tailwind's slate (grays) and sky (accent) palettes onto `--bg`, `--fg` and `--accent` with `color-mix`. `lib/theme.ts` sets them from `settings.theme` in both the desktop and remote pages. Use slate and sky classes for themable colors.
- **Tile display:** `settings.tileDisplay` holds the defaults; `tile.display` overrides them per tile. `BoardGrid` measures its width (ResizeObserver) so rows stay in proportion at any zoom. Desktop zoom is the board's `columns`; tablet zoom is a per-device minimum tile width in localStorage.
- **Tile images** (`main/images.ts`):
  - Search uses Brave image search ("meme + name", SafeSearch strict) when a key is saved in `secrets.braveKey`, else Wikimedia Commons. GIFs are always excluded from search. (Openverse blocks apps behind Cloudflare; Google's and Bing's image APIs are closed.)
  - Drops, pastes and links go through `net.fetch` (Chromium's network stack) and are scaled to 800 px. `lib/imageDrop.ts` prefers the dragged `<img src>` over the link around it.
  - `tile.imageAuto` marks automatic picks, so "redo earlier picks" never replaces images the user added.
  - Electron 45's `clipboard` is the async, web-style API (`read()`, `readText()`).
- **MIDI:** `lib/useMidi.ts` uses Web MIDI in the desktop renderer, with no native module. It handles learn, note and CC triggers (a CC acting as a button fires when it rises past 64), CC volumes, and note/CC feedback to outputs with the same name.
- **Boards** can be `hidden`: they're left out of the sidebar and the remote, but their tiles still answer hotkeys and MIDI.
- **Packaging:** electron-builder config is in `package.json`, and the icon is `build/icon.svg` → `build/icon.png`. macOS builds are ad-hoc signed (`identity: "-"`, hardened runtime off, no notarization yet); Windows is NSIS x64. `.github/workflows/release.yml` builds both when a `v*` tag is pushed and publishes a GitHub Release.
- **Profiles** (`main/profile.ts`, Settings → Profile):
  - A `.ccprofile` is a plain zip written and read in a streaming way with fflate: `manifest.json` (always first, so `readManifest` stops early), then `settings.json`, `layout.json` (tiles, boards, scenes), `images/` and `sounds/`. fflate has no ZIP64, so exports over ~3.9 GB are refused.
  - `Store.exportSettings()` leaves out secrets, the library path and audio devices.
  - Import backs up the full current data to `userData/backups/` first, keeps this computer's library and devices unless sounds were imported, drops picture references whose files weren't imported, and rescans the library so tiles reattach by path or fingerprint.
  - Archive entries pass through `safeJoin`, so they can't write outside their folders.
- **Tile style:** `settings.tileStyle` is `'colorful'` (per-tile colors, pictures full size) or `'minimal'` (one surface, the accent color, a waveform background, the title top-left and the length bottom-right). It only changes rendering (`TileButton` → `ColorfulTile` / `MinimalTile`). Waveforms come from `tile.loudness.peaks` (48 points, 0–100, of the trimmed part), computed in the loudness worker, so the remote can draw them too.
- **Fade All / Stop All:** both use the `stopAll` command with a `hard` flag. Fade All (`hard: false`, the ` key, `/api/fade-all`, MIDI `fadeAll`) fades over `settings.fadeAllMs` (default 2000). Stop All (`hard: true`, Esc, `/api/stop-all`, MIDI `stopAll`) cuts with only a declick. `mergeSettings` carries over a customized legacy `stopAllFadeMs`.
- **App volume through FineTune** (macOS):
  - `main/finetune.ts` sends `finetune://set-volumes` and `finetune://toggle-mute` with `shell.openExternal(url, { activate: false })`, so FineTune stays in the background. Running apps are listed with `/usr/bin/lsappinfo list`, which needs no permission prompt.
  - Rows live in `settings.midi.appControls` (app ID, fader CC, mute pad, top %). `lib/appVolume.ts` throttles each app to one URL per 80 ms and always sends the last position.
  - FineTune can't be read back. Its own record is `~/Library/Application Support/FineTune/settings.json` (`appVolumes`, `appMutes`), which is handy for checking in tests.
