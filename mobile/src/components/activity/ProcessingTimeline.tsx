// ProcessingTimeline — дословный порт web/src/motion/processing.tsx.
//
// Стейки строятся из НАБЛЮДЁННЫХ событий пайплайна (durable activity log
// с реальными timestamp и номерами попыток) + известного downstream-порядка.
// Опциональные стейджи (diarizing) появляются только если реально
// наблюдались. Никаких процентов нигде: live-шаг показывает мягкий
// индикатор, только определённые значения (список стадий, elapsed, журнал).

import React, { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { Icon } from '../ui/Icon'
import { OLText } from '../ui/primitives'
import { STAGE_ORDER, stageName, terminal } from '../../services/activity'
import type { ActivitySnapshot } from '../../services/api/types'
import { SPEED } from '../../theme/tokens'
import { useTheme } from '../../theme/ThemeProvider'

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
  transcribing: 'Распознавание речи на GPU-сервере',
  diarizing: 'Разделяем голоса участников',
  extracting: 'Находим решения и договорённости',
  embedding: 'Индексируем для поиска',
  saving: 'Финальная сборка',
}

const STAGE_DONE_TITLE: Record<string, string> = {
  queued: 'Аудио получено',
  starting: 'Запуск обработки',
  downloading: 'Аудио получено',
  normalizing: 'Аудио подготовлено',
  transcribing: 'Речь распознана',
  diarizing: 'Участники определены',
  extracting: 'Разговор проанализирован',
  embedding: 'Память обновлена',
  saving: 'Результат готов',
}

function diffSec(a: string, b: string): number {
  const d = (new Date(b).getTime() - new Date(a).getTime()) / 1000
  return Number.isFinite(d) ? Math.max(0, Math.round(d)) : 0
}

