// Interactive Processing Timeline (spec §12/§13/§14).
//
// The stage list is built from the ACTUAL pipeline observation log (the
// durable activity events with real timestamps and attempt numbers) plus
// the known downstream order. Optional stages (diarization) appear only
// when they were actually observed — never as an assumed step.
//
// Progress honesty (spec §14): there is no percentage anywhere. Running
// steps show a soft activity indicator; only determinate values that exist
// (stage count, elapsed time, event log) are shown. Completed stages are
// not compute progress.
import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { STAGE_ORDER, stageName, terminal, type Activity } from '../activity'
import { Icon } from '../icons'
import { AudioPulseLoader } from './components'
import { ease, motionTokens } from './tokens'

export type StageStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled'

export type TimelineStep = {
  stage: string
  title: string
  description: string
  status: StageStatus
  at?: string
  durationSec?: number
  attempt?: number
  detail?: string
}

export type Timeline = {
  steps: TimelineStep[]
  current: TimelineStep | null
  overall: StageStatus
  error?: string | null
  startedAt?: string
}

const STAGE_META: Record<string, string> = {
  queued: 'Ожидаем свободный слот',
  starting: 'Разворачиваем пайплайн',
  downloading: 'Файл получен на сервер',
  normalizing: 'Нормализуем звук',
  transcribing: 'Распознаём речь',
  diarizing: 'Разделяем голоса участников',
  extracting: 'Находим решения и договорённости',
  embedding: 'Индексируем для поиска',
  structuring_protocol: 'Формируем протокол по стенограмме',
  saving: 'Финальная сборка',
}
// What the user sees when the stage has completed (spec §16: progressive
// results — the label names the result that just became available).
const STAGE_DONE_TITLE: Record<string, string> = {
  queued: 'Аудио получено',
  starting: 'Запуск обработки',
  downloading: 'Аудио получено',
  normalizing: 'Аудио подготовлено',
  transcribing: 'Речь распознана',
  diarizing: 'Участники определены',
  extracting: 'Разговор проанализирован',
  embedding: 'Память обновлена',
  structuring_protocol: 'Формирование протокола завершено',
  saving: 'Результат готов',
}

function diffSec(a: string, b: string): number {
  const d = (new Date(b).getTime() - new Date(a).getTime()) / 1000
  return Number.isFinite(d) ? Math.max(0, Math.round(d)) : 0
}

export function buildTimeline(a: Activity): Timeline {
  const s = a.record.status
  const events = a.events
  const steps: TimelineStep[] = []

  if (terminal(s)) {
    const ok = s === 'ready'
    for (const e of events) {
      steps.push({
        stage: e.stage,
        title: ok ? (STAGE_DONE_TITLE[e.stage] ?? stageName[e.stage] ?? e.stage) : stageName[e.stage] ?? e.stage,
        description: STAGE_META[e.stage] ?? '',
        status: e.stage === 'failed' ? 'failed' : e.stage === 'cancelled' ? 'cancelled' : 'succeeded',
        at: e.at,
        attempt: e.attempt,
        detail: e.stage === 'failed' ? (a.record.error_code ?? undefined) : undefined,
      })
    }
    // Fill durations from the real event gaps.
    for (let i = 0; i < steps.length - 1; i++) {
      steps[i].durationSec = diffSec(steps[i].at ?? '', steps[i + 1].at ?? '')
    }
    const overall: StageStatus = ok ? 'succeeded' : s === 'cancelled' ? 'cancelled' : 'failed'
    return {
      steps,
      current: null,
      overall,
      error: ok ? null : (a.record.error_code ?? (s === 'cancelled' ? 'Остановлено пользователем' : 'Обработка не удалась')),
      startedAt: events[0]?.at,
    }
  }

  // In progress: observed stages are real; the last one is running.
  events.forEach((e, i) => {
    const isLast = i === events.length - 1
    steps.push({
      stage: e.stage,
      title: isLast ? (stageName[e.stage] ?? e.stage) : (STAGE_DONE_TITLE[e.stage] ?? stageName[e.stage] ?? e.stage),
      description: STAGE_META[e.stage] ?? '',
      status: 'succeeded',
      at: e.at,
      attempt: e.attempt,
    })
  })
  if (steps.length > 0) {
    for (let i = 0; i < steps.length - 1; i++) {
      steps[i].durationSec = diffSec(steps[i].at ?? '', steps[i + 1].at ?? '')
    }
    steps[steps.length - 1].status = 'running'
    if (a.cancel_requested) steps[steps.length - 1].title = 'Останавливаем…'
  }

  // Expected downstream: the known order minus what ran. Diarization is
  // optional — it only appears if it was already observed in this run.
  const seen = new Set(events.map(e => e.stage))
  const lastStage = events.length ? events[events.length - 1].stage : null
  const lastIdx = lastStage ? STAGE_ORDER.indexOf(lastStage as typeof STAGE_ORDER[number]) : -1
  for (const stage of STAGE_ORDER) {
    const idx = STAGE_ORDER.indexOf(stage)
    if (idx <= lastIdx || seen.has(stage)) continue
    if (stage === 'diarizing' && !seen.has('diarizing')) continue
    if (stage === 'embedding') continue
    steps.push({ stage, title: stageName[stage] ?? stage, description: STAGE_META[stage] ?? '', status: 'pending' })
  }

  const current = steps.find(st => st.status === 'running') ?? null
  return {
    steps,
    current,
    overall: 'running',
    error: null,
    startedAt: events[0]?.at,
  }
}

