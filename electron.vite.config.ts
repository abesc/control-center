import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = { '@shared': resolve(__dirname, 'src/shared') }

export default defineConfig({
  main: {
    resolve: { alias: shared },
    // chokidar is ESM-only; bundle it into the CommonJS main process build.
    build: { externalizeDeps: { exclude: ['chokidar'] } }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    resolve: { alias: { ...shared, '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          remote: resolve(__dirname, 'src/renderer/remote.html'),
          pixels: resolve(__dirname, 'src/renderer/pixels.html'),
          lights: resolve(__dirname, 'src/renderer/lights.html')
        }
      }
    }
  }
})
