import { useSyncExternalStore } from 'react'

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
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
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
