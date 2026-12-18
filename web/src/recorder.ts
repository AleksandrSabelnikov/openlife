// Microphone capture as a module-level store: the MediaRecorder instance and
// its chunks live outside React, so a recording survives page navigation.
// Chunks are persisted to IndexedDB for offline recovery; the upload reuses the
// server-side idempotency key.

import { request, uploadRecording, v2 } from './api'
import { makeId } from './activity'
import { loadSession } from './session'
import { toast } from './toast-store'
import { LiveCaptions, type Caption } from './live-captions'
import { SystemMix } from './system-audio'

export type MarkDraft = { at: number; label: string }
export type RecSnapshot = {
  systemAudio: boolean
  state: 'idle' | 'recording' | 'paused' | 'review' | 'uploading'
  preview: Blob | null
  captions: Caption[]
  captionStatus: string
  seconds: number
  marks: MarkDraft[]
  progress: number | null
  uncertain: boolean
  error: string | null
  pendingId: string | null
  pendingSize: number
}

type Listener = (s: RecSnapshot) => void

export type RecLifecycleKind = 'start' | 'pause' | 'resume' | 'stop' | 'finalize' | 'done'
type LifecycleListener = (kind: RecLifecycleKind, stream: MediaStream | null) => void

const IDB_NAME = 'openlife'
const IDB_STORE = 'pending-recordings'

let dbPromise: Promise<IDBDatabase> | null = null
function idb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return dbPromise
}

async function idbPut(key: string, blob: Blob): Promise<void> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(blob, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbGet(key: string): Promise<Blob | null> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key)
    req.onsuccess = () => resolve((req.result as Blob) ?? null)
    req.onerror = () => reject(req.error)
  })
}

async function idbKeys(): Promise<string[]> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAllKeys()
    req.onsuccess = () => resolve(req.result as string[])
    req.onerror = () => reject(req.error)
  })
}

async function idbDelete(key: string): Promise<void> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

let identity: {token:string; id:string} | null = null
async function ownerId(token:string) {
  if (!token) throw Error('authentication_required')
  if (identity?.token === token) return identity.id
  const {id} = await request<{id:string}>('/settings/profile',token)
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error('authentication_required')
  identity = {token,id}; return id
}
async function ownerKeys(token:string) {
  const prefix=(await ownerId(token))+'.'
  return (await idbKeys()).filter(k=>k.startsWith(prefix) && !k.endsWith(':marks'))
}

class Recorder {
  snapshot: RecSnapshot = {
    state: 'idle', systemAudio: false, seconds: 0, marks: [], preview: null, captions: [], captionStatus: '',
    progress: null, uncertain: false, error: null, pendingId: null, pendingSize: 0,
  }
  private listeners = new Set<Listener>()
  private stream: MediaStream | null = null
  private mix?: SystemMix
  private captions?: LiveCaptions
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private captureToken = ''
  private key = ''
  private timer: number | null = null
  private startedAt = 0
  private pausedTotal = 0
  private pausedAt = 0
  private cancelled = false
  private cancelLevel: (() => void) | null = null
  private lifecycleListeners = new Set<LifecycleListener>()

