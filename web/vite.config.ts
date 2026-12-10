import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  preview: process.env.OPENLIFE_UI_PREVIEW === '1' ? {proxy: {}} : undefined,
  server: { proxy: { '/api': { target: process.env.OPENLIFE_DEV_API || 'http://127.0.0.1:8000', ws: true } } },
})
