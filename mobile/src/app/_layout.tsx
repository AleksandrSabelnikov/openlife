// Root layout: boot sequence (P0 crash recovery — PHASE 2/5/6).
//
//   1. Native splash (expo-splash-screen) stays up while fonts, persisted
//      preferences and the session are resolved.
//   2. On cold start (once per process) the in-app brand scene plays and
//      fades out — web contract: ready = assets resolved AND animation done.
//      Hard cap: the scene can never hold the UI beyond LAUNCH_MAX_MS.
//   3. Auth gate: (auth) vs (main) — each group self-redirects.
//
// Diagnostics: every stage logs a structured [boot] event (bootLog).
// Isolation: EXPO_PUBLIC_BOOT_FLAGS (no-launch / no-audio / no-skia) can
// take individual modules out of the boot path — for crash bisection.
//
// Boot errors: any init failure (or a 15 s hard timeout) hides the splash
// and shows a minimal error screen with «Повторить» — the app is never
// stuck on the native splash forever.

import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SplashScreen from 'expo-splash-screen'
import { ThemeProvider, loadPrefs, useTheme } from '../theme/ThemeProvider'
import { loadFonts } from '../theme/fonts'
import { initAuth, useAuth } from '../services/auth/auth'
import { bootLog } from '../services/bootLog'
import { BOOT_FLAGS } from '../config/bootFlags'
import { ToastHost } from '../components/ui/controls'
import { OLText, Button } from '../components/ui/primitives'

// Keep the native splash until the app is ready (idempotent).
void SplashScreen.preventAutoHideAsync().catch(() => {})

// Cold start only: the brand scene plays once per process. Warm starts and
// background returns never re-mount it.
let launchPlayedThisProcess = false
const LaunchScene = BOOT_FLAGS.launchScene
  ? (require('../components/brand/LaunchScene') as typeof import('../components/brand/LaunchScene')).LaunchScene
  : null
const RecorderEngine = BOOT_FLAGS.audioEngine
  ? (require('../components/recorder/RecorderHost') as typeof import('../components/recorder/RecorderHost')).RecorderHost
  : null

// The scene's full timeline (mark strokes end @1020ms, word reveal ends
// @1180ms) + a short settle — the moment the web scene counts as "ready".
const LAUNCH_ANIMATION_MS = 1250
// Hard cap: even if the animation never reports done (native/render issue),
// the UI is released after this.
const LAUNCH_MAX_MS = 6000
// Hard cap for the whole init chain.
const BOOT_TIMEOUT_MS = 15000

export default function RootLayout() {
  return (
    <ThemeProvider>
      <RootShell />
    </ThemeProvider>
  )
}

function RootShell() {
  const { c, dark } = useTheme()
  const { ready: authReady, token } = useAuth()
  const [bootVer, setBootVer] = useState(0)
  const [booted, setBooted] = useState(false)
  const [bootError, setBootError] = useState('')
  const [launchDone, setLaunchDone] = useState(() => launchPlayedThisProcess)
  const [launchReady, setLaunchReady] = useState(false)
  const finishLaunch = useCallback(() => {
    launchPlayedThisProcess = true
    setLaunchDone(true)
  }, [])

  useEffect(() => {
    let active = true
    bootLog('BOOT_START', `flags=${JSON.stringify(BOOT_FLAGS)}`)

    const fail = (msg: string) => {
      if (!active) return
      active = false
      clearTimeout(t)
      void SplashScreen.hideAsync().catch(() => {})
      setBootError(msg)
    }

    // Hard timeout: never stay on the native splash forever.
    const t = setTimeout(() => {
      fail('Инициализация не завершилась за 15 секунд.')
    }, BOOT_TIMEOUT_MS)

    void (async () => {
      try {
        try {
          await loadFonts()
        } catch {
          // Font failure must not brick the app; text falls back to system.
        }
        if (!active) return
        bootLog('FONTS_READY')
        await loadPrefs().catch(() => {})
        if (!active) return
        bootLog('PREFERENCES_READY')
        bootLog('AUTH_INIT_START')
        await initAuth()
        if (!active) return
        bootLog('AUTH_INIT_READY')
        clearTimeout(t)
        setBooted(true)
      } catch {
        fail('Не удалось инициализировать приложение.')
      }
    })()
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [bootVer])

  const ready = booted && authReady && !bootError

  // Splash down + launch scene lifecycle.
  useEffect(() => {
    if (!ready) return
    bootLog('ROOT_NAVIGATION_READY')
    void SplashScreen.hideAsync().catch(() => {})
  }, [ready])

  const showLaunch = ready && !launchDone && LaunchScene !== null

  useEffect(() => {
    if (!showLaunch) return
    bootLog('LAUNCH_SCENE_MOUNT')
    const readyT = setTimeout(() => {
      bootLog('LAUNCH_SCENE_READY')
      setLaunchReady(true)
    }, process.env.EXPO_PUBLIC_ENABLE_SKIA_LAUNCH === '1' ? LAUNCH_ANIMATION_MS : 0)
    const capT = setTimeout(() => {
      finishLaunch()
    }, LAUNCH_MAX_MS)
    return () => {
      clearTimeout(readyT)
      clearTimeout(capT)
    }
  }, [showLaunch, finishLaunch])

  useEffect(() => {
    if (ready && (launchDone || !BOOT_FLAGS.launchScene)) {
      bootLog('BOOT_COMPLETE')
    }
  }, [ready, launchDone])

  if (bootError) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 }}>
        <OLText variant="title" color={c.ink}>
          Что-то пошло не так
        </OLText>
        <OLText variant="body" color={c.muted} style={{ textAlign: 'center' }}>
          {bootError}
        </OLText>
        <Button
          onPress={() => {
            setBooted(false)
            setBootError('')
            setLaunchDone(launchPlayedThisProcess)
            setLaunchReady(false)
            setBootVer(v => v + 1)
          }}
        >
          Повторить
        </Button>
      </View>
    )
  }

  if (!ready) return <View style={{ flex: 1, backgroundColor: c.bg }} />

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!token}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Protected guard={!!token}>
          <Stack.Screen name="(main)" />
          <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
        </Stack.Protected>
      </Stack>
      {showLaunch && LaunchScene && (
        <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
          <LaunchScene ready={launchReady} onFinished={finishLaunch} />
        </View>
      )}
      {/* The recorder engine gate: the native recorder is created lazily on
          the first explicit record action (never at app launch). */}
      {RecorderEngine && <RecorderEngine />}
      <ToastHost />
      <StatusBar style={dark ? 'light' : 'dark'} />
    </View>
  )
}
