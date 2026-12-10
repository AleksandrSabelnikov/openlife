import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Vite injects the entry CSS into <head> as a render-blocking
// <link rel="stylesheet">. On a slow connection that delays the first
// paint — and with it the one-line boot scene in index.html — by seconds,
// showing a bare white screen first. Rewrite the link to a non-blocking
// preload; public/boot.js upgrades it to a stylesheet once the resource
// has loaded, so the app's styles apply as soon as they are available.
function nonBlockingEntryCss(): Plugin {
  const re = /<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/
  return {
    name: 'openlife:non-blocking-entry-css',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(re, '<link rel="preload" as="style" crossorigin href="$1">')
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), nonBlockingEntryCss()],
  server: { proxy: { '/api': { target: process.env.OPENLIFE_DEV_API || 'http://127.0.0.1:8000', ws: true } } },
})
