// Ещё (мобильный хаб второстепенных разделов: web навигация размещает
// Память / Задачи / Поиск / Уведомления / Настройки в сайдбаре и
// icon-btn — на mobile это отдельная вкладка-хаб).

import React, { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { v2 } from '../../services/api/client'
import { useProfile } from '../../services/profile'
import { Icon, type IconName } from '../../components/ui/Icon'
import { Avatar, Button, ListItem, OLText, PageIntro, Surface } from '../../components/ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'
import { InteractivePressable } from '../../components/ui/InteractivePressable'

export default function MoreScreen() {
  const router = useRouter()
  const { c } = useTheme()
  const profile = useProfile()
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    let alive = true
    void v2<{ items: unknown[]; unread: number }>('/notifications?limit=30')
      .then(d => {
        if (alive) setUnread(d.unread ?? 0)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const rows: { icon: IconName; label: string; sub: string; to: string; badge?: number }[] = [
    { icon: 'calendar', label: 'Хронология', sub: 'Разговоры, решения и память по времени', to: '/timeline' },
    { icon: 'audio', label: 'Живой разговор', sub: 'Текущий сеанс на сервере', to: '/live' },
    { icon: 'shield', label: 'Устройства', sub: 'Регистрация и отзыв доступа', to: '/devices' },
    { icon: 'memory', label: 'Память', sub: 'Наблюдения из разговоров', to: '/memory' },
    { icon: 'tasks', label: 'Задачи', sub: 'Поручения и подтверждения', to: '/tasks' },
    { icon: 'search', label: 'Поиск', sub: 'По расшифровкам и цитатам', to: '/search' },
    { icon: 'bell', label: 'Уведомления', sub: 'Готовые разговоры и задачи', to: '/notifications', badge: unread },
    { icon: 'settings', label: 'Настройки', sub: 'Профиль, согласия, хранение', to: '/settings' },
  ]

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <PageIntro kicker="" title="Аккаунт" right={<Button variant="ghost" onPress={() => router.dismissTo('/today')}>Закрыть</Button>} />
        {__DEV__ ? <Button variant="secondary" onPress={() => router.push('/playground')}>Компоненты OpenLife</Button> : null}

        {profile ? (
          <InteractivePressable accessibilityRole="button" accessibilityLabel="Открыть профиль" onPress={() => router.push('/settings?section=profile')}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: pressed ? c.fill : c.surface })}>
            <Avatar name={profile.name || profile.email} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <OLText variant="subStrong" color={c.ink} numberOfLines={1}>
                {profile.name || 'Без имени'}
              </OLText>
              <OLText variant="caption" color={c.muted} numberOfLines={1}>
                {profile.email}
                {profile.email_verified ? ' · почта подтверждена' : ' · почта не подтверждена'}
              </OLText>
            </View>
            <Icon name="right" size={16} color={c.faint} />
          </InteractivePressable>
        ) : null}

        <Surface bordered style={{ gap: 2 }}>
          {rows.map(r => (
            <ListItem
              key={r.to}
              title={r.label}
              subtitle={r.sub}
              onPress={() => router.push(r.to)}
              chevron
              accessibilityLabel={r.badge ? `${r.label}, непрочитанных: ${r.badge}` : r.label}
              trailing={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {r.badge ? (
                    <View
                      accessibilityElementsHidden
                      style={{
                        minWidth: 18,
                        height: 18,
                        borderRadius: 9,
                        backgroundColor: c.surfaceInverted,
                        alignItems: 'center',
                        justifyContent: 'center',
                        paddingHorizontal: 5,
                      }}
                    >
                      <OLText variant="meta" color={c.invertedInk}>
                        {r.badge}
                      </OLText>
                    </View>
                  ) : null}
                  <Icon name={r.icon} size={18} color={c.muted} />
                </View>
              }
            />
          ))}
        </Surface>
      </ScrollView>
    </SafeAreaView>
  )
}