export function buildTimeline(a: ActivitySnapshot): Timeline {
  const s = a.record.status
  const events = a.events
  const steps: TimelineStep[] = []

  if (terminal(s)) {
    const ok = s === 'ready'
    for (const e of events) {
      steps.push({
        stage: e.stage,
        title: ok ? (STAGE_DONE_TITLE[e.stage] ?? stageName[e.stage] ?? e.stage) : (stageName[e.stage] ?? e.stage),
        description: STAGE_META[e.stage] ?? '',
        status: e.stage === 'failed' ? 'failed' : e.stage === 'cancelled' ? 'cancelled' : 'succeeded',
        at: e.at,
        attempt: e.attempt,
        detail: e.stage === 'failed' ? (a.record.error_code ?? undefined) : undefined,
      })
    }
    for (let i = 0; i < steps.length - 1; i++) {
      steps[i].durationSec = diffSec(steps[i].at ?? '', steps[i + 1].at ?? '')
    }
    const overall: StageStatus = ok ? 'succeeded' : s === 'cancelled' ? 'cancelled' : 'failed'
    return {
      steps,
      current: null,
      overall,
      error: ok ? null : a.record.error_code ?? (s === 'cancelled' ? 'Остановлено пользователем' : 'Обработка не удалась'),
      startedAt: events[0]?.at,
    }
  }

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

  const seen = new Set(events.map(e => e.stage))
  const lastStage = events.length ? events[events.length - 1].stage : null
  const lastIdx = lastStage ? (STAGE_ORDER as readonly string[]).indexOf(lastStage) : -1
  for (const stage of STAGE_ORDER) {
    const idx = (STAGE_ORDER as readonly string[]).indexOf(stage)
    if (idx <= lastIdx || seen.has(stage)) continue
    if (stage === 'diarizing' && !seen.has('diarizing')) continue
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

// ---------- visual bits ----------

function PulseDot({ color }: { color: string }) {
  const scale = useSharedValue(1)
  useEffect(() => {
    scale.value = withRepeat(
      withSequence(
        withTiming(0.6, { duration: SPEED.medium, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: SPEED.medium, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
    )
  }, [scale])
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Animated.View
      style={[anim, { width: 7, height: 7, borderRadius: 4, backgroundColor: color }]}
      aria-hidden
    />
  )
}

function StepIcon({ status, c }: { status: StageStatus; c: ReturnType<typeof useTheme>['c'] }) {
  if (status === 'succeeded')
    return (
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="check" size={11} color={c.ink} />
      </View>
    )
  if (status === 'running')
    return (
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <PulseDot color={c.ink} />
      </View>
    )
  if (status === 'failed')
    return (
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="close" size={11} color={c.danger} />
      </View>
    )
  if (status === 'cancelled')
    return (
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="pause" size={10} color={c.faint} />
      </View>
    )
  return <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: c.border }} />
}

function fmtElapsed(iso?: string, live = true): string {
  if (!iso) return ''
  const base = new Date(iso).getTime()
  if (!Number.isFinite(base)) return ''
  const sec = Math.max(0, Math.round((Date.now() - base) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}` + (live && m < 60 ? '' : '')
}

/** Ticks once a second only while a timeline is live (web useNow). */
function useNow(active: boolean): number {
  const [t, setT] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setT(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return t
}

// ---------- component ----------

interface ProcessingTimelineProps {
  activity: ActivitySnapshot
  variant?: 'compact' | 'detailed'
  actions?: React.ReactNode
}

export function ProcessingTimeline({ activity, variant = 'detailed', actions }: ProcessingTimelineProps) {
  const { c } = useTheme()
  const [logOpen, setLogOpen] = useState(false)
  const tl = buildTimeline(activity)
  const live = tl.overall === 'running'
  useNow(live)

  if (variant === 'compact') {
    const label =
      tl.overall === 'succeeded'
        ? 'Результат готов'
        : tl.overall === 'failed'
          ? 'Обработка не удалась'
          : tl.overall === 'cancelled'
            ? 'Остановлено'
            : tl.current?.title ?? 'Обработка'
    return (
      <View role="status" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <StepIcon status={tl.overall === 'running' ? 'running' : tl.overall} c={c} />
        <OLText variant="subStrong" color={c.ink}>
          {label}
        </OLText>
      </View>
    )
  }

  const elapsed = tl.startedAt ? fmtElapsed(tl.startedAt, live) : ''

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <OLText variant="heading" color={c.ink}>
            {tl.overall === 'succeeded'
              ? 'Результат готов'
              : tl.overall === 'failed'
                ? 'Обработка не удалась'
                : tl.overall === 'cancelled'
                  ? 'Обработка остановлена'
                  : 'Обработка разговора'}
          </OLText>
          <OLText variant="caption" color={c.muted}>
            {tl.current ? tl.current.description : tl.overall === 'succeeded' ? 'Все этапы завершены' : ''}
            {elapsed ? ` · ${elapsed}` : ''}
          </OLText>
        </View>
        {tl.overall === 'running' ? <PulseDot color={c.ink} /> : null}
        {tl.overall === 'failed' && activity.record.error_code ? (
          <OLText variant="metaMono" color={c.danger}>
            {activity.record.error_code}
          </OLText>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        {tl.steps.map((st, i) => (
          <View key={st.stage + i} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, opacity: st.status === 'pending' ? 0.45 : 1 }}>
            <View style={{ marginTop: 1 }}>
              <StepIcon status={st.status} c={c} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <OLText variant="subStrong" color={st.status === 'pending' ? c.faint : c.ink} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {st.title}
                </OLText>
                {st.attempt != null && st.attempt > 1 ? (
                  <OLText variant="meta" color={c.faint} style={{ backgroundColor: c.fill, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 }}>
                    попытка {st.attempt}
                  </OLText>
                ) : null}
              </View>
              <OLText variant="caption" color={c.faint}>
                {st.at ? new Date(st.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''}
                {st.durationSec != null ? ` · ${st.durationSec} с` : ''}
                {st.detail && st.status === 'failed' ? ` · ${st.detail}` : ''}
              </OLText>
            </View>
          </View>
        ))}
      </View>

      {actions ? <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{actions}</View> : null}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: logOpen }}
        onPress={() => setLogOpen(v => !v)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.6 : 1 })}
      >
        <OLText variant="caption" color={c.muted}>
          Журнал событий · {activity.events.length}
        </OLText>
        <Icon name="right" size={12} color={c.faint} style={{ transform: [{ rotate: logOpen ? '90deg' : '0deg' }] }} />
      </Pressable>
      {logOpen ? (
        <View style={{ gap: 6 }}>
          {activity.events.length === 0 ? (
            <OLText variant="caption" color={c.faint}>
              Событий пока нет.
            </OLText>
          ) : null}
          {[...activity.events]
            .sort((x, y) => x.sequence - y.sequence)
            .map(e => (
              <View key={e.sequence} style={{ flexDirection: 'row', gap: 8 }}>
                <OLText variant="metaMono" color={c.faint}>
                  {new Date(e.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </OLText>
                <OLText variant="caption" color={c.muted} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {stageName[e.stage] ?? e.stage}
                </OLText>
                <OLText variant="caption" color={c.faint}>
                  #{e.sequence}
                  {e.attempt > 0 ? ` · попытка ${e.attempt}` : ''}
                </OLText>
              </View>
            ))}
        </View>
      ) : null}
    </View>
  )
}
