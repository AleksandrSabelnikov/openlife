// Сегодня / Главная (web features/today.tsx, spec §1 — дословные строки).
//
// Компактная шапка → аудио → обзор (или состояния загрузки и ошибки).
// Bento: Обзор (KPI 2×2, inverted) · Активность (30 дней, metric
// Аудио/Разговоры) · Память · Задачи из разговоров · Важные моменты ·
// Недавние разговоры · По времени суток (donut).

import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { v1, v2 } from '../../services/api/client'
import type { ConversationRow, Day, Insight, TaskView } from '../../services/api/types'
import { onRecorded } from '../../services/recorder'
import { ActivityChart, type DayStat } from '../../components/charts/ActivityChart'
import { TimeOfDayDonut, type TimeBucket } from '../../components/charts/TimeOfDayDonut'
import { ConversationCard } from '../../components/conversation/ConversationCard'
import { Icon, KIND_ICON, KIND_LABEL } from '../../components/ui/Icon'
import { Button, OLText, Skeleton } from '../../components/ui/primitives'
import { fmtDurH, fmtRelDate, localTimezone, todayIso } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

// ---------- web helpers (today.tsx, дословно) ----------

function daysAgo(n: number): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d
}

function buildSeries(convs: ConversationRow[], days: number): DayStat[] {
  const byDay = new Map<string, { audio: number; count: number }>()
  for (const c of convs) {
    const key = todayIso(new Date(c.recorded_at))
    const cur = byDay.get(key) ?? { audio: 0, count: 0 }
    cur.audio += c.duration_seconds ?? 0
    cur.count += 1
    byDay.set(key, cur)
  }
  const out: DayStat[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = daysAgo(i)
    const key = todayIso(d)
    const s = byDay.get(key) ?? { audio: 0, count: 0 }
    out.push({
      key,
      label: d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace(/\./g, ''),
      weekday: d.toLocaleDateString('ru-RU', { weekday: 'short' }),
      audio: s.audio,
      count: s.count,
    })
  }
  return out
}

function bucketOf(h: number): number {
  if (h >= 5 && h < 11) return 0
  if (h >= 11 && h < 17) return 1
  if (h >= 17 && h < 22) return 2
  return 3
}

const IMPORTANT_KINDS = new Set(['decision', 'agreement', 'deadline', 'open_question'])

