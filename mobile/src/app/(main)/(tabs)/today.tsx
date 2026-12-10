import React, { useCallback, useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useIsFocused, useRouter } from 'expo-router'
import { LatestResult } from '../../../components/conversation/LatestResult'
import { Button, IconButton, OLText, Skeleton, Surface } from '../../../components/ui/primitives'
import { Icon } from '../../../components/ui/Icon'
import { AudioScene } from '../../../components/voice/AudioScene'
import { VoiceBackdrop } from '../../../components/voice/VoiceBackdrop'
import { v1, v2 } from '../../../services/api/client'
import type { ConversationRow, Day, MemoryView, TaskView } from '../../../services/api/types'
import { onRecorded, useRecorder } from '../../../services/recorder'
import { pickAndUploadAudio } from '../../../services/fileUpload'
import { useTheme } from '../../../theme/ThemeProvider'
import { useProfile } from '../../../services/profile'
import { cap, fmtDurH, localTimezone, todayIso } from '../../../utils/format'

export default function TodayScreen() {
  const { c } = useTheme()
  const profile = useProfile()
  const router = useRouter()
  const focused = useIsFocused()
  const recorder = useRecorder()
  const [latest, setLatest] = useState<ConversationRow | null>()
  const [day, setDay] = useState<Day>()
  const [memory, setMemory] = useState<MemoryView | null>(null)
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [error, setError] = useState(false)
  const [picking, setPicking] = useState(false)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(v => v + 1), [])

  useEffect(() => {
    if (!focused) return
    const request = new AbortController()
    const options = { signal: request.signal }
    void v1<MemoryView[]>('/memories?limit=1&offset=0', options).then(rows => {
      if (!request.signal.aborted) setMemory(rows[0] ?? null)
    }).catch(() => { if (!request.signal.aborted) setMemory(null) })
    // Not restricted to this month: an older recording is still the latest.
    void v2<ConversationRow[]>('/conversations?limit=1', options).then(rows => {
      if (!request.signal.aborted) { setLatest(rows[0] ?? null); setError(false) }
    }).catch(() => { if (!request.signal.aborted) setError(true) })
    void v2<Day>(`/day?date=${todayIso(new Date())}&tz=${encodeURIComponent(localTimezone())}`, options)
      .then(result => { if (!request.signal.aborted) setDay(result) })
      .catch(() => { if (!request.signal.aborted) setDay(undefined) })
    void v1<TaskView[]>('/tasks?limit=20&offset=0', options).then(result => {
      if (!request.signal.aborted) setTasks(result.filter(t => ['suggested', 'accepted', 'in_progress'].includes(t.status ?? '')).slice(0, 3))
    }).catch(() => { if (!request.signal.aborted) setTasks([]) })
    const off = onRecorded(reload)
    return () => { request.abort(); off() }
  }, [focused, reload, version])

  const recording = recorder.state !== 'idle' || !!recorder.pendingUri
  const empty = latest === null && !error
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <VoiceBackdrop />
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 18, gap: 16 }} showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <OLText variant="display" numberOfLines={2}>{profile?.name ? `Привет, ${profile.name}` : 'Сегодня'}</OLText>
            <OLText variant="sub" color={c.muted}>{cap(new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }))}</OLText>
          </View>
          {latest && !recording ? (
            <IconButton label="Загрузить аудио" disabled={picking} onPress={async () => {
              setPicking(true)
              try {
                const result = await pickAndUploadAudio()
                if (result) router.push(`/upload/${result.id}`)
              } finally { setPicking(false) }
            }}><Icon name="upload" size={18} color={c.ink} /></IconButton>
          ) : null}
          <IconButton label="Открыть обзор активности" onPress={() => router.push('/overview')}>
            <Icon name="trend-up" size={20} color={c.ink} />
          </IconButton>
          <IconButton label="Открыть меню аккаунта" onPress={() => router.push('/more')}>
            <Icon name="user" size={20} color={c.ink} />
          </IconButton>
        </View>
        {recording || empty ? <AudioScene expanded={empty} /> : null}
        {latest ? <LatestResult key={latest.id} row={latest} /> : null}
        {latest === undefined && !error ? <Skeleton width="100%" height={180} radius={26} /> : null}
        {error ? <View style={{ gap: 6 }}>
          <OLText color={c.muted} accessibilityLiveRegion="polite">Не удалось обновить разговоры.</OLText>
          <Button variant="secondary" onPress={reload}>Повторить</Button>
        </View> : null}
        {latest && day ? (
          <Surface style={{ padding: 16, gap: 6 }}>
            <OLText variant="caption" color={c.muted}>Записано сегодня</OLText>
            <OLText variant="display">{fmtDurH(day.stats.audio_seconds)}</OLText>
            <OLText variant="caption" color={c.muted}>Разговоров: {day.stats.conversations} · Задач подтверждено: {day.stats.tasks_confirmed}</OLText>
            {day.stats.important_moments > 0 ? <OLText variant="sub">Важных моментов: {day.stats.important_moments}</OLText> : null}
          </Surface>
        ) : null}
        {tasks.length > 0 ? <Surface style={{ padding: 16, gap: 10 }}>
          <OLText variant="heading">Задачи из разговоров</OLText>
          {tasks.map(task => <OLText key={task.id} variant="sub" numberOfLines={3}>{task.status === 'suggested' ? 'Предложено' : 'В работе'} · {task.description}</OLText>)}
          <Button variant="ghost" onPress={() => router.push('/tasks')}>Все задачи</Button>
        </Surface> : null}
        {memory ? <Surface style={{ padding: 16, gap: 8 }}>
          <OLText variant="heading">Из памяти</OLText>
          <OLText numberOfLines={3}>{memory.summary}</OLText>
          <Button variant="ghost" onPress={() => router.navigate('/memory')}>Открыть память</Button>
        </Surface> : null}
      </ScrollView>
    </SafeAreaView>
  )
}
