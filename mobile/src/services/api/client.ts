// OpenLife mobile API client.
//
// Transport notes (verified against react-native 0.88 in node_modules):
//  - Regular calls use fetch (AbortSignal supported, file bodies supported).
//  - Streaming (SSE) uses XMLHttpRequest: RN delivers incremental text via
//    `didReceiveNetworkIncrementalData` when onprogress is set (see
//    Libraries/Network/XMLHttpRequest.js + RCTNetworking.mm), which is the
//    only way to stream a response body on RN.
//
// Error contract (backend): every error body is {"detail": "<snake_code>"}.
// We surface the snake code as ApiError.code and let the UI map codes to
// human-readable text (see src/services/api/errors.ts).

import { API_URL, REQUEST_TIMEOUT_MS } from '../../config/env'

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status: number, message?: string) {
    super(message ?? `api_error: ${code}`)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
  /** status 0 = network-level failure (no HTTP response at all). */
  get isNetwork(): boolean {
    return this.status === 0
  }
}

// ---------- token / unauthorized wiring (set by the auth service) ----------

let tokenProvider: () => string | null = () => null
let unauthorizedHandler: () => void = () => {}

export function setTokenProvider(fn: () => string | null): void {
  tokenProvider = fn
}
export function setUnauthorizedHandler(fn: () => void): void {
  unauthorizedHandler = fn
}

// ---------- helpers ----------

const USER_AGENT = 'openlife-mobile/0.1.0'

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { 'User-Agent': USER_AGENT, ...(extra ?? {}) }
  const t = tokenProvider()
  if (t) h['Authorization'] = `Bearer ${t}`
  return h
}

/** Combines a caller AbortSignal with a timeout; returns cleanup. */
function withTimeout(
  outer: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; clear: () => void } {
  const ac = new AbortController()
  const timer =
    timeoutMs > 0 ? setTimeout(() => ac.abort(), timeoutMs) : undefined
  if (outer) {
    if (outer.aborted) ac.abort()
    else outer.addEventListener('abort', () => ac.abort(), { once: true })
  }
  return {
    signal: ac.signal,
    clear: () => {
      if (timer !== undefined) clearTimeout(timer)
      if (outer) outer.removeEventListener('abort', () => ac.abort())
    },
  }
}

function notifyUnauthorized(headers: Record<string, string>): void {
  const token = tokenProvider()
  if (token && headers.Authorization === `Bearer ${token}`) unauthorizedHandler()
}

async function readError(res: Response, headers: Record<string, string>): Promise<never> {
  let code = `http_${res.status}`
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object' && 'detail' in body) {
      const d = (body as { detail: unknown }).detail
      if (typeof d === 'string' && d) code = d
    }
  } catch {
    // non-JSON body — keep http_<status>
  }
  if (res.status === 401) notifyUnauthorized(headers)
  throw new ApiError(code, res.status)
}

async function throwIfFailed(res: Response, headers: Record<string, string>): Promise<void> {
  if (res.ok) return
  await readError(res, headers)
}

// ---------- regular requests ----------

export interface RequestInit {
  method?: string
  /** JSON body (stringified by the client). */
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
}

/** v1 request: path is relative to /api/v1. */
export async function v1<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = API_URL + '/api/v1' + path
  const { signal, clear } = withTimeout(init.signal, init.timeoutMs ?? REQUEST_TIMEOUT_MS)
  const headers = authHeaders(
    init.body !== undefined ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init.headers,
  )
  try {
    const res = await fetch(url, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    })
    await throwIfFailed(res, headers)
    if (res.status === 204 || (res.status === 202 && !res.headers.get('content-type')?.includes('application/json'))) return undefined as T
    return (await res.json()) as T
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('network_error', 0, String((e as Error)?.message ?? e))
  } finally {
    clear()
  }
}

/** v2 request: path is relative to /api/v2. */
export async function v2<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = API_URL + '/api/v2' + path
  const { signal, clear } = withTimeout(init.signal, init.timeoutMs ?? REQUEST_TIMEOUT_MS)
  const headers = authHeaders(
    init.body !== undefined ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init.headers,
  )
  try {
    const res = await fetch(url, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    })
    await throwIfFailed(res, headers)
    if (res.status === 204) return undefined as T
    const ct = res.headers.get('content-type') ?? ''
    if (ct.includes('application/json')) return (await res.json()) as T
    return (await res.text()) as unknown as T
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('network_error', 0, String((e as Error)?.message ?? e))
  } finally {
    clear()
  }
}

// ---------- audio upload (idempotent octet-stream) ----------

export interface UploadOptions {
  /** Local file URI (e.g. from expo-file-system cache or expo-audio). */
  fileUri: string
  /** ^[A-Za-z0-9._-]{1,120}$ — stable across retries. */
  idempotencyKey: string
  /** RFC3339 moment the recording was made. */
  recordedAt: string
  /** Ask the server to reuse an identical existing file. */
  preferReturnExisting?: boolean
  signal?: AbortSignal
  onProgress?: (loaded: number, total: number) => void
}

export interface UploadResult {
  view: {
    id: string
    status: string
    error_code: string | null
    size_bytes: number
    created_at: string
    recorded_at: string
  }
  /** true when the server returned 200 + Preference-Applied: return-existing. */
  reused: boolean
}

