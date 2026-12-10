// Processing-activity service: the recording's durable processing state
// (snapshot + SSE event stream), ported from web/src/activity.ts.
//
// The backend is the single source of truth (openlife/api_activity.py +
// /api/v2/activity/{id}/events SSE). The client merges the durable snapshot
// with streamed events; reconnecting fresh is always safe because the server
// replays the stored last-16-events snapshot.

import { useCallback, useEffect, useRef, useState } from 'react'
import { openSse, v2, type SseHandle } from './api/client'
import type { ActivitySnapshot, RecordingStatus } from './api/types'

export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'offline'

export const stageName: Record<string, string> = {
  queued: 'Запись в очереди',
  starting: 'Запуск обработки',
  downloading: 'Получаем аудио',
  normalizing: 'Подготавливаем звук',
  transcribing: 'Распознаём речь',
  diarizing: 'Разделяем голоса',
  extracting: 'Извлекаем наблюдения',
  structuring_protocol: 'Формируем протокол по стенограмме',
  embedding: 'Индексируем память',
  saving: 'Сохраняем результат',
  retrying: 'Ожидание новой попытки',
  cancel_requested: 'Запрошена остановка',
  cancelled: 'Остановлено',
  failed: 'Обработка не удалась',
  ready: 'Результат готов',
}

export function terminal(state: string): boolean {
  return ['ready', 'cancelled', 'failed', 'upload_failed'].includes(state)
}

// The pipeline stage order as the backend actually runs it. 'diarizing' is
// optional (server config): the timeline shows it only when observed.
export const STAGE_ORDER = [
  'queued',
  'starting',
  'downloading',
  'normalizing',
  'transcribing',
  'diarizing',
  'extracting',
  'structuring_protocol',
  'embedding',
  'saving',
] as const

/** One-line status (web activity.describe, дословно). */
export function describe(a?: ActivitySnapshot | null): string {
  if (!a) return 'Запрашиваем состояние'
  const s = a.record.status
  if (s === 'ready') return 'Результат готов'
  if (s === 'failed' || s === 'upload_failed') return 'Обработка не удалась'
  if (s === 'cancelled') return 'Обработка остановлена'
  if (a.cancel_requested) return 'Останавливаем после текущего этапа'
  const latest = a.events[a.events.length - 1]
  return latest ? (stageName[latest.stage] ?? 'Получено обновление') : 'Запись принята в очередь'
}

/** Merge a streamed event into the snapshot (web activity.mergeSnapshot). */
export function mergeSnapshot(
  previous: ActivitySnapshot | null | undefined,
  record: ActivitySnapshot['record'],
  ev: { sequence: number; stage: string; at: string; attempt: number } | null,
): ActivitySnapshot {
  const base: ActivitySnapshot =
    previous ?? {
      record,
      run_id: '',
      generation: 0,
      sequence: 0,
      cancel_requested: false,
      events: [],
    }
  const next: ActivitySnapshot = { ...base, record: { ...base.record, ...record } }
  if (ev && ev.sequence > next.sequence) {
    next.sequence = ev.sequence
    next.events = next.events.some(e => e.sequence === ev.sequence)
      ? next.events.map(e => (e.sequence === ev.sequence ? ev : e))
      : [...next.events, ev].slice(-16)
    if (ev.stage === 'ready') next.record.status = 'ready'
    else if (ev.stage === 'failed') next.record.status = 'failed'
    else if (ev.stage === 'cancelled') next.record.status = 'cancelled'
  }
  return next
}

