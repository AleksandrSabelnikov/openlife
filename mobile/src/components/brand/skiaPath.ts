// Skia path helpers driven by Reanimated 4 `useDerivedValue` (UI-thread
// worklets). Skia 2.14 registers a custom worklet serializer for its JSI
// objects, so a derived value can yield an SkPath and the declarative
// <Group clip={...} /> consumes it directly.
//
// The Skia namespace is captured through getSkia() on the JS thread and
// read inside the worklet — worklets cannot call plain JS functions, but
// they can read captured object references. When Skia is unavailable this
// module is never loaded (see skiaGuard), so the null guard is belt-and-
// braces only.

import type { SkPath } from '@shopify/react-native-skia'
import { useDerivedValue, type SharedValue } from 'react-native-reanimated'
import { getSkia } from './skiaGuard'

/**
 * Returns a clip rect path [0, 0, progress*w, h] — the wordmark reveal.
 * Built as an SVG rect string and parsed (SkPath has no AddRect in 2.14;
 * the declarative <Path> start/end trim covers the mark strokes instead).
 */
export function useClipRectPath(progress: SharedValue<number>, w: number, h: number) {
  const skia = getSkia()
  // NOTE: no `dependencies` argument — Reanimated ignores it on native and
  // warns about it. The derived value re-evaluates whenever `progress`
  // changes, which is the only input that matters.
  return useDerivedValue(() => {
    'worklet'
    const S = skia
    if (!S) return null
    const p = Math.max(0, Math.min(1, progress.value))
    const rw = Math.max(0.001, w * p)
    const svg = `M 0 0 H ${rw} V ${h} H 0 Z`
    return S.Skia.Path.MakeFromSVGString(svg) ?? S.Skia.Path.Make()
  })
}
