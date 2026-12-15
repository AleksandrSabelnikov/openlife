import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({mode, command}) => {
  const demo = mode === 'demo'
  const pages = process.env.OPENLIFE_PAGES_URL?.replace(/\/+$/, '')
  const preview = pages ? [
    {property:'og:url', content:`${pages}/`},
    {property:'og:site_name', content:'OpenLife · НЕШТАТ'},
    {property:'og:image', content:`${pages}/openlife.png`},
    {property:'og:image:width', content:'1200'},
    {property:'og:image:height', content:'630'},
    {property:'og:image:alt', content:'OpenLife — из разговора в протокол'},
    {name:'twitter:card', content:'summary_large_image'},
    {name:'twitter:image', content:`${pages}/openlife.png`},
  ] : []
  const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
  return {
    plugins: [react(), demo && {
      name: 'openlife-static-demo',
      transformIndexHtml: {
        order: 'pre',
        handler: html => ({
          html: html.replace('/src/main.tsx', '/src/demo.tsx')
            .replace(/<noscript>.*?<\/noscript>/, '<noscript>Для интерактивного примера включите JavaScript в браузере</noscript>'),
          tags: command === 'build' ? [
            {tag: 'meta', attrs: {'http-equiv':'Content-Security-Policy', content:policy}, injectTo:'head-prepend'},
            {tag: 'meta', attrs: {name:'referrer', content:'no-referrer'}, injectTo:'head-prepend'},
            ...preview.map(attrs => ({tag:'meta', attrs})),
          ] : [],
        }),
      },
    }],
    ...(demo && {base: './', build: {outDir: 'dist-demo', copyPublicDir: false, modulePreload: false}}),
    preview: process.env.OPENLIFE_UI_PREVIEW === '1' ? {proxy: {}} : undefined,
    server: demo ? {} : { proxy: { '/api': { target: process.env.OPENLIFE_DEV_API || 'http://127.0.0.1:8000', ws: true } } },
  }
})
