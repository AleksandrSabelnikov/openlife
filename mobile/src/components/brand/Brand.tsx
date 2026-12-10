// Brand lockup rendered as real SVG (react-native-svg) from the canonical
// path data in src/theme/brand.ts. Two uses:
//   - StaticLockup: the mark + wordmark as filled/stroked brand (headers,
//     auth screens).
//   - The launch scene uses the same geometry with Skia for the draw-on.
//
// Mark: three stroked paths (the "OL" monogram) — stroke, round caps.
// Word: single evenodd filled path.

import React from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Path, G } from 'react-native-svg'
import {
  MARK_STROKES, MARK_VIEWBOX, MARK_TRANSFORM, MARK_STROKE_WIDTH,
  WORD_PATH, WORD_VIEWBOX,
} from '../../theme/brand'

function parseBox(vb: string): { x: number; y: number; w: number; h: number } {
  const [x, y, w, h] = vb.split(' ').map(Number)
  return { x, y, w, h }
}

/** The OL mark (monogram) — three stroked paths, no fill. */
export function BrandMark({
  height,
  color,
  strokeWidth = MARK_STROKE_WIDTH,
}: {
  height: number
  color: string
  strokeWidth?: number
}) {
  const box = parseBox(MARK_VIEWBOX)
  const scale = height / box.h
  return (
    <Svg
      width={box.w * scale}
      height={box.h * scale}
      viewBox={MARK_VIEWBOX}
    >
      <G
        transform={MARK_TRANSFORM}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {MARK_STROKES.map((s, i) => (
          <Path key={i} d={s.d} />
        ))}
      </G>
    </Svg>
  )
}

/** The "openlife" wordmark — single filled evenodd path. */
export function BrandWord({
  width,
  color,
}: {
  width: number
  color: string
}) {
  const box = parseBox(WORD_VIEWBOX)
  const height = (width * box.h) / box.w
  return (
    <Svg
      width={width}
      height={height}
      viewBox={WORD_VIEWBOX}
      accessibilityLabel="openlife"
      accessibilityRole="image"
    >
      <Path d={WORD_PATH} fill={color} fillRule="evenodd" />
    </Svg>
  )
}

/**
 * Full brand lockup: mark + word side by side, like the web sidebar brand.
 * Scales to fit the given height.
 */
export function BrandLockup({
  height = 24,
  color,
  gap = 10,
  style,
}: {
  height?: number
  color: string
  gap?: number
  style?: StyleProp<ViewStyle>
}) {
  const markBox = parseBox(MARK_VIEWBOX)
  const wordBox = parseBox(WORD_VIEWBOX)
  const wordWidth = (height * wordBox.w) / wordBox.h
  const markWidth = (height * markBox.w) / markBox.h
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>
      <BrandMark height={height} color={color} />
      <BrandWord width={wordWidth * 0.98} color={color} />
    </View>
  )
}
