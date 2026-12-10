import { createRoot } from 'react-dom/client'
import { App } from './app'
import { Toaster } from './toast'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <Toaster />
  </>,
)

// The boot scene in index.html listens for this: the app has mounted.
// Readiness means "the UI is rendered", not "all data has loaded".
// Double rAF: the commit is flushed by the first frame, so this fires
// only after the first painted frame (no flash of the old scene).
requestAnimationFrame(() => {
  requestAnimationFrame(() => window.dispatchEvent(new Event('openlife:ready')))
})
