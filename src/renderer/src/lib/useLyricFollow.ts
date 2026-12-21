import { useEffect, useRef } from 'react'
import { type Song, songFollows, timedIndex } from '@shared/types'
import type { AudioEngine } from '@/audio/engine'
import type { PixelEngine } from '@/lib/pixels/engine'

const TICK_MS = 40

/**
 * Tap-timed songs follow their track: when a song's tile starts playing in the
 * room, its lines go up as the track reaches each one's time (seeks and pauses
 * included), and come down when the track stops. Stepping, blanking or loading
 * another song by hand lets go of it for the rest of that play.
 */
export function useLyricFollow(audio: AudioEngine, pixels: PixelEngine, songs: Song[]): void {
  const timed = useRef<Song[]>([])
  timed.current = songs.filter(songFollows)

  useEffect(() => {
    /** The song being followed, and the line last put up for it. */
    let following: { songId: string; tileId: string; index: number } | null = null
    /** Tiles playing on the last tick; a song is picked up when its tile starts. */
    let playing = new Set<string>()

    const tick = (): void => {
      const now = new Set<string>()
      for (const song of timed.current) {
        const tileId = song.tileId!
        const pos = audio.mainPosition(tileId)
        if (pos === null) continue
        now.add(tileId)
        if (!playing.has(tileId)) {
          // A fresh play: follow it (the newest start wins). A play the operator took over isn't picked up again.
          following = { songId: song.id, tileId, index: Number.NaN }
        }
      }

      if (following) {
        const f = following
        const song = timed.current.find((s) => s.id === f.songId)
        const pos = song ? audio.mainPosition(f.tileId) : null
        const live = pixels.getLive().lyrics
        if (pos === null || !song) {
          // The track stopped (or faded out): take its words down, unless someone else's are up.
          if (live?.songId === f.songId && !Number.isNaN(f.index)) pixels.command({ type: 'lyricsStop' })
          following = null
        } else if (!Number.isNaN(f.index) && (live?.songId !== f.songId || live.index !== f.index || live.blank)) {
          // Stepped, blanked or replaced by hand: leave it to the operator for this play.
          following = null
        } else {
          const index = timedIndex(song, pos)
          if (index !== f.index) {
            pixels.command({ type: 'lyricsLoad', songId: song.id, index })
            f.index = index
          }
        }
      }
      playing = now
    }
    const t = setInterval(tick, TICK_MS)
    return () => clearInterval(t)
  }, [audio, pixels])
}
