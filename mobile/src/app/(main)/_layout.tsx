// (main) navigator: authenticated app area.
//
// Gate (web app.tsx parity): a fresh account (profile.onboarding < 4) is
// routed to /onboarding before seeing the app. Profile is fetched once per
// session; until it resolves we keep a quiet loading view (the native
// splash is already hidden by then).

import React, { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Redirect, Stack } from 'expo-router'
import { useReducedMotion } from 'react-native-reanimated'
import { useAuth } from '../../services/auth/auth'
import { fetchProfile, useProfile, useProfileFailed } from '../../services/profile'
import { Button, OLText } from '../../components/ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'
import { SPEED } from '../../theme/tokens'

export default function MainLayout() {
  const { token } = useAuth()
  const profile = useProfile()
  const failed = useProfileFailed()
  const { c } = useTheme()
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (token) void fetchProfile()
  }, [token])

  if (!token) return null
  if (!profile) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
        {failed ? (
          <>
            <OLText>Не удалось загрузить профиль. Проверьте соединение.</OLText>
            <Button onPress={() => void fetchProfile()}>Повторить</Button>
          </>
        ) : <ActivityIndicator size="large" color={c.muted} />}
      </View>
    )
  }
  if (profile.onboarding < 4) return <Redirect href="/onboarding" />

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: reduceMotion ? 'none' : 'default',
        contentStyle: { backgroundColor: c.bg },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="overview" />
      <Stack.Screen name="record" options={{
        animation: reduceMotion ? 'none' : 'slide_from_bottom', animationDuration: SPEED.modal, presentation: 'card',
      }} />
      <Stack.Screen name="upload/[id]" options={{ animation: reduceMotion ? 'none' : 'slide_from_bottom' }} />
      <Stack.Screen name="conversation/[id]" />
      <Stack.Screen name="more" />
      <Stack.Screen name="tasks" />
      <Stack.Screen name="settings" />
      <Stack.Screen name="search" />
      <Stack.Screen name="notifications" />
    </Stack>
  )
}
