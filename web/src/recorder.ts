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
import {draftKey,draftWriteError,sealDraft,unsealDraft,vaultError,type Sealed} from './draft-vault'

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
  interrupted: boolean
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

type Take = { count:number; size:number; type:string; marks:MarkDraft[]; interrupted?:boolean; seconds?:number }
const partsOf = (key:string) => IDBKeyRange.bound([key,0], [key,Infinity])

async function idbAppend(key: string, take: Take, parts: Blob[], secret:CryptoKey|null, replace=false): Promise<void> {
  const first=take.count-parts.length
  const values:(Blob|Sealed)[]=[]
  for(const [i,part] of parts.entries()){
    values.push(secret?await sealDraft(secret,`${key}:${first+i}`,await part.arrayBuffer()):part)
  }
  const metadata=secret?await sealDraft(secret,key,new TextEncoder().encode(JSON.stringify(take)).buffer):take
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    const store = tx.objectStore(IDB_STORE)
    // Readers see either the previous complete prefix or all the new parts and marks.
    if(replace){store.delete(partsOf(key));store.delete(`${key}:marks`)}
    values.forEach((part, i) => store.put(part, [key, first+i]))
    store.put(metadata, key)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

async function idbRead(key: string,secret:CryptoKey|null): Promise<({blob:Blob} & Pick<Take,'marks'|'interrupted'|'seconds'>) | null> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly')
    const store = tx.objectStore(IDB_STORE)
    const req = store.get(key)
    const legacy = store.get(`${key}:marks`)
    const parts = store.getAll(partsOf(key))
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve((async()=>{
      const meta: Take | Blob | Sealed | undefined = req.result
      if (!meta) return null
      let take:Take
      let chunks:BlobPart[]=parts.result
      if(meta instanceof Blob){
        const marks=legacy.result?JSON.parse(await legacy.result.text()):[]
        take={count:1,size:meta.size,type:meta.type,marks}
        chunks=[meta]
      }else if('version' in meta){
        if(!secret)throw Error(vaultError)
        take=JSON.parse(new TextDecoder().decode(await unsealDraft(secret,key,meta)))
        chunks=[]
        for(const [i,value] of parts.result.entries()){
          chunks.push(await unsealDraft(secret,`${key}:${i}`,value))
        }
      }else take=meta
      const blob=new Blob(chunks,{type:take.type})
      if(chunks.length!==take.count||blob.size!==take.size)throw Error(vaultError)
      if(secret && !('version' in meta)){
        const parts:Blob[]=[]
        for(let i=0;i<blob.size;i+=1024*1024)parts.push(blob.slice(i,i+1024*1024))
        await idbAppend(key,{...take,count:parts.length},parts,secret,true)
      }
      return {blob,marks:take.marks,interrupted:take.interrupted,seconds:take.seconds}
    })())
  })
}

async function idbKeys(prefix:string): Promise<string[]> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff')
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAllKeys(range)
    req.onsuccess = () => resolve(req.result as string[])
    req.onerror = () => reject(req.error)
  })
}

async function idbDelete(key: string): Promise<void> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    const store = tx.objectStore(IDB_STORE)
    store.delete(key)
    store.delete(`${key}:marks`)
    store.delete(partsOf(key))
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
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
  return (await idbKeys(prefix)).filter(k=>!k.endsWith(':marks'))
}

