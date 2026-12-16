import { fetch } from 'expo/fetch'
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { serverOrigin } from './day'

export type Session = { server: string; token: string; owner: string }
const key = 'openlife.mobile.session'

export async function savedSession(): Promise<Session | null> {
  const value = await SecureStore.getItemAsync(key)
  return value ? JSON.parse(value) : null
}

export class RequestError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`)
  }
}

export async function api<T>(
  session: Pick<Session, 'server' | 'token'>,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (session.token) headers.set('Authorization', `Bearer ${session.token}`)
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timer = setTimeout(cancel, path === 'v1/recordings' ? 900000 : 30000)
  if (init.signal?.aborted) cancel()
  init.signal?.addEventListener('abort', cancel)
  try {
    const response = await fetch(`${session.server}/api/${path}`, {
      ...init,
      headers,
      signal: controller.signal,
      redirect: 'error',
    })
    if (!response.ok) throw new RequestError(response.status)
    return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', cancel)
  }
}

export function json(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }
}

export async function signIn(address: string, username: string, password: string) {
  const server = serverOrigin(address)
  const result = await api<{ access_token: string }>(
    { server, token: '' },
    'v1/auth/login',
    json('POST', { email: username.trim(), password }),
  )
  const token = result.access_token
  const profile = await api<{ id: string }>({ server, token }, 'v1/settings/profile')
  if (!profile.id || !token) throw new Error('invalid_profile')
  const owner = await digestStringAsync(CryptoDigestAlgorithm.SHA256, `${server}|${profile.id}`)
  const session = { server, token, owner }
  await SecureStore.setItemAsync(key, JSON.stringify(session), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
  return session
}

export async function signOut(session: Session) {
  await SecureStore.deleteItemAsync(key)
  void api(session, 'v1/auth/logout', { method: 'POST' }).catch(() => undefined)
}
