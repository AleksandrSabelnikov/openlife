// Карточка разговора (web features/detail.tsx, spec §3 — дословно).
//
// Header (название/режим переименования, cd-meta, actions: Название,
// закладка, экспорт MD/JSON) → обработка (ProcessingTimeline + connection
// строка) → при ready: табы Протокол / Расшифровка / Задачи и моменты.
//
// Мобильные эквиваленты: web <select>-экспорт через <a download> →
// fetch с Bearer → файл в Documents → системный share-sheet; back-кнопка
// вместо SPA-навигации.

import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { KeyboardScreen } from '../../../components/ui/KeyboardScreen'
import { useRouter, useLocalSearchParams } from 'expo-router'
import { Share } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { API_URL } from '../../../config/env'
import { getToken } from '../../../services/auth/auth'
import { ApiError, v1, v2 } from '../../../services/api/client'
import type { Source, TaskView } from '../../../services/api/types'
import { useActivity } from '../../../services/activity'
import { ProcessingTimeline } from '../../../components/activity/ProcessingTimeline'
import { MinutesTab } from '../../../components/conversation/MinutesTab'
import { TasksTab } from '../../../components/conversation/TasksTab'
import { TranscriptTab, type MarkRow, type SpeakerRow } from '../../../components/conversation/TranscriptTab'
import { Icon } from '../../../components/ui/Icon'
import { Button, ErrorState, IconButton, OLText } from '../../../components/ui/primitives'
import { Segmented } from '../../../components/ui/controls'
import { fmtClock, fmtStamp } from '../../../utils/format'
import { useTheme } from '../../../theme/ThemeProvider'

interface ConvInfo {
  recording_id: string
  language: string
  recorded_at: string
  speakers: SpeakerRow[]
  turns: { start: number; end: number; label: string }[]
  segments: { speaker: string | null; display_name: string | null; source: Source }[]
  truncated: boolean
}

type DetailTab = 'minutes' | 'transcript' | 'tasks'

const PROCESSING_STATUSES = [
  'queued', 'starting', 'downloading', 'normalizing', 'transcribing',
  'diarizing', 'extracting', 'embedding', 'saving',
]

export default function ConversationDetailScreen() {
  const params = useLocalSearchParams<{ id: string; tab?: string; t?:string }>()
  const recording = typeof params.id === 'string' ? params.id : ''
  return <ConversationDetail key={recording} recording={recording} initialTab={params.tab} initialSeek={Number(params.t)} />
}

