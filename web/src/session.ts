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

export function clearSession() {
  localStorage.removeItem(KEY)
}
