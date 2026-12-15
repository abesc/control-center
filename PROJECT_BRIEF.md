# Control Center — Project Brief

Written 2026-11-18 as a starting point for a fresh Claude Code session. Nothing has been built yet.

## Purpose

A soundboard and show-control app that runs on a second laptop beside the one running FreeShow.

- **FreeShow laptop:** video and slides to the screens.
- **Control Center laptop:** sound effects, music and lighting.

## Requirements

### Tiles
- The board is a grid of clickable tiles.
- Each tile can be customized: title, emoji, photo/image, color, and probably size.

### What a tile does when clicked
- The first click plays the sound.
- What a second click does is set per tile:
  - restart from the beginning
  - pause / resume
  - stop
  - play a new, overlapping instance
  - possibly more later, such as fade out or loop toggle

### Sound library
- Sounds live in a folder on disk.
- A file dropped into that folder shows up on the board automatically, with no import step.

### Boards
- Multiple boards.
- Boards are organized by event and/or style (folders, tags or categories).

### Remote control (soon)
- Control from a tablet.
- Possibly through a Bitfocus Companion module.

### Later integrations
- DMX lighting
- WLED
- Smart outlets switching lights
- Spotify

## Suggested direction (open for discussion)

- **Electron + TypeScript.** This gives a desktop app with Node access for watching the folder and talking to the network, plus Web Audio for playback. FreeShow is also Electron, so the two setups match.
- **Audio:** Web Audio API in the renderer. It supports overlapping instances, fades, per-tile volume, and choosing the output device (`setSinkId`).
- **Folder watching:** `chokidar` in the main process. Store tile settings separately from the audio files, keyed by file path, so renaming or moving a file doesn't lose its settings.
- **Remote control:** an HTTP + WebSocket server built into the app.
  - A tablet opens a web UI served by that server.
  - Companion can start with its generic HTTP or OSC modules. A custom Companion module can come later.
- **Integrations:** a plugin/"output" layer, so a tile action can trigger more than audio:
  - DMX through Art-Net or sACN (or a USB DMX interface)
  - WLED through its JSON API
  - Shelly or Kasa outlets through their local APIs
  - Spotify through its Web API (needs Premium; it controls a Spotify Connect device rather than playing audio inside the app)
- Design the "tile action" model so that playing audio is just one kind of action. Then lighting cues can be added without a rewrite.

## Open questions
- Stack preference: React (as in CITOS) or Svelte (as in FreeShow)?
- Which audio formats are needed, and is there a separate output device for cue monitoring?
- Keyboard shortcuts / hotkeys per tile?
- Is there a master "stop all" or panic button, and are there per-board volume controls?
- Should any link to FreeShow happen (e.g., triggering sounds from FreeShow cues)?

## Decisions (2026-11-18)
- **Stack:** Electron + TypeScript + React 19 + Tailwind 4 (electron-vite). The tablet remote reuses the board components.
- **Audio formats:** anything Chromium decodes: MP3, WAV, OGG/Opus, M4A/AAC, FLAC, WebM.
- **Cue output:** yes. A separate cue device, for headphones; alt-click a tile to preview it there.
- **v1 includes:** stop all (now: Esc cuts, the ` key fades), per-tile hotkeys, tile, board, master and cue volumes, and the tablet remote.
- **FreeShow:** no link in v1. A FreeShow trigger fits the action model later.
- **Boards are folders** in the library. Tags on boards add a second way to organize them.
- **Remote password:** on by default (`123`). Change it under Settings → Remote.
- **Integrations (built 2026-11-18):**
  - DMX over Art-Net or sACN. USB DMX is not built yet; it needs a native serial module.
  - WLED.
  - Shelly, Tasmota and Kasa outlets. Kasa's newer KLAP firmware is not supported.
  - Spotify Connect: needs Premium, plus a Client ID from the user's own Spotify developer app.
- **Custom tiles:** tiles with no sound file, for lights, outlets and Spotify.
- **Scenes, timed cues, WLED music sync (2026-11-18):**
  - Scenes capture and recall DMX and WLED looks, plus outlets and Spotify.
  - Timed cues sit on a track's timeline.
  - Music sync uses WLED's own UDP Sound Sync, fed from Control Center's audio. We chose this over streaming pixels (DDP) from Control Center; that can come later.
  - DMX music mode (built): the same analysis drives chosen DMX lights (follow, pulse, color step, spectrum) through the Pknight Art-Net node, as an overlay on the fader levels.
- **Sonoff:** DIY/LAN mode is supported, and Tasmota-flashed Sonoffs work as Tasmota. Stock eWeLink-only firmware is not supported.
- **Cue list (2026-11-26):** built. Named lists of cues, each a tile's sound and/or device actions, with stop-others, auto-GO (after start or after the sound ends, plus a wait) and operator notes. GO from the panel, Space, the tablet, MIDI or Companion.
- **Round 5 (2026-11-18):**
  - Tile display toggles, zoom, USB MIDI, color themes, and hiding boards.
  - Windows support, with installers built by GitHub Actions into Releases. The repo is private, under abesc.
  - Automatic photo lookup (Wikimedia Commons) is built but paused at the user's request: 26 tiles have photos so far.
