// Recorder store (mobile port of web/src/recorder.ts).
//
// A module-level store (not React): the take survives navigation between
// Record / Today / Upload. The capture engine is expo-audio (AVAudioRecorder,
// M4A/AAC 64 kbps mono 44.1 kHz, written to the document directory — backend
// media.py maps m4a → audio/m4a and ffmpeg normalizes it in the pipeline).
// The idempotent upload contract is identical to web:
// POST /api/v1/recordings with Idempotency-Key + X-Recorded-At +
// Prefer: return-existing.
//
// Pause: native `pause()`. Resume: `record()` again — the native recorder
// resumes a paused take (expo-av/58 semantics). The store verifies the
// resume via the status poll and, if it did not take, keeps the partial file
// as a local pending item instead of losing it.
//
// Pending storage: the web keeps takes in IndexedDB; mobile keeps the file
// on disk (document directory — safe from cache eviction) plus a small
// metadata JSON so "Загрузить сохранённое" works after a restart.
//
// Upload progress: RN fetch cannot report upload progress, so progress stays
// null and the UI shows 'Собираем файл…' until the server acks — the exact
// web contract for progress == null.

import { useSyncExternalStore } from 'react'
import { File, Paths } from 'expo-file-system'
import { ApiError, uploadRecording } from './api/client'
import { BOOT_FLAGS } from '../config/bootFlags'
import { bootLog } from './bootLog'
import { audioSignal } from './audio/meter'
import { randomId } from '../utils/id'
import { toast } from '../components/ui/controls'

// ---------- snapshot shape ----------

export type RecState = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping' | 'uploading'

export interface Mark {
  at: number
  label: string | null
}

export interface RecSnapshot {
  state: RecState
  error: string | null
  /**
   * True when the native audio engine is requested (first explicit record
   * action). Until then no native recorder exists — the app never touches
   * AVAudioSession/AVAudioRecorder at startup (P0 crash recovery, PHASE 4).
   */
  armed: boolean
  /** Accumulated recorded seconds (pause does not reset). */
  seconds: number
  marks: Mark[]
  /** 0..100 or null (null → UI shows 'Собираем файл…'). */
  progress: number | null
  /** True when the connection dropped mid-upload and the file is kept. */
  uncertain: boolean
  /** Size of the locally pending file (0 = none). */
  pendingSize: number
  pendingUri: string | null
  fileUri: string | null
  fileSize: number
}

const PENDING_META = 'pending-recording.json'

interface PendingMeta {
  key: string
  recordedAt: string
  uri: string
  size: number
  uncertain: boolean
}

const base: RecSnapshot = {
  state: 'idle',
  error: null,
  armed: false,
  seconds: 0,
  marks: [],
  progress: null,
  uncertain: false,
  pendingSize: 0,
  pendingUri: null,
  fileUri: null,
  fileSize: 0,
}

let snap: RecSnapshot = { ...base }
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function set(patch: Partial<RecSnapshot>) {
  snap = { ...snap, ...patch }
  emit()
}

