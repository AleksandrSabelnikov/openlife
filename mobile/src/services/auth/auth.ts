// Authentication service: token storage (SecureStore — encrypted at rest on
// iOS), login/logout, and a subscribable session state.
//
// Backend contract: POST /api/v1/auth/login {email, password} →
// {access_token: 43-char URL-safe, token_type: "bearer"}; 24h lifetime,
// no refresh — on expiry the client logs in again. The raw token is stored
// only in SecureStore; it is never persisted elsewhere or logged.

import { useSyncExternalStore } from 'react'
import * as SecureStore from 'expo-secure-store'
import { v1, setTokenProvider, setUnauthorizedHandler } from '../api/client'
import type { Token } from '../api/types'

const TOKEN_KEY = 'openlife.token'

interface AuthState {
  /** True after the persisted token has been read (once per process). */
  ready: boolean
  token: string | null
}

let state: AuthState = { ready: false, token: null }
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function setState(patch: Partial<AuthState>) {
  state = { ...state, ...patch }
  emit()
}

// Wire the API client to this store (idempotent).
setTokenProvider(() => state.token)
let expiringToken: string | null = null
setUnauthorizedHandler(() => {
  const token = state.token
  if (!token || expiringToken === token) return
  expiringToken = token
  void (async () => {
    try {
      await SecureStore.deleteItemAsync(TOKEN_KEY)
    } catch { /* best effort */ }
    if (state.token === token) setState({ token: null })
    if (expiringToken === token) expiringToken = null
  })()
})

/** Reads the persisted token once per process. Safe to call repeatedly. */
export async function initAuth(): Promise<void> {
  if (state.ready) return
  let token: string | null = null
  try {
    token = await SecureStore.getItemAsync(TOKEN_KEY)
  } catch {
    token = null
  }
  if (!state.ready) setState({ ready: true, token: token && token.length > 0 ? token : null })
}

export function getToken(): string | null {
  return state.token
}

export function isAuthReady(): boolean {
  return state.ready
}

export function subscribeAuth(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function getAuthSnapshot(): AuthState {
  return state
}

/** React hook: current auth state. */
export function useAuth(): AuthState {
  return useSyncExternalStore(subscribeAuth, getAuthSnapshot, getAuthSnapshot)
}

/** Persist a freshly issued token (register issues one directly). */
export async function setSessionToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token)
  setState({ token })
}

export async function login(email: string, password: string): Promise<void> {
  const res = await v1<Token>('/auth/login', { body: { email, password } })
  if (!res.access_token || res.access_token.length !== 43) {
    throw new Error('unexpected_token_shape')
  }
  await setSessionToken(res.access_token)
}

export async function logout(): Promise<void> {
  const token = state.token
  if (token) {
    try {
      await v1<void>('/auth/logout', { method: 'POST', timeoutMs: 5000 })
    } catch {
      // The session is dropped client-side regardless.
    }
  }
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY)
  } catch { /* best effort */ }
  setState({ token: null })
}
