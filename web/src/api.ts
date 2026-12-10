export type Recording = {
  id: string; status: string; error_code: string | null; recorded_at: string
  size_bytes: number; title?: string | null; duration_seconds?: number | null; media_format?: string | null
}
export type RecordingLimits = { max_upload_bytes: number; max_audio_seconds: number }
export type Segment = { id: string; start: number; end: number; text: string; speaker: string | null }
export type Transcript = { language: string; provider: string; segments: Segment[] }
export type Source = { recording_id: string; segment_id: string; start: number; end: number; quote: string }
export type Memory = { id: string; observed_at: string; summary: string; evidence: string; source: Source }
export type Insight = {
  id: string; kind: string; family: string; value: string; version: number
  evidence: string; polarity: string; source: Source; sources: Source[]; possible_conflict: boolean
}
export type Task = {
  id: string; description: string; status: string; origin?: string; source: Source | null
  deadline?: string | null; assignee?: string | null; priority?: string
}
export type Privacy = { accepted: boolean; policy_version: string; retention_days: number; external_embeddings: boolean }
export type Answer = { kind: 'asr_excerpts' | 'no_matching_sources'; citations: Source[] }

// v2 product surface
export type Conversation = {
  phase?:string|null
  id: string; title: string; recorded_at: string; created_at: string; status: string
  duration_seconds?: number | null; speakers: number; tasks: number; bookmarked: boolean; size_bytes: number
}
export type DayView = {
  date: string; timezone: string
  stats: { conversations: number; audio_seconds: number; tasks_suggested: number; tasks_confirmed: number; important_moments: number }
  conversations: Conversation[]
}
export type Mark = { id: string; start: number; end: number; label: string | null }
export type Profile = { id?: string; name: string | null; email: string; is_admin: boolean; onboarding: number; email_verified: boolean }
export type SessionInfo = { created_at: string; user_agent: string | null; expires_at: string; current: boolean }
export type NotificationItem = { id: string; kind: string; payload: Record<string, unknown>; created_at: string; read: boolean }
export type WebhookRow = { id: string; url: string; events: string[]; secret?: string; active?: boolean; created_at?: string }
export type ChatTurnRow = { id: string; question: string; kind: string; mode: string; claims: { text: string; source: Source }[]; usage: Record<string, unknown> | null; created_at: string }
export type ChatClaim = { text: string; source: Source }
export type ChatResult = { kind: string; mode: string; claims: ChatClaim[]; reason: string | null }
export type AgentEvent = {
  schema_version: number; event_id: string; resource_id: string; run_id: string; sequence: number
  type: string; occurred_at: string; payload: Record<string, unknown>
}
export type AdminOverview = {
  users: number; recordings: Record<string, number>; storage_bytes: number; audio_seconds: number
  models: Record<string, Record<string, unknown>>
}
export type AdminUser = { id: string; email: string; name: string | null; is_admin: boolean; blocked?:boolean; created_at: string; recordings: number }
export type AdminJob = { id: string; user: string; status: string; error_code: string | null; attempts: number; created_at: string; duration_seconds: number | null; processing_seconds?:number|null }
export type AdminModels = { models: Record<string, Record<string, unknown>>; probe: Record<string, { available: boolean; status?: number }> }
export type AdminUsage = {
  recordings: number; audio_seconds: number; storage_bytes: number
  chat_calls: number; llm_tokens: { prompt: number; completion: number }; memories: number
}
export type SearchResults = {
  conversations?: { id: string; title: string; recorded_at: string; status: string }[]
  transcripts?: { recording_id: string; segment_id: string; start: number; end: number; text: string }[]
  tasks?: { id: string; description: string; status: string }[]
  moments?: { id: string; kind: string; value: string; observed_at: string }[]
  memory?: { summary: string; evidence: string; source: Source }[]
}

export function apiError(detail: unknown,status:number):string {
  if(typeof detail==='string')return detail
  if(detail && typeof detail==='object' && 'code' in detail && detail.code==='free_limit_reached') {
    const d=detail as {resource?:string;resets_at?:string}
    const labels:Record<string,string>={storage_bytes:'место для записей',transcription_seconds_monthly:'время распознавания',max_recording_seconds:'длина одной записи',ai_requests_monthly:'запросы AI',protocol_generations_monthly:'генерации протокола'}
    return `Достигнут лимит: ${labels[d.resource??'']??'ресурс'}.${d.resets_at?' Обновится '+d.resets_at+' (UTC).':''}`
  }
  return `HTTP ${status}`
}
export async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`/api/v1${path}`, { ...init, headers, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(apiError(body?.detail,response.status))
  }
  return response.status === 204 ? undefined as T : (await response.json()) as T
}

