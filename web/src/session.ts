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

// Appearance is a client preference, not a server setting.
const THEME_KEY = 'openlife.theme'
export type Theme = 'dark' | 'light' | 'system'

export function loadTheme(): Theme {
  const value = localStorage.getItem(THEME_KEY)
  return value === 'light' || value === 'system' ? value : 'dark'
}

export function applyTheme(theme: Theme) {
  const resolved = theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme
  document.documentElement.dataset.theme = resolved
  localStorage.setItem(THEME_KEY, theme)
}
