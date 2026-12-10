// Theme resolution: system / dark / light, with a persisted user override.
// Mirrors web/src/session.ts (loadTheme/applyTheme) and settings.tsx controls.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { useColorScheme } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { DARK, LIGHT, type Palette } from './tokens'
import { bootLog } from '../services/bootLog'

export type ThemeMode = 'system' | 'dark' | 'light'
export type ResolvedTheme = 'dark' | 'light'

const THEME_KEY = 'openlife.theme'
const BG_KEY = 'openlife.bg'
const HAPTICS_KEY = 'openlife.haptics'

// Tiny observable store shared by the app (theme preference, background
// toggle). Kept dependency-free: useSyncExternalStore + a module singleton.
type Prefs = { theme: ThemeMode; bgEnabled: boolean; haptics: boolean }
let prefs: Prefs = { theme: 'system', bgEnabled: true, haptics: true }
const listeners = new Set<() => void>()
export const prefsStore = {
  get: () => prefs,
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  set(patch: Partial<Prefs>) {
    prefs = { ...prefs, ...patch }
    for (const fn of listeners) fn()
  },
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.get, prefsStore.get)
}

let prefsLoaded = false
export function isPrefsLoaded() {
  return prefsLoaded
}

/** Loads persisted preferences from SecureStore (once per process). */
export async function loadPrefs(): Promise<void> {
  if (prefsLoaded) return
  try {
    const [theme, bg, haptics] = await Promise.all([THEME_KEY, BG_KEY, HAPTICS_KEY].map(key => SecureStore.getItemAsync(key)))
    prefsStore.set({
      theme: theme === 'dark' || theme === 'light' ? theme : 'system',
      bgEnabled: bg !== 'off', haptics: haptics !== 'off',
    })
  } catch {
    // SecureStore unavailable (e.g. unsupported device) — keep defaults.
  }
  prefsLoaded = true
}

export function setHaptics(enabled: boolean) {
  prefsStore.set({ haptics: enabled })
  void SecureStore.setItemAsync(HAPTICS_KEY, enabled ? 'on' : 'off').catch(() => {})
}

export type Theme = {
  mode: ThemeMode
  dark: boolean
  c: Palette
  /** Font scale clamped to [1, 1.3] — Dynamic Type support without layout break. */
  fontScale: number
  setMode: (m: ThemeMode) => void
  toggleDark: () => void
  setBgEnabled: (v: boolean) => void
}

const ThemeContext = createContext<Theme | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme()
  const prefs = usePrefs()

  // Font scale: RN 0.88 does not expose Appearance.getFontScale().
  // We default to 1.0. Dynamic Type is a PHASE 13 concern; the clamp
  // [1, 1.3] is applied when a real source is available.
  const fontScale = 1

  const dark = prefs.theme === 'system' ? system === 'dark' : prefs.theme === 'dark'

  const setMode = useCallback((m: ThemeMode) => {
    prefsStore.set({ theme: m })
    void SecureStore.setItemAsync(THEME_KEY, m).catch(() => {})
  }, [])
  const toggleDark = useCallback(() => {
    setMode(dark ? 'light' : 'dark')
  }, [dark, setMode])
  const setBgEnabled = useCallback((v: boolean) => {
    prefsStore.set({ bgEnabled: v })
    void SecureStore.setItemAsync(BG_KEY, v ? 'on' : 'off').catch(() => {})
  }, [])

  const value = useMemo<Theme>(
    () => ({
      mode: prefs.theme,
      dark,
      c: dark ? DARK : LIGHT,
      fontScale,
      setMode,
      toggleDark,
      setBgEnabled,
    }),
    [prefs.theme, dark, fontScale, setMode, toggleDark, setBgEnabled],
  )

  // Diagnostics: theme resolved on first mount (PHASE 6).
  const themeLogged = useRef(false)
  useEffect(() => {
    if (themeLogged.current) return
    themeLogged.current = true
    bootLog('THEME_READY', value.dark ? 'dark' : 'light')
  }, [value.dark])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): Theme {
  const t = useContext(ThemeContext)
  if (!t) throw new Error('useTheme outside ThemeProvider')
  return t
}

// Convenience: brand mark/wordmark ink for the current resolved theme.
export function useBrandInk(): string {
  const { dark } = useTheme()
  return dark ? '#f5f5f5' : '#101010'
}