  subscribe(fn: Listener) {
    this.listeners.add(fn)
    fn(this.snapshot)
    return () => { this.listeners.delete(fn) }
  }
  // Low-frequency lifecycle channel for the audio signal controller and the
  // compact audio bar. It never blocks capture; listeners are best-effort.
  onLifecycle(fn: LifecycleListener) {
    this.lifecycleListeners.add(fn)
    return () => { this.lifecycleListeners.delete(fn) }
  }
  private emitLifecycle(kind: RecLifecycleKind) {
    for (const fn of this.lifecycleListeners) {
      try { fn(kind, this.stream) } catch { /* cosmetic channel */ }
    }
  }
  private set(patch: Partial<RecSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const fn of this.listeners) fn(this.snapshot)
  }

  private elapsed(): number {
    const end = this.snapshot.state === 'paused' ? this.pausedAt : Date.now()
    return Math.max(0, (end - this.startedAt) / 1000 - this.pausedTotal)
  }

  devices(): Promise<MediaDeviceInfo[]> {
    return navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? Promise.resolve([])
  }

  // Live meter for the recorder page; best-effort, never blocks capture.
  level(callback: (value: number) => void) {
    if (!this.stream || this.cancelLevel) return
    try {
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      ctx.createMediaStreamSource(this.stream).connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)
      let alive = true
      const tick = () => {
        if (!alive) return
        analyser.getByteFrequencyData(data)
        callback(Math.max(...data) / 255)
        requestAnimationFrame(tick)
      }
      tick()
      this.cancelLevel = () => { alive = false; void ctx.close() }
    } catch { /* meter is cosmetic */ }
  }
  private clearLevel() {
    this.cancelLevel?.()
    this.cancelLevel = null
  }

  private starting = false
  selectSystemAudio(enabled:boolean) {
    if (window.__OPENLIFE_DESKTOP__ && !this.starting && this.snapshot.state==='idle')
      this.set({systemAudio:enabled,error:null})
  }

  private releaseAudio() {
    if (this.mix) this.mix.close()
    else this.stream?.getTracks().forEach(track=>track.stop())
    this.mix = undefined
    this.stream = null
  }

  async start(deviceId?: string, live = false) {
    if (this.starting || this.snapshot.state !== 'idle') return
    this.starting = true
    try { await this.capture(deviceId,live) }
    finally { this.starting = false }
  }

  private async capture(deviceId:string|undefined, live:boolean) {
    let connectingSystem = false
    try {
      // The microphone only exists in a secure context (localhost or HTTPS).
      // Any other plain-HTTP address — a Tailnet IP, a LAN host — has no mic
      // access at all, and the browsers disagree on the symptom: Chrome and
      // modern Firefox leave navigator.mediaDevices undefined, while Safari
      // (and the spec's insecure-context rejection) answer with
      // NotAllowedError. The secure-context check therefore comes first,
      // before any error-name mapping.
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new DOMException('insecure context', 'NotSupportedError')
      this.captureToken = loadSession()?.token ?? ''
      const owner = await ownerId(this.captureToken)
      this.key = `${owner}.${Date.now()}.${makeId()}`
      const constraints: MediaStreamConstraints = { audio: {
        ...(deviceId ? {deviceId:{exact:deviceId}} : {}),
        ...(this.snapshot.systemAudio ? {echoCancellation:true} : {}),
      } }
      this.stream = await navigator.mediaDevices.getUserMedia(constraints)
      if (this.captureToken !== loadSession()?.token || this.snapshot.state !== 'idle') {
        this.releaseAudio()
        return
      }
      if (this.snapshot.systemAudio) {
        connectingSystem = true
        this.mix = new SystemMix(this.stream,()=>{
          if (this.snapshot.state==='idle') { this.releaseAudio(); return }
          const error = 'Источник звука отключён — запись остановлена'
          toast(error,{kind:'error',icon:'mic'})
          this.set({error})
          this.stop()
        })
        this.stream = await this.mix.start()
        if (this.captureToken !== loadSession()?.token || this.snapshot.state !== 'idle') {
          this.releaseAudio()
          return
        }
      }
      connectingSystem = false
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported(m)) ?? ''
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined)
      this.chunks = []
      this.recorder.ondataavailable = e => { if (e.data.size) { this.chunks.push(e.data); void this.persistChunks() } }
      this.recorder.onstop = () => void this.finalize()
      this.recorder.start(1000)
    } catch (e) {
      this.releaseAudio()
      if (this.captureToken !== loadSession()?.token) return
      const name = e instanceof Error ? e.name : ''
      // With an insecure origin every mic error is the same one: the browser
      // refuses the API itself. Safari reports that as NotAllowedError, so
      // without this check the "click the icon next to the address" advice
      // would be dead on arrival — there is no icon to click.
      const insecure = !window.isSecureContext
      let message = 'Микрофон недоступен — разрешите доступ в браузере'
      if (connectingSystem) {
        message = /Mac/.test(navigator.platform)
          ? 'Разрешите OpenLife запись экрана и системного звука в настройках конфиденциальности macOS и перезапустите приложение'
          : /Linux/.test(navigator.platform)
            ? 'Не удалось подключить системный звук — проверьте PulseAudio и утилиту parec'
            : 'Не удалось подключить системный звук — проверьте устройство вывода Windows'
      } else if (insecure || name === 'NotSupportedError') {
        message = 'Чтобы включить микрофон, откройте OpenLife по HTTPS'
      } else if (name === 'NotAllowedError' || name === 'SecurityError') {
        message = window.__OPENLIFE_DESKTOP__
          ? 'Разрешите OpenLife доступ к микрофону в настройках системы и попробуйте снова'
          : 'Доступ к микрофону запрещён — нажмите на значок рядом с адресом страницы, разрешите микрофон и попробуйте снова'
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        message = 'Микрофон не найден — подключите устройство или выберите другое в списке'
      } else if (name === 'NotReadableError') {
        message = 'Микрофон занят другим приложением — закройте его и попробуйте снова'
      }
      toast(message, { kind: 'error', icon: 'mic' })
      this.set({ error: message })
      return
    }
    this.startedAt = Date.now()
    this.pausedTotal = 0
    this.set({ state: 'recording', seconds: 0, marks: [], error: null, progress: null, uncertain: false,
      preview: null, captions: [], captionStatus: live ? 'Слушаем…' : 'Запись без предварительной расшифровки' })
    this.captions?.cancel()
    if (live) {
      this.captions = new LiveCaptions(this.captureToken, (rows, captionStatus) =>
        this.set({captions: rows.length ? [...this.snapshot.captions,...rows] : this.snapshot.captions, captionStatus}))
      void this.captions.start(this.stream)
    }
    this.timer = window.setInterval(() => this.set({ seconds: Math.floor(this.elapsed()) }), 1000)
    void this.persistChunks()
    this.emitLifecycle('start')
  }

  endSession() {
    this.captions?.cancel()
    if (this.starting) this.releaseAudio()
    if (this.snapshot.state==='recording' || this.snapshot.state==='paused') this.stop()
    this.set({captions:[],captionStatus:'',systemAudio:false})
  }

  pause() {
    if (this.snapshot.state !== 'recording' || !this.recorder || this.recorder.state !== 'recording') return
    this.recorder.pause()
    this.mix?.pause(true)
    this.captions?.pause()
    this.pausedAt = Date.now()
    this.set({ state: 'paused' })
    this.emitLifecycle('pause')
  }

  resume() {
    if (this.snapshot.state !== 'paused' || !this.recorder) return
    this.pausedTotal += (Date.now() - this.pausedAt) / 1000
    this.mix?.pause(false)
    this.recorder.resume()
    this.captions?.resume()
    this.set({ state: 'recording', seconds: Math.floor(this.elapsed()) })
    this.emitLifecycle('resume')
  }

  addMark(label = '') {
    this.set({ marks: [...this.snapshot.marks, { at: Math.floor(this.elapsed()), label }] })
  }

  stop() {
    if (this.snapshot.state === 'uploading' || !this.recorder) return
    const rec = this.recorder
    if (rec.state === 'paused') {
      this.pausedTotal += (Date.now() - this.pausedAt) / 1000
      rec.resume()
    }
    this.clearLevel()
    if (this.timer) { window.clearInterval(this.timer); this.timer = null }
    this.cancelled = false
    this.captions?.stop()
    try { rec.stop() } catch { /* onstop still fires */ }
    this.mix?.close()
    this.emitLifecycle('stop')
  }

  // Discard an in-progress take without uploading it. The take is never
  // auto-started, and it can always be abandoned: chunks and the local
  // pending copy are dropped, capture stops.
  cancel() {
    if (this.snapshot.state !== 'recording' && this.snapshot.state !== 'paused') return
    const key = this.key
    const rec = this.recorder
    if (this.timer) { window.clearInterval(this.timer); this.timer = null }
    this.clearLevel()
    this.cancelled = true
    this.captions?.cancel()
    this.chunks = []
    this.key = ''
    this.emitLifecycle('stop')
    try { rec?.stop() } catch { /* onstop still fires */ }
    this.mix?.close()
    void idbDelete(key).catch(() => {})
    void idbDelete(`${key}:marks`).catch(() => {})
    this.set({ state: 'idle', systemAudio:false, captions: [], pendingId: null, pendingSize: 0, error: null, progress: null, uncertain: false })
  }

  private async finalize() {
    if (this.cancelled) { this.cancelled = false; this.releaseAudio(); this.emitLifecycle('done'); return }
    const type = this.recorder?.mimeType || 'audio/webm'
    const size = this.chunks.reduce((n, c) => n + c.size, 0)
    this.releaseAudio()
    this.set({systemAudio:false})
    if (size === 0) {
      toast('Получить данные с микрофона не удалось — попробуйте ещё раз', { kind: 'error', icon: 'mic' })
      this.set({ state: 'idle', error: 'Получить данные с микрофона не удалось — попробуйте ещё раз' })
      this.emitLifecycle('done')
      return
    }
    this.emitLifecycle('finalize')
    const preview = new Blob(this.chunks, {type})
    await this.persistChunks()
    this.chunks = []
    this.set({state: 'review', preview, pendingSize: size, pendingId: this.key, progress: null})
    this.emitLifecycle('done')
  }

  // Moment marks made while recording are the user's own timeline data:
  // they do not depend on processing, so they are stored right after upload,
  // and the navigation to the card waits for them (a lost mark would be
  // invisible until a full reload). A 409 (same second already marked) is a no-op.
  private async pushMarks(token: string, recordingId: string, marks: MarkDraft[]) {
    for (const m of marks) {
      try {
        await v2<{ id: string }>(token, `/conversations/${recordingId}/marks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start: m.at, end: m.at, label: m.label || null }),
        })
      } catch { /* best effort: offline or duplicate second */ }
    }
  }

  // Persist current chunks so a reload or an offline moment never loses the take.
  // Marks are stored alongside under "<key>:marks" so a retried take keeps them.
  private async persistChunks() {
    if (!this.key) return // cancelled: the take is discarded, no ghost pending entry
    try {
      const type = this.recorder?.mimeType || 'audio/webm'
      const size = this.chunks.reduce((n, c) => n + c.size, 0)
      if (size > 0) {
        await idbPut(this.key, new Blob(this.chunks, { type }))
        await idbPut(`${this.key}:marks`, new Blob([JSON.stringify(this.snapshot.marks)], { type: 'application/json' }))
      }
      this.set({ pendingId: this.key, pendingSize: size })
    } catch { /* IndexedDB unavailable: in-memory only */ }
  }

  private async uploadOne(token: string, blob: Blob, key: string, marks: MarkDraft[] = []) {
    if (!token) {
      toast('Сессия истекла — войдите и загрузите файл вручную', { kind: 'error' })
      this.set({ state: 'idle', error: 'Сессия истекла — войдите и загрузите файл вручную' }); this.emitLifecycle('done'); return
    }
    const controller = new AbortController()
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
    const file = new File([blob], `запись-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${ext}`, { type: blob.type })
    try {
      const record = await uploadRecording(token, file, key, controller.signal, p => this.set({ progress: p }), true, {
        'X-Recorded-At': new Date(Number(key.split('.')[1])).toISOString(),
      })
      await idbDelete(key)
      await idbDelete(`${key}:marks`).catch(() => {})
      await this.pushMarks(token, record.id, marks)
      this.chunks = []
      this.recorder = null
      this.captions?.cancel()
      this.set({ state: 'idle', preview: null, captions: [], progress: null, uncertain: false, pendingId: null, pendingSize: 0, error: null })
      window.dispatchEvent(new CustomEvent('openlife:recorded', { detail: { id: record.id, reused: Boolean(record.reused) } }))
      this.emitLifecycle('done')
      toast(record.reused ? 'Запись совпала с существующей и не загружалась заново' : 'Запись отправлена на обработку', { kind: 'success' })
      return true
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      const network = e instanceof Error && (e.message === 'network' || /^HTTP 5/.test(e.message))
      if (network) {
        toast('Связь прервалась — запись сохранена локально и дойдёт позже', { kind: 'error', icon: 'upload' })
      } else {
        toast('Запись сохранена локально — загрузите её, когда появится сеть', { kind: 'error', icon: 'upload' })
      }
      this.set({
        state: this.snapshot.preview ? 'review' : 'idle',
        uncertain: network,
        error: network ? null : 'Запись сохранена локально — загрузите её, когда появится сеть',
      })
      this.emitLifecycle('done')
    }
  }

  // Send only the file the user has reviewed.
  async retryPending() {
    const token = loadSession()?.token
    const {pendingId, preview, marks} = this.snapshot
    if (!token || token !== this.captureToken || !pendingId || !preview || this.snapshot.state !== 'review') return
    this.set({ progress: 0, uncertain: false, error: null, state: 'uploading' })
    await this.uploadOne(token, preview, pendingId, marks)
  }

  async discardPending() {
    const key = this.snapshot.pendingId
    if (!key || this.snapshot.state !== 'review' || this.captureToken !== loadSession()?.token) return
    this.captions?.cancel()
    await Promise.all([idbDelete(key), idbDelete(`${key}:marks`)]).catch(() => {})
    this.chunks = []
    this.set({ state: 'idle', preview: null, captions: [], pendingId: null, pendingSize: 0, progress: null, uncertain: false, error: null })
    this.restorePending()
  }

  restorePending() {
    void (async () => {
      try {
        const token = loadSession()?.token ?? ''
        if (this.captureToken !== token && this.snapshot.state === 'review') {
          this.captions?.cancel()
          this.set({state:'idle', preview:null, pendingId:null, pendingSize:0, captions:[], marks:[]})
        }
        if (this.snapshot.state !== 'idle') return
        const keys = await ownerKeys(token)
        if (keys.length) {
          const blob = await idbGet(keys[0])
          const meta = await idbGet(`${keys[0]}:marks`)
          const marks = meta ? JSON.parse(await meta.text()) : []
          if (blob?.size && token === loadSession()?.token && this.snapshot.state === 'idle') {
            this.captureToken = token
            this.set({state:'review', preview:blob, pendingId:keys[0], pendingSize:blob.size, marks, captions:[]})
          }
        }
      } catch { /* no pending take */ }
    })()
  }
}

export const recorder = new Recorder()
