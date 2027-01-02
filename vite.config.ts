import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [preact()],
  build: { outDir: 'dist/web', target: 'es2022', assetsInlineLimit: 0 },
})
