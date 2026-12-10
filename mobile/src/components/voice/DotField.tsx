// DotField dispatcher — the brand voice visualization (PHASE 5/7).
//
// Renders the Skia particle field when the native Skia module is available
// (Development Build), and a settled static frame in Expo Go. The
// simulation (dotSim.ts) is identical in both; only the renderer differs.

import React from 'react'
import { useReducedMotion } from 'react-native-reanimated'
import { hasSkia } from '../brand/skiaGuard'
import { DotFieldStatic } from './DotFieldStatic'
import type { DotGeometry, OrbState } from './dotSim'

export interface DotFieldProps {
  width: number
  height: number
  state: OrbState
  /** Manual geometry override (Component Lab). */
  geometry?: DotGeometry | null
  /** Synthetic signal instead of the live meter (Component Lab, "демо"). */
  demo?: boolean
  /** 0.4–2.0 density multiplier (Component Lab). */
  density?: number
}

export function DotField(props: DotFieldProps) {
  const reduce = useReducedMotion()
  if (!reduce && hasSkia()) {
    // Lazy: the Skia module only evaluates (and only throws without the
    // native module) when this require runs — see skiaGuard.ts.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DotFieldSkia } = require('./DotFieldSkia') as typeof import('./DotFieldSkia')
    return <DotFieldSkia {...props} />
  }
  return <DotFieldStatic {...props} />
}
