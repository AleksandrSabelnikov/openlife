// Main tab bar: пять слотов (Сегодня | Разговоры | ● запись | Диалоги | Ещё).
//
// Центр — большая круглая кнопка записи, ведущая на /record (модальный
// экран). Остальные — вкладки js-tabs; активная вкладка читается из
// сегментов текущего маршрута (useSegments).

import React, { useEffect, useState } from 'react'
import { Keyboard, Platform, View } from 'react-native'
import { Tabs } from 'expo-router/js-tabs'
import { useSegments, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useReducedMotion } from 'react-native-reanimated'
import { Icon, type IconName } from '../../../components/ui/Icon'
import { InteractivePressable } from '../../../components/ui/InteractivePressable'
import { OLText } from '../../../components/ui/primitives'
import { useTheme } from '../../../theme/ThemeProvider'
import { VOICE_SURFACE } from '../../../theme/voice'

const SLOTS: { key: string; label: string; icon: IconName; path: string | null }[] = [
  { key: 'today', label: 'Сегодня', icon: 'home', path: '/today' },
  { key: 'conversations', label: 'Разговоры', icon: 'chat', path: '/conversations' },
  { key: 'record', label: 'Запись', icon: 'mic', path: '/record' },
  { key: 'memory', label: 'Память', icon: 'memory', path: '/memory' },
  { key: 'chat', label: 'AI', icon: 'spark', path: '/chat' },
]

function TabBar() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { c, dark } = useTheme()
  const { chrome } = VOICE_SURFACE[dark ? 'dark' : 'light']
  const segments = useSegments()
  const activeKey = segments[segments.length - 1] ?? null
  const [typing, setTyping] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setTyping(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false))
    return () => { show.remove(); hide.remove() }
  }, [])
  if (typing) return null

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        borderTopWidth: 1,
        borderTopColor: c.borderSubtle,
        backgroundColor: chrome,
        paddingTop: 6,
        paddingBottom: Math.max(10, insets.bottom),
      }}
    >
      {SLOTS.map(s => {
        const active = s.path !== null && activeKey === s.key
        if (s.path === '/record') {
          return (
            <InteractivePressable
              key={s.key}
              accessibilityRole="button"
              accessibilityLabel="Записать разговор"
              feedback="light"
              pressedScale={0.91}
              onPress={() => router.navigate('/record')}
              style={({ pressed }) => ({
                flex: 1,
                gap: 3,
                alignItems: 'center',
                marginTop: -14,
                opacity: pressed ? 0.88 : 1,
              })}
            >
              <View style={{
                width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center',
                backgroundColor: '#242426', borderWidth: 1, borderColor: c.border, shadowColor: '#000',
                shadowOpacity: 0.24, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
              }}>
                <Icon name="mic" size={22} color="#f5f5f5" />
              </View>
              <OLText variant="meta" color={c.ink}>Запись</OLText>
            </InteractivePressable>
          )
        }
        return (
          <InteractivePressable
            key={s.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            feedback={active ? undefined : 'selection'}
            onPress={!active && s.path ? () => { if (s.path) router.navigate(s.path) } : undefined}
            style={({ pressed }) => ({
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              flex: 1,
              minHeight: 44,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View style={{
              minWidth: 36, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
              backgroundColor: active ? c.accentSoft : 'transparent',
            }}>
              <Icon name={s.icon} size={20} color={active ? c.ink : c.faint} />
            </View>
            <OLText variant="meta" color={active ? c.ink : c.muted}>
              {s.label}
            </OLText>
          </InteractivePressable>
        )
      })}
    </View>
  )
}

export default function TabsLayout() {
  const { c } = useTheme()
  const reduceMotion = useReducedMotion()
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg }, animation: reduceMotion ? 'none' : 'fade' }}
      tabBar={() => <TabBar />}
    >
      <Tabs.Screen name="today" options={{ title: 'Сегодня' }} />
      <Tabs.Screen name="conversations" options={{ title: 'Разговоры' }} />
      <Tabs.Screen name="memory" options={{ title: 'Память' }} />
      <Tabs.Screen name="chat" options={{ title: 'AI' }} />
    </Tabs>
  )
}
