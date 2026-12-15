import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({mode}) => {
  const demo = mode === 'demo'
  return {
    plugins: [react(), demo && {
      name: 'openlife-static-demo',
      transformIndexHtml: {
        order: 'pre',
        handler: html => html.replace('/src/main.tsx', '/src/demo.tsx'),
      },
    }],
    ...(demo && {base: './', build: {outDir: 'dist-demo', copyPublicDir: false}}),
    preview: process.env.OPENLIFE_UI_PREVIEW === '1' ? {proxy: {}} : undefined,
    server: { proxy: { '/api': { target: process.env.OPENLIFE_DEV_API || 'http://127.0.0.1:8000', ws: true } } },
  }
})