function ConversationDetail({recording, initialTab,initialSeek}: {recording: string; initialTab?: string;initialSeek:number}) {
  const router = useRouter()
  const { c } = useTheme()

  const [title, setTitle] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [bookmarked, setBookmarked] = useState(false)
  const [info, setInfo] = useState<ConvInfo>()
  const [tab, setTab] = useState<DetailTab>(() =>
    initialTab === 'transcript' || initialTab === 'tasks' ? initialTab : 'minutes',
  )
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [marks, setMarks] = useState<MarkRow[]>([])
  const [exporting, setExporting] = useState('')
  const [titleInput, setTitleInput] = useState('')

  const activity = useActivity(recording || null, true)
  const a = activity.snapshot
  const status = a?.record.status
  const ready = status === 'ready'

  // Conversation info (web: GET /api/v2/conversations/{id}).
  useEffect(() => {
    if (!recording) return
    let alive = true
    const processing = PROCESSING_STATUSES.includes(status ?? '')
    void v2<ConvInfo>(`/conversations/${recording}`)
      .then(d => {
        if (!alive) return
        setErr('')
        setInfo(d)
      })
      .catch((e: unknown) => {
        if (!alive) return
        if (e instanceof ApiError && e.code === 'not_found' && !processing)
          setErr('Разговор не найден или уже удалён.')
        else if (!processing) setErr('Не удалось открыть карточку. Проверьте соединение.')
      })
    return () => {
      alive = false
    }
  }, [recording, ver, status])

  // Tasks (filtered by this recording), marks, bookmark flag.
  useEffect(() => {
    if (!recording) return
    let alive = true
    void v1<TaskView[]>('/tasks?limit=100&offset=0')
      .then(rows => {
        if (alive) setTasks(rows.filter(t => t.source?.recording_id === recording))
      })
      .catch(() => {})
    void v2<MarkRow[]>(`/conversations/${recording}/marks`)
      .then(rows => {
        if (alive) setMarks(rows)
      })
      .catch(() => {})
    void v2<Array<{ id: string }>>('/bookmarks')
      .then(rows => {
        if (alive) setBookmarked(Array.isArray(rows) && rows.some(r => r.id === recording))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [recording, ver, status])

  function openRename() {
    setTitleInput(title || a?.record.title || '')
    setRenaming(true)
  }

  async function saveTitle() {
    const t = titleInput.trim()
    if (!t || t.length > 120) return
    try {
      await v2(`/conversations/${recording}`, { method: 'PATCH', body: { title: t } })
      setTitle(t)
      setRenaming(false)
    } catch {
      setErr('Название не сохранено.')
    }
  }

  async function toggleBookmark() {
    try {
      if (bookmarked) {
        await v2(`/conversations/${recording}/bookmark`, { method: 'DELETE' })
        setBookmarked(false)
      } else {
        await v2(`/conversations/${recording}/bookmark`, { method: 'POST' })
        setBookmarked(true)
      }
    } catch {
      setErr('Не удалось изменить закладку.')
    }
  }

  async function download(path: string, filename: string) {
    setExporting(path)
    try {
      const token = getToken() ?? ''
      const res = await fetch(`${API_URL}/api/v2${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('bad_response')
      const buf = new Uint8Array(await res.arrayBuffer())
      const file = new File(Paths.document, filename)
      file.writeSync(buf)
      try {
        await Share.share({ url: file.uri, title: filename })
      } catch {
        /* the file itself is already in Documents */
      }
    } catch {
      setErr('Экспорт не удался. Попробуйте ещё раз.')
    } finally {
      setExporting('')
    }
  }

  const headerTitle = title || a?.record.title || (info ? `Разговор от ${fmtStamp(info.recorded_at)}` : 'Загрузка…')

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen>
      {/* ---------- header ---------- */}
      <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <IconButton label="Назад" onPress={() => router.back()}>
            <Icon name="left" size={20} color={c.muted} />
          </IconButton>
          <View style={{ flex: 1 }}>
            {renaming ? (
              <View style={{ gap: 6 }}>
                <TextInput
                  value={titleInput}
                  onChangeText={setTitleInput}
                  maxLength={120}
                  autoFocus
                  onBlur={() => {
                    if (!titleInput.trim()) setRenaming(false)
                  }}
                  placeholder="Название разговора"
                  placeholderTextColor={c.faint}
                  accessibilityLabel="Название разговора"
                  style={{
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: 12,
                    backgroundColor: c.surface,
                    borderWidth: 1,
                    borderColor: c.border,
                    color: c.ink,
                    fontSize: 17,
                    fontWeight: '600',
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button variant="secondary" onPress={() => void saveTitle()}>
                    Сохранить
                  </Button>
                  <Button variant="ghost" onPress={() => setRenaming(false)}>
                    Отмена
                  </Button>
                </View>
              </View>
            ) : (
              <OLText variant="title" color={c.ink} numberOfLines={2} style={{ fontSize: 20, lineHeight: 26 }}>
                {headerTitle}
              </OLText>
            )}
            {a ? (
              <OLText variant="caption" color={c.faint} numberOfLines={1} style={{ marginTop: 2 }}>
                {fmtStamp(a.record.recorded_at)}
                {a.record.duration_seconds ? ` · ${fmtClock(a.record.duration_seconds)}` : ''}
                {a.record.size_bytes ? ` · ${(a.record.size_bytes / 1048576).toFixed(1)} МиБ` : ''}
                {` · ${a.record.status === 'ready' ? 'готов' : a.record.status}`}
              </OLText>
            ) : null}
          </View>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Button variant="ghost" onPress={openRename}>
            <Icon name="tasks" size={15} color={c.muted} />
            Название
          </Button>
          <Button variant="ghost" onPress={() => void toggleBookmark()} accessibilityState={{ selected: bookmarked }}>
            <Icon
              name={bookmarked ? 'bookmark-filled' : 'bookmark'}
              size={15}
              color={bookmarked ? c.ink : c.muted}
              filled={bookmarked}
            />
            {bookmarked ? 'В закладках' : 'В закладки'}
          </Button>
          <View style={{ flex: 1 }} />
          <IconButton
            label="Экспорт Markdown"
            disabled={exporting !== ''}
            onPress={() => void download(`/conversations/${recording}/export.md`, `openlife-${recording}.md`)}
          >
            <Icon name="download" size={18} color={c.muted} />
          </IconButton>
          <IconButton
            label="Экспорт JSON"
            disabled={exporting !== ''}
            onPress={() => void download(`/conversations/${recording}/export.json`, `openlife-${recording}.json`)}
          >
            <Icon name="download" size={18} color={c.muted} />
          </IconButton>
        </View>
      </View>

      {err ? (
        <ErrorState message={err} onRetry={() => setVer(v => v + 1)} style={{ paddingTop: 8 }} />
      ) : null}

      {/* ---------- processing ---------- */}
      {a && (status !== 'ready' || !info) ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 12 }}>
          <View
            accessibilityLabel="Обработка записи"
            style={{
              backgroundColor: c.surface,
              borderColor: c.borderSubtle,
              borderWidth: 1,
              borderRadius: 20,
              padding: 16,
              gap: 12,
            }}
          >
            <ProcessingTimeline
              activity={a}
              variant="detailed"
              actions={
                <>
                  {status === 'queued' ? (
                    <Button
                      disabled={a.cancel_requested}
                      onPress={() => void activity.cancel()}
                    >
                      Остановить обработку
                    </Button>
                  ) : null}
                  {status === 'failed' || status === 'cancelled' ? (
                    <Button onPress={() => void activity.retry()}>Повторить обработку</Button>
                  ) : null}
                </>
              }
            />
            {activity.connection === 'connected' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.success }} />
                <OLText variant="caption" color={c.muted} accessibilityLiveRegion="polite">
                  Обновляется в реальном времени
                </OLText>
              </View>
            ) : (
              <OLText variant="caption" color={c.muted} accessibilityLiveRegion="polite">
                {activity.connection === 'offline'
                  ? 'Нет связи с сервером — показываем последнее известное состояние.'
                  : 'Восстанавливаем соединение с сервером…'}
              </OLText>
            )}
          </View>
        </ScrollView>
      ) : null}

      {/* ---------- ready content ---------- */}
      {ready && info ? (
        <View style={{ flex: 1 }}>
          <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8 }} showsHorizontalScrollIndicator={false}>
            <Segmented
              segments={[
                { value: 'minutes', label: 'Протокол' },
                { value: 'transcript', label: 'Расшифровка' },
                {
                  value: 'tasks',
                  label: `Задачи и моменты${tasks.length + marks.length ? ` · ${tasks.length + marks.length}` : ''}`,
                },
              ]}
              value={tab}
              onChange={setTab}
            />
          </ScrollView>
          <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 12 }}>
            {tab === 'minutes' ? (
              <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
                <MinutesTab recording={recording} />
              </ScrollView>
            ) : null}
            {tab === 'transcript' ? (
              // key: the route param can change without remount — a new
              // player must not keep the previous conversation's audio.
              <TranscriptTab
                initialSeek={initialSeek}
                key={recording}
                recording={recording}
                speakers={info.speakers}
                onSpeakersChanged={() => setVer(v => v + 1)}
                marks={marks}
                onMarks={setMarks}
              />
            ) : null}
            {tab === 'tasks' ? (
              <TasksTab tasks={tasks} marks={marks} onRefresh={() => setVer(v => v + 1)} />
            ) : null}
          </View>
        </View>
      ) : null}
      </KeyboardScreen>
    </SafeAreaView>
  )
}
