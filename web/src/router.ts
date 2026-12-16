import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

// A tiny history router: pushState/replaceState + popstate, no dependencies.

function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback)
  return () => window.removeEventListener('popstate', callback)
}

const getPath = () => location.pathname + location.search

export function usePath(): string {
  return useSyncExternalStore(subscribe, getPath)
}

export function navigate(path: string, replace = false) {
  if (getPath() === path) return
  const section = path.split('?')[0]
  const animate = !replace && section !== location.pathname &&
    /^\/app(?:\/|$)/.test(section) && /^\/app(?:\/|$)/.test(location.pathname) &&
    typeof document.startViewTransition === 'function' && matchMedia('(prefers-reduced-motion: no-preference)').matches
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  const notify = () => window.dispatchEvent(new PopStateEvent('popstate'))
  if (!animate) {
    notify()
    return
  }
  const target = getPath()
  const transition = document.startViewTransition(() => {
    // A second click or Back may have changed the destination during capture.
    if (getPath() === target) flushSync(notify)
  })
  // Superseded transitions reject ready even though navigation still succeeds.
  void transition.ready.catch(() => {})
}

export function match(pattern: string, path: string): Record<string, string> | null {
  const clean = path.split('?')[0]
  const p = pattern.split('?')[0].split('/').filter(Boolean)
  const a = clean.split('/').filter(Boolean)
  if (p.length !== a.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(a[i])
    else if (p[i] !== a[i]) return null
  }
  return params
}