function DeltaChip({ delta, unit = '' }: { delta: number | null; unit?: string }) {
  const { c } = useTheme()
  if (delta == null) return null
  const flat = delta === 0
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
        backgroundColor: flat ? c.fill : c.accentSoft,
      }}
    >
      {!flat ? (
        <Icon name={delta > 0 ? 'trend-up' : 'trend-down'} size={11} color={c.muted} />
      ) : null}
      <OLText variant="meta" color={c.muted}>
        {flat ? '±0' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}${unit}`}
      </OLText>
    </View>
  )
}

function Panel({
  title,
  note,
  onOpenAll,
  children,
  inverted = false,
}: {
  title: string
  note?: string
  onOpenAll?: () => void
  children: React.ReactNode
  inverted?: boolean
}) {
  const { c } = useTheme()
  return (
    <View
      accessibilityLabel={title}
      style={{
        backgroundColor: inverted ? c.surfaceInverted : c.surface,
        borderColor: c.borderSubtle,
        borderWidth: 1,
        borderRadius: 20,
        padding: 16,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <OLText variant="heading" color={inverted ? c.invertedInk : c.ink}>
          {title}
        </OLText>
        {note ? (
          <OLText variant="meta" color={inverted ? c.invertedInk : c.faint}>
            {note}
          </OLText>
        ) : null}
        {onOpenAll ? (
          <Pressable accessibilityRole="link" onPress={onOpenAll} hitSlop={6}>
            <OLText variant="caption" color={inverted ? c.invertedInk : c.muted}>
              Все →
            </OLText>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  )
}

// ---------- screen ----------

export default function OverviewScreen() {
  const router = useRouter()
  const { c } = useTheme()
  const [today, setToday] = useState<Day | undefined>()
  const [yesterday, setYesterday] = useState<Day | undefined>()
  const [convs, setConvs] = useState<ConversationRow[] | undefined>()
  const [prevConvs, setPrevConvs] = useState<ConversationRow[]>([])
  const [memories, setMemories] = useState<Insight[] | undefined>()
  const [tasks, setTasks] = useState<TaskView[] | undefined>()
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [metric, setMetric] = useState<'audio' | 'count'>('audio')

  useEffect(() => {
    let alive = true
    const tzv = localTimezone()
    const now = new Date()
    const since60 = daysAgo(60).toISOString()
    const since30 = daysAgo(30).toISOString()
    Promise.all([
      v2<Day>(`/day?date=${todayIso(now)}&tz=${encodeURIComponent(tzv)}`).then(d => {
        if (alive) setToday(d)
      }),
      v2<Day>(`/day?date=${todayIso(daysAgo(1))}&tz=${encodeURIComponent(tzv)}`)
        .then(d => {
          if (alive) setYesterday(d)
        })
        .catch(() => {
          /* yesterday is only for the delta chips */
        }),
      v2<ConversationRow[]>(
        `/conversations?since=${encodeURIComponent(since30)}&until=${encodeURIComponent(now.toISOString())}&limit=100`,
      ).then(d => {
        if (alive) setConvs(d)
      }),
      v2<ConversationRow[]>(
        `/conversations?since=${encodeURIComponent(since60)}&until=${encodeURIComponent(since30)}&limit=100`,
      )
        .then(d => {
          if (alive) setPrevConvs(d)
        })
        .catch(() => {
          /* previous period is only for the total delta */
        }),
      v2<Insight[]>('/memory?limit=12')
        .then(d => {
          if (alive) setMemories(d)
        })
        .catch(() => {
          /* the feed degrades to a placeholder */
        }),
      v1<TaskView[]>('/tasks?limit=20&offset=0')
        .then(d => {
          if (alive) setTasks(d)
        })
        .catch(() => {
          /* tasks feed degrades silently */
        }),
    ]).then(() => {
      if (alive) setErr('')
    }).catch(() => {
      if (alive) setErr('Не удалось открыть обзор. Проверьте соединение.')
    })
    return () => {
      alive = false
    }
  }, [ver])

  // A finished recording lands on the dashboard without a manual reload.
  useEffect(() => onRecorded(() => setVer(v => v + 1)), [])

  const series = useMemo(() => buildSeries(convs ?? [], 30), [convs])
  const totalAudio = series.reduce((s, d) => s + d.audio, 0)
  const totalCount = series.reduce((s, d) => s + d.count, 0)
  const prevAudio = prevConvs.reduce((s, cv) => s + (cv.duration_seconds ?? 0), 0)
  const prevCount = prevConvs.length

  const convById = useMemo(() => new Map((convs ?? []).map(cv => [cv.id, cv])), [convs])
  const moments = useMemo(() => (memories ?? []).filter(m => IMPORTANT_KINDS.has(m.kind)), [memories])
  const activeTasks = useMemo(
    () =>
      (tasks ?? [])
        .filter(t => t.status != null && ['suggested', 'accepted', 'in_progress'].includes(t.status))
        .sort((a, b) => (a.status === 'suggested' ? -1 : 1) - (b.status === 'suggested' ? -1 : 1))
        .slice(0, 4),
    [tasks],
  )

  const dayBuckets = useMemo(() => {
    const b = [0, 0, 0, 0]
    for (const cv of today?.conversations ?? []) {
      const dur = cv.duration_seconds ?? 0
      if (dur > 0) b[bucketOf(new Date(cv.recorded_at).getHours())] += dur
    }
    return b
  }, [today])
  const timeBuckets: TimeBucket[] = [
    { key: 'morning', label: 'Утро', range: '5–11', seconds: dayBuckets[0] },
    { key: 'day', label: 'День', range: '11–17', seconds: dayBuckets[1] },
    { key: 'evening', label: 'Вечер', range: '17–22', seconds: dayBuckets[2] },
    { key: 'night', label: 'Ночь', range: '22–5', seconds: dayBuckets[3] },
  ]

  const loading = !today && !convs && !err
  const stats = today?.stats
  const dConvs = stats && yesterday ? stats.conversations - yesterday.stats.conversations : null
  const dAudioMin = stats && yesterday ? Math.round((stats.audio_seconds - yesterday.stats.audio_seconds) / 60) : null
  const dMoments = stats && yesterday ? stats.important_moments - yesterday.stats.important_moments : null

  const periodDelta = metric === 'audio' ? totalAudio - prevAudio : totalCount - prevCount
  const periodPct =
    metric === 'audio'
      ? prevAudio > 0
        ? Math.round(((totalAudio - prevAudio) / prevAudio) * 100)
        : null
      : prevCount > 0
        ? Math.round(((totalCount - prevCount) / prevCount) * 100)
        : null

  const momentDate = (m: Insight) => convById.get(m.source.recording_id)?.recorded_at ?? ''
  const recent = (convs ?? []).slice(0, 4)
  const firstRun = !loading && !err && (convs ?? []).length === 0 && (memories ?? []).length === 0

  async function quickTask(t: TaskView, status: 'accepted' | 'dismissed') {
    try {
      await v1<TaskView>(`/tasks/${t.id}`, { method: 'PATCH', body: { status } })
      setVer(v => v + 1)
    } catch {
      /* errors are visible on the tasks page (web parity) */
    }
  }

  const kpis: {
    icon: 'chat' | 'clock' | 'tasks' | 'flag'
    label: string
    value: string
    delta?: number | null
    unit?: string
    sub?: string
  }[] = stats
    ? [
        { icon: 'chat', label: 'Разговоры', value: String(stats.conversations ?? '0'), delta: dConvs, sub: 'vs вчера' },
        { icon: 'clock', label: 'Аудио', value: fmtDurH(stats.audio_seconds ?? 0), delta: dAudioMin, unit: ' мин', sub: 'vs вчера' },
        { icon: 'tasks', label: 'Подтверждено задач', value: String(stats.tasks_confirmed ?? '0'), sub: `из ${stats.tasks_suggested ?? 0} предложенных` },
        { icon: 'flag', label: 'Важные моменты', value: String(stats.important_moments ?? '0'), delta: dMoments, sub: 'vs вчера' },
      ]
    : []

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 22, gap: 18 }} showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <OLText variant="display">Обзор</OLText>
          <Button variant="ghost" onPress={() => router.dismissTo('/today')}>Закрыть</Button>
        </View>

        {firstRun ? <OLText color={c.muted}>За последние 30 дней разговоров нет.</OLText> : null}

        {err ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
            <OLText variant="body" color={c.danger} style={{ flex: 1 }}>
              {err}
            </OLText>
            <Button variant="ghost" onPress={() => setVer(v => v + 1)}>
              Повторить
            </Button>
          </View>
        ) : null}

        {loading ? (
          <View style={{ gap: 12 }} accessibilityLabel="Загружаем обзор" accessibilityLiveRegion="polite">
            {[0, 1].map(row => (
              <View key={row} style={{ flexDirection: 'row', gap: 8 }}>
                {[0, 1].map(col => (
                  <View key={col} style={{ flex: 1 }}>
                    <Skeleton width="100%" height={84} radius={14} />
                  </View>
                ))}
              </View>
            ))}
            <Skeleton width="100%" height={200} radius={20} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Skeleton width="48%" height={120} radius={20} />
              <Skeleton width="48%" height={120} radius={20} />
            </View>
          </View>
        ) : null}

        {!loading && !firstRun && (today || convs) && (
          <View style={{ gap: 12 }}>
            {/* Row 1: overview (inverted) */}
            {stats ? (
              <Panel title="Обзор" note="сегодня" onOpenAll={() => router.push('/conversations')} inverted>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {kpis.map(k => (
                    <View key={k.label} style={{ width: '47%', backgroundColor: c.surface, borderRadius: 14, padding: 12, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Icon name={k.icon} size={14} color={c.invertedInk} />
                        <OLText variant="caption" color={c.muted} numberOfLines={1}>
                          {k.label}
                        </OLText>
                      </View>
                      <OLText variant="display" color={c.ink} numberOfLines={1} style={{ fontSize: 24, lineHeight: 30 }}>
                        {k.value}
                      </OLText>
                      {k.sub ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <DeltaChip delta={k.delta ?? null} unit={k.unit ?? ''} />
                          <OLText variant="meta" color={c.faint}>
                            {k.sub}
                          </OLText>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
                <Pressable accessibilityRole="link" onPress={() => router.push('/conversations')} hitSlop={6}>
                  <OLText variant="caption" color={c.invertedInk}>
                    Разговоры →
                  </OLText>
                </Pressable>
              </Panel>
            ) : null}

            {/* Activity (30 days) */}
            <Panel title="Активность">
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {(['audio', 'count'] as const).map(m => (
                  <Pressable
                    key={m}
                    accessibilityRole="button"
                    accessibilityState={{ selected: metric === m }}
                    onPress={() => setMetric(m)}
                    style={({ pressed }) => ({
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 999,
                      backgroundColor: metric === m ? c.fill : 'transparent',
                      borderWidth: 1,
                      borderColor: c.borderSubtle,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <OLText variant="caption" color={metric === m ? c.ink : c.muted}>
                      {m === 'audio' ? 'Аудио' : 'Разговоры'}
                    </OLText>
                  </Pressable>
                ))}
              </View>
              <ActivityChart data={series} metric={metric} height={170} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.ink }} />
                <OLText variant="caption" color={c.muted}>
                  {metric === 'audio' ? 'Аудио, минут' : 'Разговоров в день'} · 30 дней
                </OLText>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <OLText variant="caption" color={c.muted}>
                  Итого:
                </OLText>
                <OLText variant="subStrong" color={c.ink}>
                  {metric === 'audio' ? fmtDurH(totalAudio) : String(totalCount)}
                </OLText>
                {periodPct != null && periodDelta !== 0 ? (
                  <DeltaChip delta={periodPct} unit="%" />
                ) : null}
                {periodPct != null && periodDelta !== 0 ? (
                  <OLText variant="meta" color={c.faint}>
                    vs прошлый период
                  </OLText>
                ) : null}
              </View>
            </Panel>

            {/* Memory */}
            <Panel title="Память" onOpenAll={() => router.push('/memory')}>
              {(memories ?? []).length === 0 ? (
                <OLText variant="body" color={c.faint}>
                  Записи появятся после первого разговора.
                </OLText>
              ) : (
                <View style={{ gap: 10 }}>
                  {(memories ?? []).slice(0, 5).map(m => (
                    <View key={m.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                      <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center', marginTop: 2 }}>
                        <Icon name="memory" size={14} color={c.muted} />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <OLText variant="sub" color={c.ink} numberOfLines={2}>
                          {m.value}
                        </OLText>
                        <OLText variant="caption" color={c.faint} numberOfLines={1}>
                          {KIND_LABEL[m.kind] ?? 'Наблюдение'}
                          {momentDate(m) ? ` · ${fmtRelDate(momentDate(m))}` : ''}
                        </OLText>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 2 }}>
                        <Icon name={KIND_ICON[m.kind] ?? 'memory'} size={12} color={c.muted} />
                        <OLText variant="meta" color={c.muted}>
                          {KIND_LABEL[m.kind] ?? 'Набл.'}
                        </OLText>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </Panel>

            {/* Tasks from conversations */}
            <Panel title="Задачи из разговоров" onOpenAll={() => router.push('/tasks')}>
              {activeTasks.length === 0 ? (
                <OLText variant="body" color={c.faint}>
                  Предложения появятся, когда в разговоре обсудят действия.
                </OLText>
              ) : (
                <View style={{ gap: 10 }}>
                  {activeTasks.map(t => (
                    <View key={t.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <OLText variant="sub" color={c.ink} numberOfLines={2}>
                          {t.description}
                        </OLText>
                        <OLText variant="caption" color={c.faint} numberOfLines={1}>
                          {t.source
                            ? (convById.get(t.source.recording_id)?.title ?? 'из записи')
                            : 'своя задача'}
                          {t.deadline ? ` · до ${t.deadline}` : ''}
                        </OLText>
                      </View>
                      {t.status === 'suggested' ? (
                        <View style={{ flexDirection: 'row', gap: 2, marginTop: 2 }}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Принять задачу"
                            hitSlop={6}
                            onPress={() => void quickTask(t, 'accepted')}
                            style={({ pressed }) => ({
                              width: 28,
                              height: 28,
                              borderRadius: 14,
                              backgroundColor: c.fill,
                              alignItems: 'center',
                              justifyContent: 'center',
                              opacity: pressed ? 0.6 : 1,
                            })}
                          >
                            <Icon name="check" size={14} color={c.ink} />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Отклонить задачу"
                            hitSlop={6}
                            onPress={() => void quickTask(t, 'dismissed')}
                            style={({ pressed }) => ({
                              width: 28,
                              height: 28,
                              borderRadius: 14,
                              backgroundColor: c.fill,
                              alignItems: 'center',
                              justifyContent: 'center',
                              opacity: pressed ? 0.6 : 1,
                            })}
                          >
                            <Icon name="close" size={14} color={c.danger} />
                          </Pressable>
                        </View>
                      ) : (
                        <View style={{ backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 2 }}>
                          <OLText variant="meta" color={c.muted}>
                            {t.status === 'accepted' ? 'Принято' : 'В работе'}
                          </OLText>
                        </View>
                      )}
                    </View>
                  ))}
                </View>
              )}
            </Panel>

            {/* Important moments */}
            <Panel title="Важные моменты" onOpenAll={() => router.push('/memory')}>
              {moments.length === 0 ? (
                <OLText variant="body" color={c.faint}>
                  Решения, договорённости, дедлайны и вопросы из разговоров.
                </OLText>
              ) : (
                <View style={{ gap: 10 }}>
                  {moments.slice(0, 5).map(m => (
                    <View key={m.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <OLText variant="sub" color={c.ink} numberOfLines={2}>
                          {m.value}
                        </OLText>
                        {momentDate(m) ? (
                          <OLText variant="caption" color={c.faint}>
                            {fmtRelDate(momentDate(m))}
                          </OLText>
                        ) : null}
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 2 }}>
                        <Icon name={KIND_ICON[m.kind] ?? 'memory'} size={12} color={c.muted} />
                        <OLText variant="meta" color={c.muted}>
                          {KIND_LABEL[m.kind] ?? 'Набл.'}
                        </OLText>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </Panel>

            {/* Recent conversations */}
            <Panel title="Недавние разговоры" note="30 дней" onOpenAll={() => router.push('/conversations')}>
              {recent.length === 0 ? (
                <OLText variant="body" color={c.faint}>
                  Запишите первый разговор — он появится здесь.
                </OLText>
              ) : (
                <View style={{ gap: 8 }}>
                  {recent.map(cv => (
                    <ConversationCard
                      key={cv.id}
                      c={cv}
                      onOpen={(id, tab) => router.push(tab ? `/conversation/${id}?tab=${tab}` : `/conversation/${id}`)}
                    />
                  ))}
                </View>
              )}
            </Panel>

            {/* Time of day */}
            <Panel title="По времени суток" note="сегодня">
              <TimeOfDayDonut buckets={timeBuckets} size={116} />
            </Panel>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}
