// Задачи (web features/tasks.tsx, spec §6 — дословно).
//
// Статус-мапа общая с detail TasksTab. Мобильные эквиваленты: web select
// (фильтр, приоритет, статус строки) → BottomSheet / Segmented;
// input[type=date] → @react-native-community/datetimepicker (date, spinner)
// в BottomSheet с «Ок».

import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { KeyboardScreen, formScroll } from '../../components/ui/KeyboardScreen'
import DateTimePicker from '@react-native-community/datetimepicker'
import { v1 } from '../../services/api/client'
import type { TaskStatus, TaskView } from '../../services/api/types'
import { Icon } from '../../components/ui/Icon'
import { Button, OLText, PageIntro, Surface } from '../../components/ui/primitives'
import { BottomSheet, Segmented } from '../../components/ui/controls'
import { fmtClock } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

const STATES: Array<{ value: TaskStatus; label: string }> = [
  { value: 'suggested', label: 'Предложено' },
  { value: 'accepted', label: 'Принято' },
  { value: 'in_progress', label: 'В работе' },
  { value: 'done', label: 'Готово' },
  { value: 'dismissed', label: 'Отклонено' },
  { value: 'cancelled', label: 'Отменено' },
]

type Priority = 'low' | 'normal' | 'high'

export default function TasksScreen() {
  const { c } = useTheme()
  const [rows, setRows] = useState<TaskView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [busyId, setBusyId] = useState('')
  const [filter, setFilter] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [statusOpenFor, setStatusOpenFor] = useState('')
  const [deadlinePickerFor, setDeadlinePickerFor] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [formBusy, setFormBusy] = useState(false)
  const [formErr, setFormErr] = useState('')
  const [what, setWhat] = useState('')
  const [deadline, setDeadline] = useState('')
  const [assignee, setAssignee] = useState('')
  const [priority, setPriority] = useState<Priority>('normal')
  const [pickerDate, setPickerDate] = useState(() => new Date())

  useEffect(() => {
    let alive = true
    void v1<TaskView[]>('/tasks?limit=100&offset=0')
      .then(d => {
        if (alive) { setRows(d); setErr('') }
      })
      .catch(() => {
        if (alive) {
          setRows([])
          setErr('Не удалось открыть задачи. Проверьте соединение.')
        }
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [ver])

  const active = useMemo(
    () => rows.filter(t => t.status && !['done', 'dismissed', 'cancelled'].includes(t.status)).length,
    [rows],
  )
  const shown = useMemo(() => rows.filter(t => !filter || t.status === filter), [rows, filter])

  async function setStatus(taskId: string, status: TaskStatus) {
    setBusyId(taskId)
    setErr('')
    try {
      await v1<TaskView>(`/tasks/${taskId}`, { method: 'PATCH', body: { status } })
      setVer(v => v + 1)
    } catch {
      setErr('Не удалось изменить статус.')
    } finally {
      setBusyId('')
    }
  }

  function openForm() {
    setFormOpen(v => {
      if (v) return false
      setWhat('')
      setDeadline('')
      setAssignee('')
      setPriority('normal')
      setFormErr('')
      return true
    })
  }

  async function createTask() {
    const description = what.trim()
    if (!description || formBusy) return
    setFormBusy(true)
    setFormErr('')
    try {
      await v1<TaskView>('/tasks', {
        method: 'POST',
        body: {
          description,
          deadline: deadline || null,
          assignee: assignee.trim() || null,
          priority,
        },
      })
      setFormOpen(false)
      setVer(v => v + 1)
    } catch {
      setFormErr('Задача не создана. Попробуйте ещё раз.')
    } finally {
      setFormBusy(false)
    }
  }

  const stateLabel = (t: TaskView) => STATES.find(s => s.value === t.status)?.label ?? t.status ?? '—'

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen><ScrollView {...formScroll} contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <PageIntro
          kicker="Задачи"
          title="Задачи"
          sub={`Поручения из ваших записей и собственные.${active ? ` В работе и предложенных: ${active}.` : ''}`}
        />

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button variant="ghost" onPress={() => setFilterOpen(true)} accessibilityLabel="Показать статус">
              <Icon name="down" size={14} color={c.muted} />
              {filter ? (STATES.find(s => s.value === filter)?.label ?? 'Все статусы') : 'Все статусы'}
            </Button>
          </View>
          <Button onPress={openForm}>
            <Icon name={formOpen ? 'close' : 'plus'} size={15} color={c.invertedInk} />
            {formOpen ? 'Скрыть форму' : 'Новая задача'}
          </Button>
        </View>

        {formOpen ? (
          <Surface bordered style={{ gap: 8, padding: 14 }}>
            <OLText variant="meta" color={c.muted}>
              Что сделать
            </OLText>
            <TextInput
              value={what}
              onChangeText={setWhat}
              maxLength={600}
              autoFocus
              accessibilityLabel="Что сделать"
              placeholder="Например: отправить смету подрядчику"
              placeholderTextColor={c.faint}
              style={inputStyle(c)}
            />
            <OLText variant="meta" color={c.muted}>
              Дедлайн
            </OLText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Дедлайн"
              onPress={() => {
                setPickerDate(deadline ? new Date(`${deadline}T12:00:00`) : new Date())
                setDeadlinePickerFor('form')
              }}
              style={({ pressed }) => ({
                minHeight: 40,
                paddingHorizontal: 12,
                borderRadius: 12,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: c.borderSubtle,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="sub" color={deadline ? c.ink : c.muted}>
                {deadline || 'Без дедлайна'}
              </OLText>
              <Icon name="calendar" size={15} color={c.faint} />
            </Pressable>
            <OLText variant="meta" color={c.muted}>
              Исполнитель
            </OLText>
            <TextInput
              value={assignee}
              onChangeText={setAssignee}
              maxLength={80}
              accessibilityLabel="Исполнитель"
              placeholder="Кто отвечает"
              placeholderTextColor={c.faint}
              style={inputStyle(c)}
            />
            <OLText variant="meta" color={c.muted}>
              Приоритет
            </OLText>
            <Segmented
              segments={[
                { value: 'low', label: 'Низкий' },
                { value: 'normal', label: 'Обычный' },
                { value: 'high', label: 'Высокий' },
              ]}
              value={priority}
              onChange={v => setPriority(v as Priority)}
            />
            {formErr ? (
              <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
                {formErr}
              </OLText>
            ) : null}
            <Button disabled={formBusy || !what.trim()} loading={formBusy} onPress={() => void createTask()}>
              Создать
            </Button>
          </Surface>
        ) : null}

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

        {loaded && !err && shown.length === 0 ? (
          <OLText variant="body" color={c.muted}>
            {rows.length > 0 ? 'Под выбранный статус задач нет.' : 'Поручений пока нет. Они появятся после обработки записи, где их обсуждали.'}
          </OLText>
        ) : null}

        {loaded &&
          !err &&
          shown.map(t => (
            <Surface key={t.id} bordered style={{ gap: 8, padding: 14 }}>
              <OLText
                variant="body"
                color={t.status === 'done' || t.status === 'dismissed' ? c.muted : c.ink}
                style={t.status === 'done' ? { textDecorationLine: 'line-through' } : undefined}
              >
                {t.description}
              </OLText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {t.origin === 'manual' ? <FieldChip label="своя" /> : null}
                {t.origin === 'agent' ? <FieldChip label="от агента" /> : null}
                {t.deadline ? <FieldChip label={`до ${t.deadline}`} /> : null}
                {t.assignee ? <FieldChip label={t.assignee} /> : null}
                {t.priority === 'high' ? <FieldChip label="важная" /> : null}
                {t.priority === 'low' ? <FieldChip label="низкий приоритет" /> : null}
                {t.source ? <FieldChip label={`${fmtClock(t.source.start)}–${fmtClock(t.source.end)}`} /> : null}
              </View>
              {t.source ? (
                <OLText
                  variant="caption"
                  color={c.muted}
                  style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: c.border }}
                  numberOfLines={3}
                >
                  {t.source.quote}
                </OLText>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Статус задачи: ${stateLabel(t)}`}
                disabled={busyId !== ''}
                onPress={() => setStatusOpenFor(t.id)}
                style={({ pressed }) => ({
                  alignSelf: 'flex-start',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: c.fill,
                  borderRadius: 999,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  opacity: pressed ? 0.7 : busyId ? 0.4 : 1,
                })}
              >
                <OLText variant="meta" color={c.muted}>
                  {stateLabel(t)}
                </OLText>
                <OLText variant="meta" color={c.faint}>
                  ▾
                </OLText>
              </Pressable>
            </Surface>
          ))}
      </ScrollView></KeyboardScreen>

      {/* статус-фильтр */}
      <BottomSheet open={filterOpen} onClose={() => setFilterOpen(false)} title="Показать статус">
        <View style={{ gap: 4, paddingBottom: 24 }}>
          <FilterOption label="Все статусы" selected={filter === ''} onPress={() => { setFilter(''); setFilterOpen(false) }} />
          {STATES.map(s => (
            <FilterOption
              key={s.value}
              label={s.label}
              selected={filter === s.value}
              onPress={() => {
                setFilter(s.value)
                setFilterOpen(false)
              }}
            />
          ))}
        </View>
      </BottomSheet>

      {/* статус строки */}
      <BottomSheet open={statusOpenFor !== ''} onClose={() => setStatusOpenFor('')} title="Статус задачи">
        <View style={{ gap: 4, paddingBottom: 24 }}>
          {STATES.map(s => (
            <FilterOption
              key={s.value}
              label={s.label}
              selected={(rows.find(t => t.id === statusOpenFor)?.status ?? '') === s.value}
              onPress={() => {
                const id = statusOpenFor
                setStatusOpenFor('')
                void setStatus(id, s.value)
              }}
            />
          ))}
        </View>
      </BottomSheet>

      {/* дедлайн: iOS date-picker (web: input[type=date]) */}
      <BottomSheet open={deadlinePickerFor !== ''} onClose={() => setDeadlinePickerFor('')} title="Дедлайн">
        <View style={{ gap: 10, paddingBottom: 24 }}>
          {deadlinePickerFor !== '' ? (
            <DateTimePicker
              value={pickerDate}
              mode="date"
              display="spinner"
              minimumDate={new Date()}
              onChange={(_e, d) => {
                if (d) setPickerDate(d)
              }}
            />
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                variant="secondary"
                onPress={() => {
                  setDeadline(`${pickerDate.getFullYear()}-${String(pickerDate.getMonth() + 1).padStart(2, '0')}-${String(pickerDate.getDate()).padStart(2, '0')}`)
                  setDeadlinePickerFor('')
                }}
              >
                Ок
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                variant="ghost"
                onPress={() => {
                  setDeadline('')
                  setDeadlinePickerFor('')
                }}
              >
                Без дедлайна
              </Button>
            </View>
          </View>
        </View>
      </BottomSheet>
    </SafeAreaView>
  )
}

function FieldChip({ label }: { label: string }) {
  const { c } = useTheme()
  return (
    <View style={{ backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      <OLText variant="meta" color={c.faint}>
        {label}
      </OLText>
    </View>
  )
}

function FilterOption({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: selected ? c.fill : 'transparent',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <OLText variant="sub" color={c.ink}>
        {label}
      </OLText>
      {selected ? (
        <OLText variant="meta" color={c.faint}>
          текущий
        </OLText>
      ) : null}
    </Pressable>
  )
}

function inputStyle(c: { surface: string; borderSubtle: string; ink: string }) {
  return {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderSubtle,
    color: c.ink,
    fontSize: 15,
  }
}
