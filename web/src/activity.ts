import {useCallback, useEffect, useRef, useState} from 'react'
import {sseEvents, v2, type AgentEvent, type Recording} from './api'

export {v2}

export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'offline'
export type Activity = {
    record: Recording; run_id: string; generation: number; sequence: number; cancel_requested: boolean;
    events: { sequence: number; stage: string; at: string; attempt: number }[]
}
export const stageName: Record<string, string> = {
    queued: 'Запись в очереди', starting: 'Запуск обработки', downloading: 'Получаем аудио',
    normalizing: 'Подготавливаем звук', transcribing: 'Распознаём речь', diarizing: 'Разделяем голоса',
    extracting: 'Выделяем решения и поручения', embedding: 'Готовим поиск',
    structuring_protocol: 'Формируем протокол по стенограмме', saving: 'Сохраняем результат',
    retrying: 'Ожидание новой попытки', cancel_requested: 'Запрошена остановка', cancelled: 'Остановлено',
    failed: 'Обработка не удалась', ready: 'Результат готов',
}
export const terminal = (state: string) => ['ready', 'cancelled', 'failed', 'upload_failed'].includes(state)

export function mergeSnapshot(previous: Activity | undefined, fresh: Activity): Activity {
    if (!previous || fresh.record.id !== previous.record.id) return fresh
    if (fresh.generation < previous.generation) return previous
    if (fresh.generation > previous.generation) return fresh
    if (fresh.run_id !== previous.run_id || fresh.sequence < previous.sequence) return previous
    if (terminal(previous.record.status) && !terminal(fresh.record.status)) return previous
    return fresh
}

export function describe(a?: Activity) {
    if (!a) return 'Запрашиваем состояние'
    const s = a.record.status
    if (s === 'ready') return 'Результат готов'
    if (s === 'failed' || s === 'upload_failed') return 'Обработка не удалась'
    if (s === 'cancelled') return 'Обработка остановлена'
    if (a.cancel_requested) return 'Останавливаем после текущего этапа'
    const latest = a.events.at(-1)
    return latest ? (stageName[latest.stage] ?? 'Получено обновление') : 'Запись принята в очередь'
}

