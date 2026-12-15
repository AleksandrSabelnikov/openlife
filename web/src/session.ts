// Session persists across refreshes: the token lives in localStorage.

const KEY = 'openlife.session'

export type Session = { token: string }

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Session
    return typeof parsed?.token === 'string' && parsed.token ? parsed : null
  } catch {
    return null
  }
}

export function saveSession(token: string) {
  localStorage.setItem(KEY, JSON.stringify({ token }))
}

export function clearSession(token: string) {
  if (loadSession()?.token === token) localStorage.removeItem(KEY)
}

export function watchSession(token: string, onEnd: (expired: boolean) => void) {
  const changed = (event: StorageEvent) => {
    if ((event.key === KEY || event.key === null) && loadSession()?.token !== token) onEnd(false)
  }
  const expired = () => onEnd(true)
  window.addEventListener('storage', changed)
  window.addEventListener('openlife:expired', expired)
  return () => {
    window.removeEventListener('storage', changed)
    window.removeEventListener('openlife:expired', expired)
  }
}

export function expireSession(token: string) {
  if (loadSession()?.token !== token) return
  clearSession(token)
  window.dispatchEvent(new Event('openlife:expired'))
}
