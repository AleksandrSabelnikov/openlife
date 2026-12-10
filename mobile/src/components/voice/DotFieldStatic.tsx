// DotField — static fallback (Expo Go: no Skia native module).
//
// Runs the SAME simulation (dotSim.ts) on the JS thread for ~90 frames to
// settle the field into its state's shape, then renders one static frame
// with true per-dot alpha/size (the web's continuous depth curves — the
// three-layer quantization is a Skia-only constraint). Re-renders only on
// state/size change, never per frame. Documented in IOS_LIMITATIONS.md.

import React, { useMemo } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import {
  LAYER_ALPHA, STATE_CFG,
  type DotGeometry, type OrbState,
  makeDotSim, stepDotSim, targetDotCount,
} from './dotSim'

interface DotFieldStaticProps {
  width: number
  height: number
  state: OrbState
  geometry?: DotGeometry | null
  demo?: boolean
  density?: number
  style?: StyleProp<ViewStyle>
}

// Deterministic PRNG (mulberry32) — the static frame must be stable across
// re-renders with the same key.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface StaticDot {
  x: number
  y: number
  size: number
  alpha: number
}

const OFFSCREEN = -9999

function settleField(
  width: number,
  height: number,
  state: OrbState,
  geometry: DotGeometry | null,
  demo: boolean,
  density: number,
): StaticDot[] {
  const n = targetDotCount(width * height, density)
  const sim = makeDotSim(n, width, height)
  sim.state = state
  sim.geoOverride = geometry
  sim.demo = demo
  // Deterministic re-seed (same distribution as reseedSim, fixed PRNG).
  const rnd = mulberry32(42)
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1
    const ph = rnd() * Math.PI * 2
    const rr = Math.sqrt(Math.max(0, 1 - u * u))
    sim.rx[i] = Math.cos(ph) * rr
    sim.ry[i] = u
    sim.rz[i] = Math.sin(ph) * rr
    sim.seed[i] = rnd()
    const k = 1.8 + rnd() * 0.9
    sim.px[i] = sim.rx[i] * k
    sim.py[i] = sim.ry[i] * k
    sim.pz[i] = sim.rz[i] * k
  }
  const level = demo ? 0.4 : 0.05
  for (let f = 0; f < 90; f++) {
    stepDotSim(sim, f / 60, 1 / 60, level)
  }
  // Collect from the binned outputs (position only) with exact web-curve
  // alpha/size per dot's depth band midpoint.
  const cfg = STATE_CFG[state]
  const R = Math.min(width, height) * 0.36
  const dotBase = Math.max(0.8, Math.min(2.4, R * 0.016)) * cfg.dot
  const dots: StaticDot[] = []
  for (let layer = 0; layer < 3; layer++) {
    const bin = layer === 0 ? sim.bin0 : layer === 1 ? sim.bin1 : sim.bin2
    const count = sim.binCount[layer]
    for (let j = 0; j < count; j++) {
      const x = bin[2 * j]
      const y = bin[2 * j + 1]
      if (x === OFFSCREEN) continue
      dots.push({ x, y, size: dotBase * [0.8, 0.97, 1.14][layer], alpha: cfg.alpha * LAYER_ALPHA[layer] })
    }
  }
  return dots
}

export function DotFieldStatic({ width, height, state, geometry = null, demo = false, density = 1, style }: DotFieldStaticProps) {
  const { dark } = useTheme()
  const ink = dark ? '#f5f5f5' : '#101010'
  const dots = useMemo(
    () => settleField(width, height, state, geometry, demo, density),
    [width, height, state, geometry, demo, density],
  )
  return (
    <View pointerEvents="none" style={[{ width, height, overflow: 'hidden' }, style]}>
      {dots.map((d, i) => {
        const s = Math.max(2, d.size * 2)
        return (
          <View
            key={i}
            style={{
              position: 'absolute',
              left: d.x - s / 2,
              top: d.y - s / 2,
              width: s,
              height: s,
              borderRadius: s / 2,
              backgroundColor: ink,
              opacity: Math.max(0.04, Math.min(1, d.alpha)),
            }}
          />
        )
      })}
    </View>
  )
}
