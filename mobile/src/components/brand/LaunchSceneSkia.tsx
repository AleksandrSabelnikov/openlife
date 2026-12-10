// Launch scene — Skia renderer (PHASE 4), ported from the web boot scene
// (web/index.html #ol-boot + boot.js).
//
// Sequence (mirrors web timing exactly):
//   1. Mark: three stroked paths draw on via the declarative `end` trim
//      (the equivalent of the web's pathLength=1 + stroke-dashoffset 1→0),
//      sequential delays, cubic-bezier(0.65,0,0.35,1).
//   2. Word: filled evenodd path reveals left→right (clip rect grows),
//      cubic-bezier(0.45,0,0.2,1) @ 420ms.
//   3. When `ready` the scene fades out 220ms — it never holds for the
//      animation (boot.js contract).
//
// This module is imported lazily (require behind hasSkia()) because
// @shopify/react-native-skia throws at import time without the native
// module — see skiaGuard.ts.

import React, { useEffect, useMemo, useRef } from 'react'
import { Canvas, Group, Path, Skia } from '@shopify/react-native-skia'
import Animated, {
  useSharedValue,
  withDelay,
  withTiming,
  Easing,
  useAnimatedStyle,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { ClipDef } from '@shopify/react-native-skia'
import {
  MARK_STROKES, MARK_VIEWBOX, MARK_STROKE_WIDTH,
  WORD_PATH, WORD_VIEWBOX, WORD_REVEAL, BOOT_FADE_MS,
} from '../../theme/brand'
import { useTheme } from '../../theme/ThemeProvider'
import { useClipRectPath } from './skiaPath'

function parseBox(vb: string) {
  const [x, y, w, h] = vb.split(' ').map(Number)
  return { x, y, w, h }
}

const markBox = parseBox(MARK_VIEWBOX)
const wordBox = parseBox(WORD_VIEWBOX)

const DRAW_EASE = Easing.bezier(0.65, 0, 0.35, 1)
const REVEAL_EASE = Easing.bezier(0.45, 0, 0.2, 1)

export function SkiaLaunchScene({
  ready,
  onFinished,
}: {
  /** True once fonts + auth are resolved; triggers the fade-out. */
  ready: boolean
  /** Called after the fade-out completes so the parent can unmount. */
  onFinished: () => void
}) {
  const { dark } = useTheme()
  const ink = dark ? '#f5f5f5' : '#101010'
  const bg = dark ? '#111111' : '#e5e5e7'

  const draw0 = useSharedValue(0)
  const draw1 = useSharedValue(0)
  const draw2 = useSharedValue(0)
  const word = useSharedValue(0)
  const fade = useSharedValue(1)

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    draw0.value = withTiming(1, { duration: 900, easing: DRAW_EASE })
    draw1.value = withDelay(300, withTiming(1, { duration: 620, easing: DRAW_EASE }))
    draw2.value = withDelay(520, withTiming(1, { duration: 500, easing: DRAW_EASE }))
    word.value = withDelay(WORD_REVEAL.delayMs, withTiming(1, { duration: WORD_REVEAL.durationMs, easing: REVEAL_EASE }))
  }, [draw0, draw1, draw2, word])

  useEffect(() => {
    if (!ready) return
    fade.value = withTiming(0, { duration: BOOT_FADE_MS, easing: Easing.out(Easing.quad) }, (finished) => {
      if (finished) scheduleOnRN(onFinished)
    })
  }, [ready, fade, onFinished])

  const style = useAnimatedStyle(() => ({ opacity: fade.value }))

  // Layout metrics.
  const size = 340
  const markH = 84
  const markScale = markH / markBox.h
  const markW = markBox.w * markScale
  const gap = 14
  const wordH = 42
  const wordScale = wordH / wordBox.h
  const wordW = wordBox.w * wordScale
  const totalW = markW + gap + wordW
  const originX = (size - totalW) / 2
  const originY = (size - markH) / 2

  const basePaths = useMemo(
    () =>
      MARK_STROKES.map(s => {
        const p = Skia.Path.MakeFromSVGString(s.d)
        return p ?? Skia.Path.Make()
      }),
    [],
  )
  const wordPath = useMemo(() => Skia.Path.MakeFromSVGString(WORD_PATH) ?? Skia.Path.Make(), [])

  const wordClip = useClipRectPath(word, wordW, wordH)

  return (
    <Animated.View
      pointerEvents="none"
      style={[{ flex: 1, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Canvas style={{ width: size, height: size }}>
        {/* Mark: scale viewBox → markH, offset to origin, apply inner translate(-7,-11). */}
        <Group
          matrix={[
            markScale, 0, originX + (markBox.x + 7) * markScale,
            0, markScale, originY + (markBox.y + 11) * markScale,
            0, 0, 1,
          ]}
        >
          <Path path={basePaths[0]} style="stroke" color={ink} strokeWidth={MARK_STROKE_WIDTH} strokeCap="round" strokeJoin="round" start={0} end={draw0 as unknown as number} />
          <Path path={basePaths[1]} style="stroke" color={ink} strokeWidth={MARK_STROKE_WIDTH} strokeCap="round" strokeJoin="round" start={0} end={draw1 as unknown as number} />
          <Path path={basePaths[2]} style="stroke" color={ink} strokeWidth={MARK_STROKE_WIDTH} strokeCap="round" strokeJoin="round" start={0} end={draw2 as unknown as number} />
        </Group>
        {/* Word: revealed by a growing clip rect, left → right. */}
        <Group
          matrix={[
            wordScale, 0, originX + markW + gap,
            0, wordScale, originY + (markH - wordH) / 2,
            0, 0, 1,
          ]}
          clip={wordClip as unknown as ClipDef}
        >
          {wordPath ? <Path path={wordPath} color={ink} fillType="evenOdd" /> : null}
        </Group>
      </Canvas>
    </Animated.View>
  )
}
