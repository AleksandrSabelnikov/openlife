// Launch scene dispatcher (PHASE 4).
//
// Cold/warm distinction: this component is mounted only on cold start (see
// _layout). Warm start / background return never re-mount it.
//
// Rendering: when the native Skia module is available (Development Build)
// the full draw-on animation runs (LaunchSceneSkia — imported lazily, see
// skiaGuard.ts). In Expo Go (no third-party native modules) a static
// brand lockup fades out on ready — the app stays launchable and the
// animation contract (no artificial hold, 220ms fade) is preserved.
// Documented in docs/mobile/IOS_LIMITATIONS.md.

import React, { useEffect, useState } from 'react'
import { Animated, Easing, View } from 'react-native'
import { BOOT_FADE_MS } from '../../theme/brand'
import { useTheme } from '../../theme/ThemeProvider'
import { hasSkia } from './skiaGuard'
import { BrandMark, BrandWord } from './Brand'

interface LaunchSceneProps {
  /** True once fonts + auth are resolved; triggers the fade-out. */
  ready: boolean
  /** Called after the fade-out completes so the parent can unmount. */
  onFinished: () => void
}

export function LaunchScene(props: LaunchSceneProps) {
  if (process.env.EXPO_PUBLIC_ENABLE_SKIA_LAUNCH === '1' && hasSkia()) {
    // Lazy: the Skia module only evaluates (and only throws without the
    // native module) when this require runs.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SkiaLaunchScene } = require('./LaunchSceneSkia') as typeof import('./LaunchSceneSkia')
    return <SkiaLaunchScene {...props} />
  }
  return <StaticLaunchFallback {...props} />
}

/** Static fallback lockup when Skia is unavailable (Expo Go). */
export function StaticLaunchFallback({ ready, onFinished }: LaunchSceneProps) {
  const { dark } = useTheme()
  const ink = dark ? '#f5f5f5' : '#101010'
  const bg = dark ? '#111111' : '#e5e5e7'
  const [fade] = useState(() => new Animated.Value(1))
  useEffect(() => {
    if (!ready) return
    const animation = Animated.timing(fade, {
      toValue: 0,
      duration: BOOT_FADE_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    })
    animation.start(({ finished }) => { if (finished) onFinished() })
    return () => animation.stop()
  }, [ready, fade, onFinished])
  return (
    <Animated.View pointerEvents="none" style={{ flex: 1, backgroundColor: bg, opacity: fade }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <BrandMark height={64} color={ink} />
          <BrandWord width={190} color={ink} />
        </View>
      </View>
    </Animated.View>
  )
}
