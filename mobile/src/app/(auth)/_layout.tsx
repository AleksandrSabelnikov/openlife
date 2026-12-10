// (auth) navigator: login / register / forgot / reset.
// Access is controlled by the root navigator.
// Onboarding lives at the app root (reachable for fresh accounts).

import React from 'react'
import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useTheme } from '../../theme/ThemeProvider'

export default function AuthLayout() {
  const { c } = useTheme()
  const reduceMotion = useReducedMotion()
  const formTransition = {
    animation: reduceMotion ? 'none' : Platform.OS === 'ios' ? 'simple_push' : 'slide_from_right',
    animationDuration: 230,
  } as const
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'default',
        contentStyle: { backgroundColor: c.bg },
      }}
    >
      <Stack.Screen name="login" options={formTransition} />
      <Stack.Screen name="register" options={formTransition} />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="reset-password" />
    </Stack>
  )
}