export async function v2<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`/api/v2${path}`, { ...init, cache: 'no-store', headers })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = apiError(body?.detail,response.status)
    throw new Error(detail)
  }
  return response.status === 204 ? undefined as T : (await response.json()) as T
}

export const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// Server-Sent Events over fetch: yields {event, data} pairs.
export async function* sseEvents(response: Response): AsyncGenerator<{ event: string; data: unknown }> {
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut
      while ((cut = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        let event = 'message'
        const data: string[] = []
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) data.push(line.slice(5).trim())
        }
        if (!data.length) continue
        try { yield { event, data: JSON.parse(data.join('\n')) } }
        catch { yield { event, data: data.join('\n') } }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export function uploadRecording(
  token: string, file: File, key: string, signal: AbortSignal,
  onProgress: (percent: number) => void, reuse = false,
  extraHeaders: Record<string, string> = {},
): Promise<Recording & { reused?: boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return }
    xhr.open('POST', '/api/v1/recordings')
    xhr.responseType = 'json'
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.setRequestHeader('Idempotency-Key', key)
    if (reuse) xhr.setRequestHeader('Prefer', 'return-existing')
    for (const [k, v] of Object.entries(extraHeaders)) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total)) }
    xhr.upload.onload = () => onProgress(100)
    xhr.onload = () => {
      if ((xhr.status === 202 || xhr.status === 200) && xhr.response?.id)
        resolve({ ...xhr.response, reused: xhr.getResponseHeader('Preference-Applied') === 'return-existing' })
      else reject(new Error(xhr.response?.detail ?? (xhr.status === 413 ? 'audio_too_large' : `HTTP ${xhr.status}`)))
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(file)
  })
}

// Meetings workspace upload: length-framed manifest (info + files) followed by
// the raw files in playback order. Server normalizes and concatenates.
export function uploadMeeting(
  token: string, info: object, files: File[], key: string, signal: AbortSignal,
  onProgress: (percent: number, loaded: number, total: number) => void,
): Promise<{ id: string; status: string; reused: boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return }
    const manifest = new TextEncoder().encode(JSON.stringify({ info, files: files.map(f => ({ name: f.name, size: f.size, type: f.type })) }))
    const head = new DataView(new ArrayBuffer(4)); head.setUint32(0, manifest.length)
    xhr.open('POST', '/api/v2/meetings/upload')
    xhr.responseType = 'json'
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('Content-Type', 'application/vnd.openlife.meeting')
    xhr.setRequestHeader('Idempotency-Key', key)
    const body = new Blob([head.buffer, manifest, ...files])
    xhr.upload.onprogress = event => { if (event.lengthComputable && event.total) onProgress(Math.floor(event.loaded * 100 / event.total), event.loaded, event.total) }
    xhr.upload.onload = () => onProgress(100, body.size, body.size)
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.id) resolve(xhr.response)
      else reject(new Error(apiError(xhr.response?.detail,xhr.status)))
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(body)
  })
}

// Import one of the owner's ready recordings into a meetings workspace.
export function importMeeting(
  token: string, sourceId: string, info: object, key: string, signal: AbortSignal,
): Promise<{ id: string; status: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return }
    xhr.open('POST', `/api/v2/meetings/import/${sourceId}`)
    xhr.responseType = 'json'
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('Content-Type', 'application/json')
    xhr.setRequestHeader('Idempotency-Key', key)
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.id) resolve(xhr.response)
      else reject(new Error(apiError(xhr.response?.detail,xhr.status)))
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(JSON.stringify(info))
  })
}

export const fmtBytes = (n: number) => new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(n / 1048576) + ' МиБ'
export const fmtClock = (v: number) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`
export const fmtStamp = (iso: string) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
// Human-relative date: «сегодня, 19:30», «вчера, 14:05», otherwise a compact date.
export const fmtRelDate = (iso: string) => {
  const d = new Date(iso), now = new Date()
  const t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  const localDay = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  const yest = new Date(now); yest.setDate(yest.getDate() - 1)
  if (localDay(d) === localDay(now)) return `сегодня, ${t}`
  if (localDay(d) === localDay(yest)) return `вчера, ${t}`
  const date = d.toLocaleDateString('ru-RU', d.getFullYear() === now.getFullYear()
    ? { day: '2-digit', month: '2-digit' }
    : { day: '2-digit', month: '2-digit', year: '2-digit' })
  return `${date}, ${t}`
}