export async function uploadRecording(opts: UploadOptions): Promise<UploadResult> {
  const url = API_URL + '/api/v1/recordings'
  const { signal, clear } = withTimeout(opts.signal, 0) // no global timeout: uploads are long
  const headers = authHeaders({
    'Content-Type': 'application/octet-stream',
    'Idempotency-Key': opts.idempotencyKey,
    'X-Recorded-At': opts.recordedAt,
  })
  if (opts.preferReturnExisting) headers['Prefer'] = 'return-existing'
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      // RN fetch streams the file from its URI.
      body: { uri: opts.fileUri, name: 'recording', type: 'application/octet-stream' } as unknown as BodyInit,
      signal,
    })
    const applied = res.headers.get('Preference-Applied')
    await throwIfFailed(res, headers)
    const view = (await res.json()) as UploadResult['view']
    return { view, reused: applied === 'return-existing' }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('network_error', 0, String((e as Error)?.message ?? e))
  } finally {
    clear()
  }
}

// ---------- SSE streaming ----------

export interface SseOptions {
  /** Path relative to the API base, e.g. /api/v2/chat. */
  path: string
  method?: string
  /** JSON body for POST streams. */
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  /** Abort when no bytes arrive for this long (server keepalives are 8s). */
  idleTimeoutMs?: number
  onOpen?: (status: number) => void
  onEvent?: (event: string, data: string) => void
  onError?: (err: ApiError) => void
  onClose?: () => void
}

export interface SseHandle {
  abort: () => void
}

/**
 * Opens an SSE stream over XHR (the only streaming transport RN provides).
 * Parses `event: <name>\ndata: <json>\n\n` frames; `: comment` keepalives
 * are ignored. Returns a handle; call abort() to cancel (server cancels
 * in-flight work on disconnect).
 */
export function openSse(opts: SseOptions): SseHandle {
  const xhr = new XMLHttpRequest()
  let closed = false
  let offset = 0
  let tail = ''
  let abortedByUser = false

  const idleMs = opts.idleTimeoutMs ?? 45_000
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  function armIdle() {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      if (closed) return
      abortedByUser = true
      try { xhr.abort() } catch { /* noop */ }
      finish(new ApiError('stream_idle_timeout', 0))
    }, idleMs)
  }
  function clearIdle() {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
  }

  function finish(err: ApiError | null) {
    if (closed) return
    closed = true
    clearIdle()
    if (err) opts.onError?.(err)
    opts.onClose?.()
  }

  function feed(chunk: string) {
    const data = tail + chunk
    // Events are separated by a blank line.
    const parts = data.split('\n\n')
    tail = parts.pop() ?? ''
    for (const block of parts) {
      if (!block) continue
      let event = 'message'
      const dataLines: string[] = []
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue // keepalive comment
        const idx = line.indexOf(':')
        const key = idx === -1 ? line : line.slice(0, idx)
        const value = idx === -1 ? '' : line.slice(idx + 1).replace(/^ /, '')
        if (key === 'event') event = value
        else if (key === 'data') dataLines.push(value)
      }
      if (dataLines.length > 0) opts.onEvent?.(event, dataLines.join('\n'))
    }
  }

  const url = API_URL + opts.path
  try {
    xhr.open(opts.method ?? 'GET', url, true)
  } catch (e) {
    finish(new ApiError('network_error', 0, String(e)))
    return { abort: () => {} }
  }
  const headers = authHeaders({
    Accept: 'text/event-stream',
    ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.headers ?? {}),
  })
  for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
  // Default responseType ('') is text — required for incremental updates.

  const onSignal = () => {
    if (closed) return
    abortedByUser = true
    try { xhr.abort() } catch { /* noop */ }
    finish(null)
  }
  if (opts.signal) {
    if (opts.signal.aborted) onSignal()
    else opts.signal.addEventListener('abort', onSignal, { once: true })
  }

  xhr.onprogress = () => {
    if (closed) return
    const full = xhr.responseText
    if (full.length <= offset) return
    const chunk = full.slice(offset)
    offset = full.length
    armIdle()
    feed(chunk)
  }
  xhr.onload = () => {
    if (closed) return
    if (xhr.status >= 200 && xhr.status < 300) {
      // Final chunk (didReceiveNetworkData delivers the rest).
      const full = xhr.responseText
      if (full.length > offset) {
        feed(full.slice(offset))
        offset = full.length
      }
      if (tail) {
        feed(tail)
        tail = ''
      }
      finish(null)
    } else {
      let code = `http_${xhr.status}`
      try {
        const body = JSON.parse(xhr.responseText) as { detail?: unknown }
        if (typeof body.detail === 'string' && body.detail) code = body.detail
      } catch { /* keep http code */ }
      if (xhr.status === 401) notifyUnauthorized(headers)
      finish(new ApiError(code, xhr.status))
    }
  }
  xhr.onerror = () => {
    if (!closed) finish(new ApiError('network_error', 0))
  }
  // No xhr.timeout: streams are long-lived; the idle watchdog covers stalls.

  try {
    xhr.send(opts.body !== undefined ? JSON.stringify(opts.body) : null)
  } catch (e) {
    finish(new ApiError('network_error', 0, String(e)))
    return { abort: () => {} }
  }
  armIdle()

  return {
    abort: () => {
      if (closed) return
      abortedByUser = true
      try { xhr.abort() } catch { /* noop */ }
      finish(null)
    },
  }
}
