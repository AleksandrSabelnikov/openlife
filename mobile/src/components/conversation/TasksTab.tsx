// TasksTab (web features/detail.tsx TasksTab, spec §3 D) — задачи из
// разговора со сменой статуса + отмеченные моменты.
//
// Web <select> со статусами → мобильный BottomSheet-выбор (6 статусов,
// те же подписи). Остальное дословно.

import React, { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { v1 } from '../../services/api/client'
import type { TaskView } from '../../services/api/types'
import type { MarkRow } from './TranscriptTab'
import { Button, OLText } from '../ui/primitives'
import { BottomSheet } from '../ui/controls'
import { fmtClock } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

const STATES: Array<{ value: string; label: string }> = [
  { value: 'suggested', label: 'Предложено' },
  { value: 'accepted', label: 'Принято' },
  { value: 'in_progress', label: 'В работе' },
  { value: 'done', label: 'Готово' },
  { value: 'dismissed', label: 'Отклонено' },
  { value: 'cancelled', label: 'Отменено' },
]

export function TasksTab({
  tasks,
  marks,
  onRefresh,
}: {
  tasks: TaskView[]
  marks: MarkRow[]
  onRefresh: () => void
}) {
  const { c } = useTheme()
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [openTask, setOpenTask] = useState<TaskView | null>(null)

  async function setStatus(taskId: string, status: string) {
    setBusy(taskId)
    setErr('')
    try {
      await v1<TaskView>(`/tasks/${taskId}`, { method: 'PATCH', body: { status } })
      onRefresh()
    } catch {
      setErr('Не удалось изменить статус.')
    } finally {
      setBusy('')
    }
  }

  const stateLabel = (t: TaskView) => STATES.find(s => s.value === t.status)?.label ?? t.status ?? '—'

  return (
    <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
      {err ? (
        <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
          {err}
        </OLText>
      ) : null}

      <OLText variant="heading" color={c.ink}>
        Задачи из разговора · {tasks.length}
      </OLText>
      {tasks.length === 0 ? (
        <OLText variant="body" color={c.muted}>
          Поручений в этой записи не найдено.
        </OLText>
      ) : null}
      {tasks.map(t => (
        <View
          key={t.id}
          style={{ backgroundColor: c.surface, borderColor: c.borderSubtle, borderWidth: 1, borderRadius: 14, padding: 12, gap: 6 }}
        >
          <OLText variant="sub" color={c.ink}>
            {t.description}
          </OLText>
          {t.deadline ? (
            <OLText variant="caption" color={c.muted}>
              до {t.deadline}
            </OLText>
          ) : null}
          {t.source ? (
            <View style={{ gap: 4 }}>
              <OLText variant="caption" color={c.faint}>
                Источник · {fmtClock(t.source.start)}–{fmtClock(t.source.end)}
              </OLText>
              <OLText variant="caption" color={c.muted} style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: c.border }}>
                {t.source.quote}
              </OLText>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Статус задачи: ${stateLabel(t)}`}
            disabled={busy !== ''}
            onPress={() => setOpenTask(t)}
            style={({ pressed }) => ({
              alignSelf: 'flex-start',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              backgroundColor: c.fill,
              borderRadius: 999,
              paddingHorizontal: 10,
              paddingVertical: 5,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <OLText variant="meta" color={c.muted}>
              {stateLabel(t)}
            </OLText>
            <OLText variant="meta" color={c.faint}>
              ▾
            </OLText>
          </Pressable>
        </View>
      ))}

      <OLText variant="heading" color={c.ink} style={{ marginTop: 8 }}>
        Отмеченные моменты · {marks.length}
      </OLText>
      {marks.length === 0 ? (
        <OLText variant="body" color={c.muted}>
          Моменты можно отметить в расшифровке, когда слушаете запись.
        </OLText>
      ) : null}
      {marks.map(m => (
        <View key={m.id} style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 2 }}>
          <OLText variant="metaMono" color={c.faint}>
            {fmtClock(m.start)}
          </OLText>
          <OLText variant="sub" color={c.muted} style={{ flex: 1 }}>
            {m.label || 'Важный момент'}
          </OLText>
        </View>
      ))}

      <BottomSheet open={openTask !== null} onClose={() => setOpenTask(null)} title="Статус задачи">
        <View style={{ gap: 6, paddingBottom: 24 }}>
          {STATES.map(s => (
            <Pressable
              key={s.value}
              accessibilityRole="button"
              accessibilityState={{ selected: openTask?.status === s.value }}
              onPress={() => {
                const t = openTask
                setOpenTask(null)
                if (t && t.status !== s.value) void setStatus(t.id, s.value)
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: openTask?.status === s.value ? c.fill : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="sub" color={c.ink}>
                {s.label}
              </OLText>
              {openTask?.status === s.value ? <OLText variant="meta" color={c.faint}>текущий</OLText> : null}
            </Pressable>
          ))}
        </View>
      </BottomSheet>
    </ScrollView>
  )
}