export function subscribeRecorder(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function getSnapshot(): RecSnapshot {
  return snap
}

export function useRecorder(): RecSnapshot {
  return useSyncExternalStore(subscribeRecorder, getSnapshot, getSnapshot)
}

// ---------- pending persistence (expo-file-system v2) ----------

const pendingMetaFile = () => new File(Paths.document, PENDING_META)

function loadPending(): PendingMeta | null {
  try {
    const metaFile = pendingMetaFile()
    if (!metaFile.exists) return null
    const meta = JSON.parse(metaFile.textSync()) as PendingMeta
    if (meta.uri) {
      const f = new File(meta.uri)
      if (f.exists) return meta
    }
  } catch {
    // Corrupt meta → treat as none.
  }
  return null
}

function savePending(meta: PendingMeta): void {
  pendingMetaFile().writeSync(JSON.stringify(meta))
}

function clearPendingMeta(): void {
  try {
    const metaFile = pendingMetaFile()
    if (metaFile.exists) metaFile.delete()
  } catch {
    // best effort
  }
}

function refreshPendingState(): void {
  const meta = loadPending()
  set({
    pendingSize: meta ? meta.size : 0,
    pendingUri: meta ? meta.uri : null,
    uncertain: meta ? meta.uncertain : false,
  })
}

// Run from the mounted host, not during route/module evaluation.
export function restorePendingTake(): void {
  refreshPendingState()
}

// ---------- recorder engine (attached by <RecorderEngine/>) ----------

export interface EngineStatus {
  isRecording: boolean
  durationMillis: number
  fileSize: number
  url: string | null
  metering: number | null
}

export interface RecorderEngine {
  prepare(): Promise<void>
  record(): void
  pause(): void
  stop(): Promise<void>
  getStatus(): EngineStatus
  isAvailable: boolean
}

let engine: RecorderEngine | null = null

export function attachEngine(e: RecorderEngine): () => void {
  engine = e
  return () => {
    if (engine === e) engine = null
  }
}

// ---------- lazy engine arming (PHASE 4) ----------
//
// The native AVAudioRecorder is created only on the first explicit record
// action, never at app launch. armEngine() flips the snapshot flag; the
// root RecorderEngine renders <RecorderNative/> in response, whose
// useAudioRecorder hook instantiates the native recorder. start() awaits
// waitForEngine() so the take begins only after the recorder exists.

export function armEngine(): void {
  if (!snap.armed) set({ armed: true })
}

function engineReady(): boolean {
  return engine !== null && engine.isAvailable
}

/** Resolves when the native engine is attached, or after timeoutMs. */
function waitForEngine(timeoutMs = 4000): Promise<boolean> {
  if (engineReady()) return Promise.resolve(true)
  return new Promise(resolve => {
    const started = Date.now()
    const id = setInterval(() => {
      if (engineReady()) {
        clearInterval(id)
        resolve(true)
      } else if (Date.now() - started >= timeoutMs) {
        clearInterval(id)
        resolve(false)
      }
    }, 50)
  })
}

function isBusy(): boolean {
  return snap.state === 'starting' || snap.state === 'uploading'
}

// ---------- take lifecycle ----------

let currentKey: string | null = null
let currentRecordedAt: string | null = null
let dropNextFile = false
let resumeCheckAt = 0

function resetTake() {
  currentKey = null
  currentRecordedAt = null
  resumeCheckAt = 0
}

export async function start(): Promise<void> {
  if (snap.state !== 'idle' || isBusy()) return
  if (!BOOT_FLAGS.audioEngine) {
    set({ error: 'Запись отключена диагностическим флагом.' })
    return
  }
  if (loadPending()) {
    set({ error: 'Сначала загрузите или удалите сохранённую запись.' })
    return
  }
  set({ state: 'starting', error: null, seconds: 0, marks: [], progress: null, uncertain: false })
  try {
    const { requestRecordingPermissionsAsync } = require('expo-audio') as typeof import('expo-audio')
    const { status } = await requestRecordingPermissionsAsync()
    if (status !== 'granted') {
      throw new Error('NotAllowedError')
    }
  } catch (e) {
    const code = e instanceof Error ? e.message : ''
    const msg =
      code === 'NotFoundError'
        ? 'Микрофон не найден. Подключите устройство или выберите другое в списке.'
        : code === 'NotReadableError'
          ? 'Микрофон занят другим приложением. Закройте его и попробуйте снова.'
          : code === 'NotAllowedError'
            ? 'Доступ к микрофону запрещён. Разрешите микрофон в настройках iOS и попробуйте снова.'
            : 'Микрофон недоступен. Разрешите доступ и попробуйте снова.'
    set({ state: 'idle', error: msg })
    toast(msg, 'error')
    return
  }
  if (!snap.armed) bootLog('AUDIO_ENGINE_INIT_START')
  armEngine()
  const ready = await waitForEngine(4000)
  const eng = engine
  if (!ready || !eng || !eng.isAvailable) {
    set({ state: 'idle', error: 'Аудиомодуль ещё не готов. Попробуйте ещё раз.' })
    return
  }
  audioSignal.setMode('requesting')
  try {
    await eng.prepare()
    currentKey = randomId(24)
    currentRecordedAt = new Date().toISOString()
    dropNextFile = false
    eng.record()
  } catch {
    resetTake()
    audioSignal.setMode('idle')
    set({ state: 'idle', error: 'Не удалось подготовить запись. Попробуйте ещё раз.' })
    return
  }
  audioSignal.setMode('recording')
  set({ state: 'recording' })
}

export function pause(): void {
  if (snap.state !== 'recording' || !engine) return
  engine.pause()
  audioSignal.setMode('paused')
  set({ state: 'paused' })
}

export function resume(): void {
  if (snap.state !== 'paused' || !engine) return
  // Native resume semantics: record() on a paused recorder continues it.
  engine.record()
  audioSignal.setMode('recording')
  set({ state: 'recording' })
  resumeCheckAt = Date.now()
}

/**
 * Driven by the engine's 100 ms status poll. Returns true when the poll
 * consumed a resume-confirmation failure (take kept as pending).
 */
export function tick(s: EngineStatus): void {
  // Feed the visual layer.
  if (snap.state === 'recording') audioSignal.pushMetering(s.metering)
  // Keep the timer and the file size fresh.
  if (s.url) {
    set({ fileUri: s.url, fileSize: s.fileSize || snap.fileSize })
  }
  if (s.isRecording) {
    const secs = Math.max(0, s.durationMillis / 1000)
    if (Math.abs(secs - snap.seconds) > 0.25) set({ seconds: secs })
  }
  // Verify a requested resume actually took.
  if (resumeCheckAt > 0) {
    if (s.isRecording) {
      resumeCheckAt = 0
    } else if (Date.now() - resumeCheckAt > 900) {
      resumeCheckAt = 0
      // Resume did not take: keep whatever was captured as a pending take.
      const uri = s.url
      const size = s.fileSize
      const key = currentKey ?? randomId(24)
      const recordedAt = currentRecordedAt ?? new Date().toISOString()
      audioSignal.setMode('idle')
      resetTake()
      const saved = !!uri && size > 0 && keepPending(uri, size, key, recordedAt, true)
      const message = saved
        ? 'Не удалось продолжить запись. Записанное сохранено локально.'
        : 'Не удалось продолжить или сохранить запись.'
      set({
        state: 'idle',
        error: message,
        seconds: 0,
        marks: [],
        progress: null,
        fileUri: null,
        fileSize: 0,
      })
      toast(message, 'error')
    }
  }
}

export function addMark(label: string | null): void {
  if (snap.state !== 'recording' && snap.state !== 'paused') return
  const trimmed = (label ?? '').trim()
  set({ marks: [...snap.marks, { at: snap.seconds, label: trimmed ? trimmed.slice(0, 120) : null }] })
}

/** Cancel a live take: the engine finalizes the file, which we then delete. */
export function cancel(): void {
  if (snap.state === 'recording' || snap.state === 'paused') {
    dropNextFile = true
    audioSignal.setMode('idle')
    resetTake()
    set({ state: 'stopping', error: null, seconds: 0, marks: [], progress: null, uncertain: false, fileUri: null, fileSize: 0 })
    if (engine) void engine.stop().catch(() => onTakeError(null))
    else onTakeError(null)
    return
  }
  if (snap.state !== 'idle') return
  // Cancel a pending local file.
  if (snap.pendingUri) {
    try {
      new File(snap.pendingUri).delete()
    } catch {
      // best effort
    }
    clearPendingMeta()
    refreshPendingState()
  }
}

/** Stop the take: the engine finalizes the file and reports via onTakeStopped. */
export function stop(): void {
  if (snap.state !== 'recording' && snap.state !== 'paused') return
  if (!engine) return
  dropNextFile = false
  resumeCheckAt = 0
  set({ state: 'stopping' })
  audioSignal.setMode('uploading')
  void engine.stop().catch(() => onTakeError(null))
}

// ---------- engine reports ----------

/** Called when the take file is finalized (recording finished / stop done). */
export function onTakeStopped(uri: string | null, sizeBytes: number): void {
  if (snap.state !== 'stopping' && snap.state !== 'recording' && snap.state !== 'paused') return
  if (dropNextFile) {
    dropNextFile = false
    resetTake()
    if (uri) {
      try {
        new File(uri).delete()
      } catch {
        // best effort
      }
    }
    audioSignal.setMode('idle')
    set({ state: 'idle' })
    return
  }
  if (!uri || sizeBytes <= 0) {
    audioSignal.setMode('idle')
    resetTake()
    set({ state: 'idle', error: 'Получить данные с микрофона не удалось. Попробуйте ещё раз.', fileUri: null, fileSize: 0 })
    toast('Получить данные с микрофона не удалось. Попробуйте ещё раз.', 'error')
    return
  }
  set({ state: 'uploading', progress: null, fileUri: uri, fileSize: sizeBytes })
  void uploadTake(uri, sizeBytes)
}

/** Called by the engine when the native recorder reports a hard error. */
export function onTakeError(message: string | null): void {
  if (snap.state === 'idle' || snap.state === 'uploading') return
  dropNextFile = false
  audioSignal.setMode('idle')
  const uri = snap.fileUri
  const size = snap.fileSize
  const key = currentKey ?? randomId(24)
  const recordedAt = currentRecordedAt ?? new Date().toISOString()
  resetTake()
  set({ state: 'idle', error: 'Запись прервана. Попробуйте ещё раз.', fileUri: null, fileSize: 0 })
  if (uri && size > 0 && !keepPending(uri, size, key, recordedAt, true)) {
    set({ error: 'Запись прервана, добавить файл в очередь не удалось.' })
  }
  toast('Запись прервана: ' + (message || 'неизвестная ошибка.') + ' Попробуйте ещё раз.', 'error')
}

async function uploadTake(uri: string, sizeBytes: number): Promise<void> {
  const key = currentKey ?? randomId(24)
  const recordedAt = currentRecordedAt ?? new Date().toISOString()
  resetTake()
  if (!keepPending(uri, sizeBytes, key, recordedAt, false)) {
    audioSignal.setMode('idle')
    set({ state: 'idle', error: 'Не удалось добавить запись в очередь. Файл не удалён.' })
    return
  }
  await sendPending({ uri, size: sizeBytes, key, recordedAt, uncertain: false }, true)
}

function keepPending(uri: string, size: number, key: string, recordedAt: string, uncertain: boolean): boolean {
  if (loadPending()) return false
  try {
    savePending({ key, recordedAt, uri, size, uncertain })
    refreshPendingState()
    return true
  } catch {
    return false
  }
}

/**
 * Keep any local audio file in the single pending slot (recording OR a
 * picked document — the upload contract is identical).
 */
export function savePendingTake(uri: string, size: number, key: string, recordedAt: string): boolean {
  return snap.state === 'idle' && keepPending(uri, size, key, recordedAt, false)
}

export async function retryPending(notify = true) {
  const meta = loadPending()
  if (!meta || snap.state !== 'idle') return null
  return sendPending(meta, notify)
}

async function sendPending(meta: PendingMeta, notify: boolean) {
  set({ state: 'uploading', progress: null, error: null })
  audioSignal.setMode('uploading')
  try {
    const res = await uploadRecording({
      fileUri: meta.uri,
      idempotencyKey: meta.key,
      recordedAt: meta.recordedAt,
      preferReturnExisting: true,
    })
    audioSignal.setMode('idle')
    try {
      new File(meta.uri).delete()
    } catch {
      // best effort
    }
    clearPendingMeta()
    set({ state: 'idle', error: null, progress: null, uncertain: false, fileUri: null, fileSize: 0 })
    refreshPendingState()
    if (notify) emitRecorded(res.view.id, res.reused)
    toast(res.reused ? 'Для этого файла уже есть протокол.' : 'Запись принята в обработку.', 'success')
    return { id: res.view.id, reused: res.reused }
  } catch (error) {
    audioSignal.setMode('idle')
    const e = error instanceof ApiError ? error : null
    const uncertain = !e || e.isNetwork || e.status >= 500
    try { savePending({ ...meta, uncertain }) } catch { /* the original queue entry remains */ }
    const message = e?.status === 401 ? 'Сессия истекла. Войдите и повторите загрузку.'
      : e?.code === 'processing_consent_required' ? 'Сначала разрешите обработку записей в настройках.'
      : uncertain ? 'Связь прервалась. Файл сохранён локально.'
      : 'Сервер отклонил файл. Проверьте формат и ограничения загрузки.'
    set({ state: 'idle', error: message, uncertain, fileUri: null, fileSize: 0 })
    refreshPendingState()
    toast(message, 'error')
    return null
  }
}

export async function discardPending(): Promise<void> {
  if (snap.state !== 'idle') return
  const meta = loadPending()
  if (!meta) return
  try {
    new File(meta.uri).delete()
  } catch {
    // best effort
  }
  clearPendingMeta()
  refreshPendingState()
  set({ error: null })
}

// ---------- 'recorded' event (Today refresh + open card) ----------

type RecordedListener = (id: string, reused: boolean) => void
const recordedListeners = new Set<RecordedListener>()

export function onRecorded(fn: RecordedListener): () => void {
  recordedListeners.add(fn)
  return () => {
    recordedListeners.delete(fn)
  }
}

function emitRecorded(id: string, reused: boolean): void {
  for (const l of recordedListeners) l(id, reused)
}
