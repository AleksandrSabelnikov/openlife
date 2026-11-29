import { useCallback, useEffect, useRef, useState } from 'react'
import { v2, type Recording } from './api'

export { v2 }

export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'offline'
export type Activity = {
  record: Recording; run_id: string; generation: number; sequence: number; cancel_requested: boolean;
  events: { sequence: number; stage: string; at: string; attempt: number }[]
}
export const stageName: Record<string, string> = {
  queued: 'Запись в очереди', starting: 'Запуск обработки', downloading: 'Получаем аудио',
  normalizing: 'Подготавливаем звук', transcribing: 'Распознаём речь', diarizing: 'Разделяем голоса',
  extracting: 'Извлекаем наблюдения', embedding: 'Индексируем память', saving: 'Сохраняем результат',
  retrying: 'Ожидание новой попытки', cancel_requested: 'Запрошена остановка', cancelled: 'Остановлено',
  failed: 'Обработка не удалась', ready: 'Результат готов',
}
export const terminal = (state: string) => ['ready','cancelled','failed','upload_failed'].includes(state)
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
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`
}

/** Poll one coherent owner-scoped snapshot. All timers and outstanding requests are scoped to the selection. */
export function useActivity(id: string | undefined, token: string, active: boolean) {
  const [snapshot, setSnapshot] = useState<Activity>()
  const [connection, setConnection] = useState<Connection>('connecting')
  const [lastSeen, setLastSeen] = useState<number>()
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<null | 'cancel' | 'retry'>(null)
  const [revision, bump] = useState(0)
  const command = useRef<AbortController | undefined>(undefined)
  const retryKey = useRef<{ base:string; id:string } | undefined>(undefined)
  const fresh = useRef<Activity | undefined>(undefined)
  const refresh = useCallback(() => bump(n => n + 1), [])
  const accept = useCallback((a: Activity) => {
    fresh.current = mergeSnapshot(fresh.current, a)
    setSnapshot(fresh.current)
    setLastSeen(Date.now())
    setConnection(navigator.onLine ? 'connected' : 'offline')
  }, [])

  useEffect(() => {
    fresh.current = undefined; setSnapshot(undefined); setLastSeen(undefined)
    setConnection('connecting'); setPending(null); setNotice(''); retryKey.current = undefined
    return () => { command.current?.abort(); command.current = undefined }
  }, [id, token])

  useEffect(() => {
    if (!id || !active) return
    const abort = new AbortController()
    let loading = false
    async function sync() {
      if (abort.signal.aborted || loading || document.hidden) return
      if (!navigator.onLine) { setConnection('offline'); return }
      loading = true
      try {
        const a = await v2<Activity>(token, `/activity/${id}`, { signal: abort.signal })
        if (!abort.signal.aborted && a.record.id === id) accept(a)
      } catch (e) {
        if (!abort.signal.aborted) {
          if (e instanceof Error && e.message === 'HTTP 404') {
            fresh.current = undefined; setSnapshot(undefined); setConnection('connected'); setNotice('Запись больше недоступна.')
          } else setConnection(navigator.onLine ? 'reconnecting' : 'offline')
        }
      } finally { loading = false }
    }
    const offline = () => setConnection('offline')
    void sync()
    const timer = window.setInterval(() => { if (!terminal(fresh.current?.record.status ?? '')) void sync() }, 1700)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync); window.addEventListener('offline', offline)
    return () => {
      abort.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync); window.removeEventListener('offline', offline)
    }
  }, [id, token, active, revision, accept])

  async function act(action:'cancel' | 'retry') {
    const previous = fresh.current
    if (!id || !previous || previous.record.id !== id || command.current) return
    const controller = new AbortController(); command.current = controller
    setPending(action); setNotice('')
    if (action === 'retry' && retryKey.current?.base !== previous.run_id)
      retryKey.current = {base: previous.run_id, id: makeId()}
    try {
      const next = await v2<Activity>(token, `/activity/${id}/${action}`, {
        method: 'POST', signal: controller.signal, headers: {'Content-Type':'application/json'},
        body: JSON.stringify({run_id: previous.run_id, ...(action === 'retry' ? {command_id: retryKey.current!.id} : {})}),
      })
      if (!controller.signal.aborted && next.record.id === id) accept(next)
    } catch (e) {
      if (!controller.signal.aborted) {
        setNotice(e instanceof Error && e.message==='HTTP 409'
          ? 'Состояние уже изменилось. Сверяем фактический исход.'
          : 'Ответ на команду не получен. Сверяем состояние с сервером.')
        refresh()
      }
    } finally { if (command.current === controller) { command.current = undefined; setPending(null) } }
  }
  return {snapshot: snapshot?.record.id === id ? snapshot : undefined, connection, lastSeen, notice, pending, refresh, act}
}
