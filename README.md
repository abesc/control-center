# Control Center

A soundboard and show-control app for camp events. It runs on a laptop beside the one running FreeShow: FreeShow handles video and slides, and Control Center handles sound effects, music, lights and outlets.

## Download

Get the latest installer from **[Releases](../../releases/latest)**:

- **Mac (Apple Silicon):** `Control-Center-…-mac-arm64.dmg`
- **Mac (Intel):** `Control-Center-…-mac-x64.dmg`
- **Windows 10/11:** `Control-Center-…-win-x64.exe`

The builds aren't code-signed yet, so the first launch needs one extra click:

- **Mac:** try to open the app, then go to System Settings → Privacy & Security and click **Open Anyway** (on macOS 14 or earlier, right-click the app and choose **Open**). If macOS says the app is damaged, run `xattr -dr com.apple.quarantine "/Applications/Control Center.app"` once.
- **Windows:** SmartScreen shows "Windows protected your PC": click **More info**, then **Run anyway**. When the firewall asks, allow **private networks** so tablets can connect.

When a new version is out, an **Update** button appears at the top of the app. Nothing downloads or installs until you click, and your settings stay as they are.

## What it does

- **Boards are folders.** Choose a sound folder in Settings. Every subfolder becomes a board, and new files show up automatically. Your audio files are never modified.
- **Ready to try:** start with 36 free sounds or your own folder, and a short tour shows you around. The ? button repeats it.
- **Find sounds:** search Freesound.org from Edit mode, listen in your headphones, and add a sound to a board. It needs your own free Freesound API key, for non-commercial use.
- **Tiles:** a picture (from a file or a free-licensed image found online), an emoji, a name and the file name, each turned on or off. Colors and sizes can be set per tile, and tiles can be dragged into any order. Zoom with − / +, ⌘+ / ⌘−, or a trackpad pinch.
- **Playback:** decide what clicking a playing sound does (restart, pause, stop, fade, play another copy), per tile or as a default for short and long sounds. Modifier clicks can be set too; the defaults are ⌘-click to stop and right-click to preview in headphones.
- **Copy to another board:** in Edit mode, drag a tile onto a board in the sidebar, or use Copy to board… in the tile editor. The sound file is copied into that board's folder too.
- **Trim:** drag handles on a waveform to cut a sound shorter, with an optional fade at the end.
- **Auto-level:** every sound is played at the same average loudness (EBU R128).
- **Now playing:** a timeline for each long sound that's playing, so you can jump ahead, pause or stop.
- **Two outputs:** the room (main) and headphones (cue) for previewing.
- **Fade All and Stop All:** Fade All (or the ` key) fades every sound out over a time you set; Stop All (or Esc) cuts at once.
- **Cue list:** line up sounds and lighting changes in running order, then press GO (or Space while the list is open). Cues can fade or cut what's playing, and can GO the next cue on their own, after a wait or when their sound ends. GO also works from the tablet, a MIDI pad, or Companion (`/api/go`, `/api/cue/next`, `/api/cue/previous`).
- **Tablet remote and Bitfocus Companion:** open the address shown in Settings → Remote on any device on the same network. The password defaults to `123`.
- **Trim timeline:** Edit → ✂ Trim sounds opens a wide, zoomable waveform. Click tiles one after another to trim them to the millisecond; the files aren't changed.
- **USB MIDI:** "learn" a pad for any tile. Map stop-all and volume faders, and pads can light up while their sound plays.
- **Lights and more:**
  - DMX (Art-Net or sACN)
  - WLED, including music sync through WLED's audio-reactive effects
  - DMX music mode: chosen lights follow the music (follow, pulse, color step or spectrum), with no microphone
  - Flash-safe mode for light-sensitive people: no flashing, strobes or sudden changes
  - Shelly, Tasmota, Kasa and Sonoff outlets
  - Spotify
  - Scenes that save and recall a lighting setup
  - Timed cues that fire at points in a track
- **Themes:** background and accent colors in Settings → Appearance.

## Development

```bash
npm install
npm run dev        # run with hot reload
npm run build      # typecheck and build to out/
npm run dist:mac   # .dmg files in dist/
npm run dist:win   # Windows installer in dist/ (best built on Windows or in CI)
```

If Electron starts as plain Node, your terminal has `ELECTRON_RUN_AS_NODE=1` set (VS Code does this). Run `env -u ELECTRON_RUN_AS_NODE npm run dev` instead.

`CLAUDE.md` describes the architecture and `PROJECT_BRIEF.md` records the requirements and decisions.

## Releasing

Merging to `main` releases the app. GitHub Actions (`.github/workflows/release.yml`) builds the macOS and Windows installers and publishes them as a GitHub Release, raising the last number of the version (0.3.0 → 0.3.1). For a bigger step, change `version` in `package.json` in the same merge. Changes to `.md` files alone don't make a release.

Installed copies check GitHub for a new release and show an **Update** button.