export const makeId = () => {
    const b = crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// The pipeline stage order as the backend actually runs it (spec §12).
// 'diarizing' is optional (server config): the timeline shows it only when
// it has been observed, never as an assumed step.
export const STAGE_ORDER = ['queued', 'starting', 'downloading', 'normalizing', 'transcribing', 'diarizing', 'extracting', 'embedding', 'structuring_protocol', 'saving'] as const

/**
 * Coherent owner-scoped processing state with real-time updates.
 *
 * Realtime strategy (spec §15): the durable SSE log
 * (`GET /api/v2/activity/{id}/events`) is the primary channel — the server
 * replays the event log, the client deduplicates by (run_id, sequence) and
 * reconnects after breaks. The 1.7s polling GET stays as a backstop so a
 * dead stream never freezes the UI; a lost connection is NOT treated as a
 * backend stop — the last known state is preserved and re-synced.
 * All timers and outstanding requests are scoped to the selection.
 */
export function useActivity(id: string | undefined, token: string, active: boolean) {
    const [snapshot, setSnapshot] = useState<Activity>()
    const [connection, setConnection] = useState<Connection>('connecting')
    const [lastSeen, setLastSeen] = useState<number>()
    const [notice, setNotice] = useState('')
    const [pending, setPending] = useState<null | 'cancel' | 'retry'>(null)
    const [revision, bump] = useState(0)
    const command = useRef<AbortController | undefined>(undefined)
    const retryKey = useRef<{ base: string; id: string } | undefined>(undefined)
    const fresh = useRef<Activity | undefined>(undefined)
    const refresh = useCallback(() => bump(n => n + 1), [])
    const accept = useCallback((a: Activity) => {
        fresh.current = mergeSnapshot(fresh.current, a)
        setSnapshot(fresh.current)
        setLastSeen(Date.now())
        setConnection(navigator.onLine ? 'connected' : 'offline')
    }, [])

    useEffect(() => {
        fresh.current = undefined;
        setSnapshot(undefined);
        setLastSeen(undefined)
        setConnection('connecting');
        setPending(null);
        setNotice('');
        retryKey.current = undefined
        return () => {
            command.current?.abort();
            command.current = undefined
        }
    }, [id, token])

    // Polling backstop (kept by design until the realtime API is the sole
    // channel; deduplication makes double updates a no-op).
    useEffect(() => {
        if (!id || !active) return
        const abort = new AbortController()
        let loading = false

        async function sync() {
            if (abort.signal.aborted || loading || document.hidden) return
            if (!navigator.onLine) {
                setConnection('offline');
                return
            }
            loading = true
            try {
                const a = await v2<Activity>(token, `/activity/${id}`, {signal: abort.signal})
                if (!abort.signal.aborted && a.record.id === id) accept(a)
            } catch (e) {
                if (!abort.signal.aborted) {
                    if (e instanceof Error && e.message === 'HTTP 404') {
                        fresh.current = undefined;
                        setSnapshot(undefined);
                        setConnection('connected');
                        setNotice('Запись больше недоступна.')
                    } else setConnection(navigator.onLine ? 'reconnecting' : 'offline')
                }
            } finally {
                loading = false
            }
        }

        const offline = () => setConnection('offline')
        void sync()
        const timer = window.setInterval(() => {
            if (!terminal(fresh.current?.record.status ?? '')) void sync()
        }, 1700)
        document.addEventListener('visibilitychange', sync)
        window.addEventListener('online', sync);
        window.addEventListener('offline', offline)
        return () => {
            abort.abort();
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', sync)
            window.removeEventListener('online', sync);
            window.removeEventListener('offline', offline)
        }
    }, [id, token, active, revision, accept])

    // Primary realtime channel: the durable SSE log.
    useEffect(() => {
        if (!id || !active) return
        let closed = false
        let controller: AbortController | null = null
        let reconnect: number | null = null

        async function open() {
            if (closed) return
            controller = new AbortController()
            try {
                const res = await fetch(`/api/v2/activity/${id}/events`, {
                    headers: {Authorization: `Bearer ${token}`, Accept: 'text/event-stream'},
                    signal: controller.signal,
                    cache: 'no-store',
                })
                if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
                for await (const {event, data} of sseEvents(res)) {
                    if (closed) break
                    if (event === 'gone') {
                        fresh.current = undefined;
                        setSnapshot(undefined);
                        setConnection('connected');
                        setNotice('Запись больше недоступна.')
                        return
                    }
                    if (event !== 'activity') continue
                    const env = data as AgentEvent
                    if (!env || typeof env !== 'object' || env.resource_id !== id) continue
                    const cur = fresh.current
                    if (cur && env.run_id !== cur.run_id) continue // stale generation
                    const payload = env.payload as {
                        stage?: string;
                        attempt?: number;
                        status?: string;
                        error_code?: string | null
                    }
                    if (payload?.stage) {
                        // Event dedup: append only if newer than the log we already hold.
                        const maxSeq = cur?.events.reduce((m, e) => Math.max(m, e.sequence), 0) ?? 0
                        if (env.sequence > maxSeq) {
                            const next: Activity = {
                                ...cur!,
                                sequence: Math.max(cur!.sequence, env.sequence),
                                events: [...cur!.events, {
                                    sequence: env.sequence,
                                    stage: payload.stage,
                                    at: env.occurred_at,
                                    attempt: payload.attempt ?? 0
                                }],
                            }
                            fresh.current = mergeSnapshot(fresh.current, next)
                            setSnapshot(fresh.current)
                        }
                    } else if (payload?.status) {
                        // Terminal envelope: the full record state comes from a fresh GET.
                        setConnection(navigator.onLine ? 'connected' : 'offline')
                        void refreshNow()
                    }
                }
            } catch (e) {
                if (!closed && !(e instanceof Error && e.name === 'AbortError')) {
                    // A broken stream is a transport event, not a backend stop.
                    setConnection(navigator.onLine ? 'reconnecting' : 'offline')
                }
            } finally {
                controller = null
                if (!closed && !terminal(fresh.current?.record.status ?? '')) {
                    reconnect = window.setTimeout(open, 1500)
                }
            }
        }

        async function refreshNow() {
            try {
                const a = await v2<Activity>(token, `/activity/${id}`)
                if (!closed && a.record.id === id) accept(a)
            } catch { /* the polling backstop covers this */
            }
        }

        void open()
        return () => {
            closed = true
            controller?.abort()
            if (reconnect) window.clearTimeout(reconnect)
        }
    }, [id, token, active, accept, refresh])

    async function act(action: 'cancel' | 'retry') {
        const previous = fresh.current
        if (!id || !previous || previous.record.id !== id || command.current) return
        const controller = new AbortController();
        command.current = controller
        setPending(action);
        setNotice('')
        if (action === 'retry' && retryKey.current?.base !== previous.run_id)
            retryKey.current = {base: previous.run_id, id: makeId()}
        try {
            const next = await v2<Activity>(token, `/activity/${id}/${action}`, {
                method: 'POST', signal: controller.signal, headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({run_id: previous.run_id, ...(action === 'retry' ? {command_id: retryKey.current!.id} : {})}),
            })
            if (!controller.signal.aborted && next.record.id === id) accept(next)
        } catch (e) {
            if (!controller.signal.aborted) {
                setNotice(e instanceof Error && e.message === 'HTTP 409'
                    ? 'Состояние уже изменилось. Сверяем фактический исход.'
                    : 'Ответ на команду не получен. Сверяем состояние с сервером.')
                refresh()
            }
        } finally {
            if (command.current === controller) {
                command.current = undefined;
                setPending(null)
            }
        }
    }

    return {
        snapshot: snapshot?.record.id === id ? snapshot : undefined,
        connection,
        lastSeen,
        notice,
        pending,
        refresh,
        act
    }
}