function StepIcon({ status }: { status: StageStatus }) {
  if (status === 'succeeded') return <span className="tl-ico done"><Icon name="check" size={12} /></span>
  if (status === 'running') return <span className="tl-ico running"><i className="tl-dot" aria-hidden="true" /></span>
  if (status === 'failed') return <span className="tl-ico failed"><Icon name="close" size={12} /></span>
  if (status === 'cancelled') return <span className="tl-ico cancelled"><Icon name="pause" size={11} /></span>
  if (status === 'skipped') return <span className="tl-ico skipped"><i aria-hidden="true" /></span>
  return <span className="tl-ico pending"><i aria-hidden="true" /></span>
}

function fmtElapsed(iso?: string, live = true): string {
  if (!iso) return ''
  const base = new Date(iso).getTime()
  if (!Number.isFinite(base)) return ''
  const sec = Math.max(0, Math.round((Date.now() - base) / 1000))
  const m = Math.floor(sec / 60), s = sec % 60
  return (m ? `${m}:${String(s).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`) + (live && m < 60 ? '' : '')
}

// Ticks once a second only while a timeline is live (no timer when idle).
function useNow(active: boolean): number {
  const [t, setT] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setT(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return t
}

export function ProcessingTimeline({ activity, variant = 'expanded', actions }: {
  activity: Activity
  variant?: 'compact' | 'expanded' | 'detailed'
  actions?: ReactNode
}) {
  const tl = buildTimeline(activity)
  const live = tl.overall === 'running'
  useNow(live) // re-render each second for the elapsed time while live

  if (variant === 'compact') {
    const label = tl.overall === 'succeeded' ? 'Результат готов'
      : tl.overall === 'failed' ? 'Обработка не удалась'
      : tl.overall === 'cancelled' ? 'Остановлено'
      : (tl.current?.title ?? 'Обработка')
    return (
      <span className={'tl-compact tl-' + tl.overall} role="status">
        <StepIcon status={tl.overall === 'running' ? 'running' : tl.overall} />
        <span className="tl-compact-label">{label}</span>
      </span>
    )
  }

  const [logOpen, setLogOpen] = useState(false)
  const elapsed = tl.startedAt ? fmtElapsed(tl.startedAt, live) : ''

  return (
    <div className={'timeline tl-variant-' + variant + ' tl-overall-' + tl.overall}>
      <header className="timeline-head">
        <div>
          <h3>{tl.overall === 'succeeded' ? 'Результат готов'
            : tl.overall === 'failed' ? 'Обработка не удалась'
            : tl.overall === 'cancelled' ? 'Обработка остановлена'
            : 'Обработка разговора'}</h3>
          <p className="muted">
            {tl.current ? tl.current.description : tl.overall === 'succeeded' ? 'Все этапы завершены' : ''}
            {elapsed && <span className="tl-elapsed">· {elapsed}</span>}
          </p>
        </div>
        {tl.overall === 'running' && <AudioPulseLoader label="Идёт обработка" />}
        {tl.overall === 'failed' && activity.record.error_code && (
          <code className="tl-error">{activity.record.error_code}</code>
        )}
      </header>

      <ol className="timeline-list">
        {tl.steps.map((st, i) => (
          <motion.li
            key={st.stage + i}
            className={'timeline-step tl-step-' + st.status}
            initial={live && i === tl.steps.length - 1 ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: motionTokens.medium / 1000, ease: ease.out }}
          >
            <StepIcon status={st.status} />
            <div className="tl-step-main">
              <span className="tl-step-title">
                {st.title}
                {st.attempt != null && st.attempt > 1 && <span className="tl-attempt">попытка {st.attempt}</span>}
              </span>
              <span className="tl-step-sub">
                {st.at && new Date(st.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                {st.durationSec != null && <span> · {st.durationSec} с</span>}
                {st.detail && st.status === 'failed' && <span className="tl-step-err"> · {st.detail}</span>}
              </span>
            </div>
            {st.status === 'running' && <IndeterminateDot />}
          </motion.li>
        ))}
      </ol>

      {actions && <div className="timeline-actions">{actions}</div>}

      {variant === 'detailed' && (
        <>
          <button className="tl-log-toggle" onClick={() => setLogOpen(v => !v)}
            aria-expanded={logOpen} aria-controls="tl-log">
            Журнал событий · {activity.events.length}
            <Icon name="right" size={12} />
          </button>
          <AnimatePresence initial={false}>
            {logOpen && (
              <motion.div
                id="tl-log"
                className="tl-log"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: motionTokens.normal / 1000, ease: ease.inOut }}
              >
                <div className="tl-log-inner">
                  {activity.events.length === 0
                    ? <p className="muted">Событий пока нет.</p>
                    : activity.events.map(e => (
                      <p key={e.sequence} className="tl-log-row">
                        <time>{new Date(e.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
                        <span>{stageName[e.stage] ?? e.stage}</span>
                        <span className="faint">#{e.sequence}{e.attempt > 0 ? ` · попытка ${e.attempt}` : ''}</span>
                      </p>
                    ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  )
}

// Small soft activity mark for the running step (indeterminate by design).
function IndeterminateDot() {
  return <span className="tl-running" role="status" aria-label="Выполняется"><i /><i /><i /></span>
}

export { stageName }
