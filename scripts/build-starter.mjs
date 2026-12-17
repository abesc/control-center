// Packs starter/ into out/starter.ccprofile: the sounds a new user can start with.
// It's an ordinary profile (see src/main/profile.ts), so it can also be imported by hand.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const starter = JSON.parse(readFileSync('starter/starter.json', 'utf8'))
const COLORS = { 'Game Show': '#b45309', Crowd: '#15803d', Comedy: '#7c3aed', Camp: '#0f766e', Music: '#1d4ed8' }
const slug = (s) => `starter-${s.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

const tiles = {}
const boards = {}
const sounds = {}
let soundBytes = 0
starter.boards.forEach((b, rank) => {
  const order = []
  for (const t of b.tiles) {
    const path = `${b.name}/${t.title}.mp3`
    const id = slug(path.slice(0, -4))
    const bytes = readFileSync(`starter/sounds/${path}`)
    sounds[`sounds/${path}`] = [new Uint8Array(bytes), { level: 0 }]
    soundBytes += bytes.length
    order.push(id)
    tiles[id] = {
      id, path, fingerprint: '', size: bytes.length, mtimeMs: 0, missing: false,
      title: t.title, emoji: t.emoji, image: null, color: COLORS[b.name], tileSize: '1x1',
      hotkey: t.hotkey ?? null, soundCredit: t.credit,
      actions: [{ type: 'audio', secondClick: 'default', volume: 1, loop: !!t.loop, fadeInMs: 0, fadeOutMs: 2000 }]
    }
  }
  const listed = readdirSync(`starter/sounds/${b.name}`).filter((f) => f.endsWith('.mp3'))
  if (listed.length !== b.tiles.length) throw new Error(`starter.json and starter/sounds/${b.name} don't match`)
  boards[b.name] = { name: null, tags: [], order, volume: 1, columns: 5, rank }
})

const cues = starter.cueList.cues.map((c, i) => {
  const tileId = slug(c.tile)
  if (!tiles[tileId]) throw new Error(`No tile for cue ${c.tile}`)
  return { id: `starter-cue-${i + 1}`, label: c.label, notes: c.notes ?? '', tileId, stopOthers: c.stopOthers ?? 'none', actions: [], continue: c.continue ?? 'manual', waitSec: c.waitSec ?? 0 }
})
const layout = { tiles, boards, scenes: [], cueLists: [{ id: 'starter-cues', name: starter.cueList.name, cues, standby: 0 }] }
const manifest = {
  format: 'control-center-profile', version: 1, created: new Date().toISOString(), appVersion: version,
  includes: { settings: false, layout: true, images: false, sounds: true },
  counts: { tiles: Object.keys(tiles).length, boards: starter.boards.length, scenes: 0, images: 0, sounds: Object.keys(sounds).length, soundBytes }
}
const json = (v) => strToU8(JSON.stringify(v))
mkdirSync('out', { recursive: true })
// The manifest must come first: the app reads it without unpacking the rest.
writeFileSync('out/starter.ccprofile', zipSync({ 'manifest.json': json(manifest), 'layout.json': json(layout), ...sounds }))
console.log(`Starter pack: ${manifest.counts.sounds} sounds, ${(soundBytes / 1e6).toFixed(1)} MB`)
