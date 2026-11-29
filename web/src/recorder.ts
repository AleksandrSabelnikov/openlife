// Microphone capture as a module-level store: the MediaRecorder instance and
// its chunks live outside React, so a recording survives page navigation.
// Chunks are persisted to IndexedDB for offline recovery; the upload reuses the
// server-side idempotency key.

import { uploadRecording, v2 } from './api'
import { makeId } from './activity'
import { loadSession } from './session'

export type MarkDraft = { at: number; label: string }
export type RecSnapshot = {
  state: 'idle' | 'recording' | 'paused' | 'uploading'
  seconds: number
  marks: MarkDraft[]
  progress: number | null
  uncertain: boolean
  error: string | null
  pendingId: string | null
  pendingSize: number
}

type Listener = (s: RecSnapshot) => void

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

class Recorder {
  snapshot: RecSnapshot = {
    state: 'idle', seconds: 0, marks: [],
    progress: null, uncertain: false, error: null, pendingId: null, pendingSize: 0,
  }
  private listeners = new Set<Listener>()
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private key = ''
  private recordedAt = ''
  private timer: number | null = null
  private startedAt = 0
  private pausedTotal = 0
  private pausedAt = 0
  private cancelLevel: (() => void) | null = null

  subscribe(fn: Listener) {
    this.listeners.add(fn)
    fn(this.snapshot)
    return () => { this.listeners.delete(fn) }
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
    return navigator.mediaDevices.enumerateDevices().catch(() => [])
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

  async start(deviceId?: string) {
    if (this.snapshot.state === 'recording' || this.snapshot.state === 'uploading') return
    try {
      const constraints: MediaStreamConstraints = { audio: deviceId ? { deviceId: { exact: deviceId } } : true }
      this.stream = await navigator.mediaDevices.getUserMedia(constraints)
    } catch {
      this.set({ error: 'Микрофон недоступен. Разрешите доступ в браузере.' })
      return
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported(m)) ?? ''
    this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined)
    this.chunks = []
    this.key = makeId()
    this.recordedAt = new Date().toISOString()
    this.recorder.ondataavailable = e => { if (e.data.size) { this.chunks.push(e.data); void this.persistChunks() } }
    this.recorder.onstop = () => void this.finalize()
    this.recorder.start(1000)
    this.startedAt = Date.now()
    this.pausedTotal = 0
    this.set({ state: 'recording', seconds: 0, marks: [], error: null, progress: null, uncertain: false })
    this.timer = window.setInterval(() => this.set({ seconds: Math.floor(this.elapsed()) }), 1000)
    void this.persistChunks()
  }

  pause() {
    if (this.snapshot.state !== 'recording' || !this.recorder || this.recorder.state !== 'recording') return
    this.recorder.pause()
    this.pausedAt = Date.now()
    this.set({ state: 'paused' })
  }

  resume() {
    if (this.snapshot.state !== 'paused' || !this.recorder) return
    this.pausedTotal += (Date.now() - this.pausedAt) / 1000
    this.recorder.resume()
    this.set({ state: 'recording', seconds: Math.floor(this.elapsed()) })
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
    try { rec.stop() } catch { /* onstop still fires */ }
  }

  private async finalize() {
    const type = this.recorder?.mimeType || 'audio/webm'
    const size = this.chunks.reduce((n, c) => n + c.size, 0)
    this.stream?.getTracks().forEach(t => t.stop())
    this.stream = null
    if (size === 0) {
      this.set({ state: 'idle', error: 'Получить данные с микрофона не удалось. Попробуйте ещё раз.' })
      return
    }
    this.set({ state: 'uploading', progress: 0, uncertain: false })
    await this.uploadOne(loadSession()?.token ?? '', new Blob(this.chunks, { type }), this.key, this.snapshot.marks)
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
    if (!token) { this.set({ state: 'idle', error: 'Сессия истекла. Войдите и загрузите файл вручную.' }); return }
    const controller = new AbortController()
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
    const file = new File([blob], `запись-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${ext}`, { type: blob.type })
    try {
      const record = await uploadRecording(token, file, key, controller.signal, p => this.set({ progress: p }), true, {
        'X-Recorded-At': this.recordedAt,
      })
      await idbDelete(key)
      await idbDelete(`${key}:marks`).catch(() => {})
      await this.pushMarks(token, record.id, marks)
      this.chunks = []
      this.recorder = null
      this.set({ state: 'idle', progress: null, uncertain: false, pendingId: null, pendingSize: 0, error: null })
      window.dispatchEvent(new CustomEvent('openlife:recorded', { detail: { id: record.id, reused: Boolean(record.reused) } }))
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      const network = e instanceof Error && (e.message === 'network' || /^HTTP 5/.test(e.message))
      this.set({
        state: network ? 'uploading' : 'idle',
        uncertain: network,
        error: network ? null : 'Запись сохранена локально. Загрузите её, когда появится сеть.',
      })
    }
  }

  // Offline recovery: replay every pending take stored in IndexedDB.
  async retryPending() {
    const token = loadSession()?.token
    if (!token || this.snapshot.state === 'uploading') return
    this.set({ progress: 0, uncertain: false, error: null, state: 'uploading' })
    try {
      const keys = (await idbKeys()).filter(k => !k.endsWith(':marks'))
      if (!keys.length) { this.set({ state: 'idle', pendingId: null, pendingSize: 0 }); return }
      for (const key of keys) {
        const blob = (await idbGet(key)) ?? new Blob([])
        const savedMarksRaw = await idbGet(`${key}:marks`).catch(() => null)
        let savedMarks: MarkDraft[] = []
        try { savedMarks = savedMarksRaw ? JSON.parse(await savedMarksRaw.text()) : [] } catch { savedMarks = [] }
        if (blob.size) await this.uploadOne(token, blob, key, savedMarks)
        await idbDelete(key)
        await idbDelete(`${key}:marks`).catch(() => {})
      }
      this.set({ state: 'idle', progress: null, pendingId: null, pendingSize: 0 })
      window.dispatchEvent(new CustomEvent('openlife:recorded', { detail: { id: null, reused: false } }))
    } catch {
      this.set({ state: 'uploading', uncertain: true, error: 'Сети нет. Записи ждут в локальном хранилище.' })
    }
  }

  async discardPending() {
    try {
      const keys = await idbKeys()
      for (const key of keys) await idbDelete(key)
    } catch { /* already empty */ }
    this.chunks = []
    this.set({ state: 'idle', pendingId: null, pendingSize: 0, progress: null, uncertain: false, error: null })
  }

  restorePending() {
    void (async () => {
      try {
        const keys = await idbKeys()
        if (keys.length) {
          const blob = await idbGet(keys[0])
          this.set({ pendingId: keys[0], pendingSize: blob?.size ?? 0 })
        }
      } catch { /* no pending take */ }
    })()
  }
}

export const recorder = new Recorder()