function delay(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

export interface ActivityState {
  snapshot: ActivitySnapshot | null
  connection: Connection
  lastError: string | null
  cancel: () => Promise<void>
  retry: () => Promise<void>
}

/**
 * Subscribes to a recording's activity: initial snapshot, then the SSE event
 * stream, reconnecting automatically. Stops when the recording reaches a
 * terminal state or the hook unmounts.
 */
export function useActivity(recordingId: string | null, enabled = true): ActivityState {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot | null>(null)
  const [connection, setConnection] = useState<Connection>('connecting')
  const [lastError, setLastError] = useState<string | null>(null)
  const snapshotRef = useRef<ActivitySnapshot | null>(null)
  useEffect(() => { snapshotRef.current = snapshot }, [snapshot])
  const [revision, setRevision] = useState(0)
  const cancelRef = useRef<(runId: string) => Promise<void>>(async () => {})
  const retryRef = useRef<(runId: string) => Promise<void>>(async () => {})

  useEffect(() => {
    if (!enabled || !recordingId) return
    let stopped = false
    let handle: SseHandle | null = null

    cancelRef.current = runId =>
      v2<ActivitySnapshot>(`/activity/${recordingId}/cancel`, {
        method: 'POST',
        body: { run_id: runId },
      }).then(s => { if (!stopped) setSnapshot(s) })

    retryRef.current = runId => {
      // command_id: a fresh UUID for idempotent replay.
      const command_id = Array.from({ length: 32 }, () =>
        '0123456789abcdef'[Math.floor(Math.random() * 16)],
      ).join('')
      return v2<ActivitySnapshot>(`/activity/${recordingId}/retry`, {
        method: 'POST',
        body: { run_id: runId, command_id },
      }).then(s => {
        if (!stopped) { setSnapshot(s); setRevision(value => value + 1) }
      })
    }

    async function loop() {
      while (!stopped) {
        setConnection(prev => (prev === 'offline' ? 'reconnecting' : 'connecting'))
        try {
          const snap = await v2<ActivitySnapshot>(`/activity/${recordingId}`)
          if (stopped) return
          setSnapshot(snap)
          setConnection('connected')
          setLastError(null)
          if (terminal(snap.record.status)) return
        } catch (e) {
          if (stopped) return
          setConnection('offline')
          setLastError((e as Error).message ?? 'network_error')
          await delay(3000)
          continue
        }

        const ended = new Promise<void>(resolve => {
          handle = openSse({
            path: `/api/v2/activity/${recordingId}/events`,
            onEvent: (_event, data) => {
              if (stopped) return
              try {
                const env = JSON.parse(data) as {
                  sequence: number
                  type: string
                  occurred_at: string
                  payload?: Record<string, unknown>
                }
                const payload = env.payload ?? {}
                const stage =
                  typeof payload.stage === 'string' ? payload.stage : env.type.split('.').pop() ?? ''
                const recPatch: Partial<ActivitySnapshot['record']> = {}
                if (typeof payload.status === 'string') {
                  recPatch.status = payload.status as RecordingStatus
                  recPatch.error_code =
                    typeof payload.error_code === 'string' ? payload.error_code : null
                }
                setSnapshot(prev =>
                  mergeSnapshot(
                    prev,
                    {
                      ...(prev?.record ?? {
                        id: recordingId ?? '', status: 'queued' as const, error_code: null,
                        size_bytes: 0, created_at: '', recorded_at: '',
                      }),
                      ...recPatch,
                    },
                    {
                      sequence: env.sequence,
                      stage,
                      at: env.occurred_at,
                      attempt: typeof payload.attempt === 'number' ? payload.attempt : 0,
                    },
                  ),
                )
              } catch {
                /* malformed frame */
              }
            },
            onError: err => {
              if (!terminal(snapshotRef.current?.record.status ?? '')) {
                setLastError(err.code)
              }
            },
            onClose: () => resolve(),
          })
        })
        await ended
        handle = null
        if (stopped) return
        if (terminal(snapshotRef.current?.record.status ?? '')) return
        await delay(500)
      }
    }
    void loop()

    return () => {
      stopped = true
      handle?.abort()
    }
  }, [recordingId, enabled, revision])

  const cancel = useCallback(async () => {
    const s = snapshotRef.current
    if (s) await cancelRef.current(s.run_id).catch(() => {})
  }, [])
  const retry = useCallback(async () => {
    const s = snapshotRef.current
    if (s) await retryRef.current(s.run_id).catch(() => {})
  }, [])

  return { snapshot, connection, lastError, cancel, retry }
}
