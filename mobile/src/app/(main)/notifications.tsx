// Уведомления (web app.tsx popover).
//
// Web-поповер на mobile — полноценный экран. Те же тексты: notifText
// (дословно из web, включая опечатку «Разработка не удалась» — так
// написано в app.tsx), «Пока пусто.», «Прочитать все».
// Тач по строке = markAllRead (web-поведение).

import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { v2 } from '../../services/api/client'
import type { NotificationItem } from '../../services/api/types'
import { Button, OLText, PageIntro } from '../../components/ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'

function notifText(n: NotificationItem): string {
  if (n.kind === 'conversation.ready') return 'Разговор обработан'
  if (n.kind === 'conversation.failed') return 'Обработка не удалась'
  if (n.kind === 'tasks.proposed')
    return `Предложено задач: ${String(n.payload?.count ?? n.payload?.tasks_proposed ?? '')}`
  return n.kind
}

function fmtNotifDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

export default function NotificationsScreen() {
  const { c } = useTheme()
  const router = useRouter()
  const [error, setError] = useState('')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [ver, setVer] = useState(0)

  useEffect(() => {
    let alive = true
    void v2<{ items: NotificationItem[]; unread: number }>('/notifications?limit=30')
      .then(d => {
        if (alive) { setItems(d.items ?? []); setError('') }
      })
      .catch(() => { if (alive) setError('Не удалось загрузить уведомления.') })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [ver])

  const hasUnread = items.some(n => !n.read)

  async function markRead(id?: string) {
    try {
      await v2<void>('/notifications/read', { method: 'POST', body: id ? { ids: [id] } : {} })
    } catch {
      setError('Не удалось отметить уведомление прочитанным.')
      return
    }
    setItems(rows => rows.map(r => !id || r.id === id ? { ...r, read: true } : r))
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <PageIntro
          kicker="Уведомления"
          title="Уведомления"
          sub="Готовые разговоры и предложенные задачи."
        />

        {error ? <Button variant="secondary" onPress={() => setVer(v => v + 1)}>{error} Повторить</Button> : null}
        {loaded && !error && items.length === 0 ? (
          <OLText variant="body" color={c.muted}>
            Пока пусто.
          </OLText>
        ) : null}

        {items.length > 0 ? (
          <View style={{ gap: 6 }}>
            {items.map(n => (
              <Pressable
                key={n.id}
                accessibilityRole="button"
                accessibilityLabel={notifText(n)}
                onPress={() => {
                  if (!n.read) void markRead(n.id)
                  const recording = n.payload?.recording_id
                  if (n.kind === 'tasks.proposed') router.push('/tasks')
                  else if (typeof recording === 'string' && /^[a-f0-9-]{36}$/i.test(recording))
                    router.push(n.kind === 'conversation.ready' ? `/conversation/${recording}` : `/upload/${recording}`)
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  backgroundColor: c.surface,
                  borderColor: c.borderSubtle,
                  borderWidth: 1,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  opacity: pressed ? 0.7 : n.read ? 0.6 : 1,
                })}
              >
                <View
                  accessibilityElementsHidden
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: n.read ? c.faint : c.surfaceInverted,
                  }}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <OLText variant="sub" color={c.ink} numberOfLines={2}>
                    {notifText(n)}
                  </OLText>
                  <OLText variant="meta" color={c.faint}>
                    {fmtNotifDate(n.created_at)}
                  </OLText>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}

        {hasUnread ? (
          <Button variant="secondary" onPress={() => void markRead()}>
            Прочитать все
          </Button>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  )
}