class Recorder {
  private secret:CryptoKey|null=null
  private migrating=false
  async protectDrafts(token:string,enable:()=>Promise<{filename?:string}>){
    if(this.starting||this.migrating||this.snapshot.state!=='idle')throw Error(vaultError)
    this.migrating=true
    try{
      const keys=await ownerKeys(token)
      const result=await enable()
      const secret=await draftKey(token)
      if(!secret)throw Error(vaultError)
      for(const key of keys)await idbRead(key,secret)
      return result
    }finally{this.migrating=false}
  }
  snapshot: RecSnapshot = {
    state: 'idle', systemAudio: false, seconds: 0, marks: [], preview: null, captions: [], captionStatus: '',
    progress: null, uncertain: false, interrupted:false, error: null, pendingId: null, pendingSize: 0,
  }
  private listeners = new Set<Listener>()
  private stream: MediaStream | null = null
  private mix?: SystemMix
  private captions?: LiveCaptions
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private savedCount = 0
  private savedSize = 0
  private savedMarks?: MarkDraft[]
  private saving = Promise.resolve()
  private captureToken = ''
  private key = ''
  private timer: number | null = null
  private startedAt = 0
  private pausedTotal = 0
  private pausedAt = 0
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
      try{
        if(this.migrating)throw Error()
        this.secret=await draftKey(this.captureToken)
      }catch{this.set({error:vaultError});return}
      if(this.captureToken!==loadSession()?.token)return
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
          this.interrupt()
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
      this.savedCount = this.savedSize = 0
      this.recorder.ondataavailable = e => {
        if (e.target === this.recorder && this.key && e.data.size) {
          this.chunks.push(e.data)
          void this.persistChunks()
        }
      }
      this.recorder.onerror = () => this.interrupt()
      this.recorder.onstop = () => {
        // The user agent can end capture without a Stop click (e.g. unplugged mic).
        if (this.timer !== null) this.interrupt()
        void this.finalize()
      }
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
    this.set({ state: 'recording', seconds: 0, marks: [], error: null, progress: null, uncertain: false, interrupted:false,
      preview: null, captions: [], captionStatus: live ? 'Слушаем…' : 'Запись без предварительной расшифровки' })
    this.captions?.cancel()
    if (live) {
      this.captions = new LiveCaptions(this.captureToken, (rows, captionStatus) =>
        this.set({captions: rows.length ? [...this.snapshot.captions,...rows] : this.snapshot.captions, captionStatus}))
      void this.captions.start(this.stream)
    }
    this.timer = window.setInterval(() => this.set({ seconds: Math.floor(this.elapsed()) }), 1000)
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
    if (this.snapshot.state !== 'paused' || this.recorder?.state !== 'paused') return
    this.pausedTotal += (Date.now() - this.pausedAt) / 1000
    this.mix?.pause(false)
    this.recorder.resume()
    this.captions?.resume()
    this.set({ state: 'recording', seconds: Math.floor(this.elapsed()) })
    this.emitLifecycle('resume')
  }

  addMark(label = '') {
    this.set({ marks: [...this.snapshot.marks, { at: Math.floor(this.elapsed()), label }] })
    void this.persistChunks()
  }

  private interrupt() {
    if (this.timer === null) return
    this.set({interrupted:true})
    this.stop()
  }

  private stopTimer() {
    this.clearLevel()
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    this.set({seconds:Math.floor(this.elapsed())})
  }

  stop() {
    if (this.timer === null || !this.recorder) return
    this.stopTimer()
    this.captions?.stop()
    if (this.recorder.state !== 'inactive') this.recorder.stop()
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
    this.stopTimer()
    this.captions?.cancel()
    this.chunks = []
    this.key = ''
    this.emitLifecycle('stop')
    if (rec) {
      rec.onstop = rec.ondataavailable = rec.onerror = null
      if (rec.state !== 'inactive') rec.stop()
    }
    this.recorder = null
    this.releaseAudio()
    this.emitLifecycle('done')
    this.secret=null
    void this.saving.then(()=>idbDelete(key)).catch(() => {})
    this.set({ state: 'idle', systemAudio:false, captions: [], pendingId: null, pendingSize: 0, error: null, progress: null, uncertain: false })
  }

  private async finalize() {
    const key = this.key
    const type = this.recorder?.mimeType || 'audio/webm'
    this.recorder = null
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
    await this.persistChunks(type, true)
    if (this.key !== key) return
    this.secret=null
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

  // Serialize writes so failed transactions retry from the last committed part.
  private persistChunks(type = this.recorder?.mimeType || 'audio/webm', final = false) {
    const key = this.key
    this.saving = this.saving.then(async () => {
      if (!key || key !== this.key || !this.chunks.length) return
      const count = this.chunks.length
      const marks = this.snapshot.marks
      if (!final && count === this.savedCount && marks === this.savedMarks) return
      const parts = this.chunks.slice(this.savedCount)
      const size = parts.reduce((n, part) => n + part.size, this.savedSize)
      const seconds = final ? this.snapshot.seconds : Math.floor(this.elapsed())
      await idbAppend(key, {count, size, type, marks, seconds, interrupted:!final || this.snapshot.interrupted}, parts,this.secret)
      if (key !== this.key) return
      this.savedCount = count
      this.savedSize = size
      this.savedMarks = marks
      this.set({ pendingId:key, pendingSize:size, ...(this.snapshot.error===draftWriteError?{error:null}:{}) })
    }).catch(() => {
      if(key===this.key)this.set({error:draftWriteError})
    })
    return this.saving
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
    await idbDelete(key).catch(() => {})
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
          const draft = await idbRead(keys[0],await draftKey(token))
          if (draft?.blob.size && token === loadSession()?.token && this.snapshot.state === 'idle') {
            const {blob,marks} = draft
            this.captureToken = token
            this.set({state:'review', preview:blob, pendingId:keys[0], pendingSize:blob.size, marks, captions:[],
              interrupted:!!draft.interrupted, seconds:draft.seconds ?? 0, error:null})
          }
        }
      } catch { if(window.__OPENLIFE_DESKTOP__)this.set({error:vaultError}) }
    })()
  }
}

export const recorder = new Recorder()
