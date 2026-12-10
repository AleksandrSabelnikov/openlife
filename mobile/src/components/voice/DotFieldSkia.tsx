// DotField — Skia renderer (the brand voice visualization).
//
// Architecture (mirrors web/src/motion/particles.ts + audio-signal.ts):
//   - one shared DotSim (dotSim.ts) holds the point field; a
//     useFrameCallback (UI thread) steps it every frame — geometry easing,
//     yaw, audio deformation from the live signal;
//   - the projected dots are binned into three depth layers; each layer is
//     one <Points> node (one paint) fed by a usePointBuffer whose modifier
//     (a worklet running every frame) copies the layer's bin into a
//     pre-allocated SkPoint buffer — zero allocation in the frame loop;
//   - depth shading = three opacity/size steps (web's continuous
//     (0.34+0.66·depth) / (0.72+0.5·depth) curves at band midpoints).
//
// The searching sweep and error flicker are per-dot alpha modulations on
// web; here they approximate as a whole-field opacity pulse driven by the
// same frame clock (documented simplification, visually equivalent at a
// glance).
//
// This module is imported lazily (require behind hasSkia()) — see skiaGuard.

import React, { useEffect, useMemo } from 'react'
import { Canvas, Points } from '@shopify/react-native-skia'
import { AppState } from 'react-native'
import { useIsFocused } from 'expo-router'
import { useDerivedValue, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { useTheme } from '../../theme/ThemeProvider'
import { audioSignal, demoSignal } from '../../services/audio/meter'
import {
  LAYER_ALPHA, STATE_CFG,
  type DotGeometry, type DotSim, type OrbState,
  layerStyles, makeDotSim, scatterSim,
  stepDotSim, targetDotCount,
} from './dotSim'

interface DotFieldSkiaProps {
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

function useLayer(simulation:SharedValue<DotSim>, layer:number) {
  return useDerivedValue(()=>{
    const sim=simulation.get()
    const bin=layer===0?sim.bin0:layer===1?sim.bin1:sim.bin2
    // SkPoint has readonly x/y (getter-only host objects on web). Pass value
    // objects for just the occupied slots, never mutate an Skia.Point().
    return Array.from({length:sim.binCount[layer]},(_,i)=>({x:bin[2*i],y:bin[2*i+1]}))
  })
}

export function DotFieldSkia({ width, height, state, geometry = null, demo = false, density = 1 }: DotFieldSkiaProps) {
  const { dark } = useTheme()
  const ink = dark ? '#f5f5f5' : '#101010'

  const n = useMemo(() => targetDotCount(width * height, density), [width, height, density])

  const initial = useMemo(() => {
    const sim = makeDotSim(n, width, height)
    sim.state = state
    sim.geoOverride = geometry
    sim.demo = demo
    if (STATE_CFG[state].geo === 'assembly') scatterSim(sim, 2.0)
    return sim
  }, [n, width, height, state, geometry, demo])
  const simulation = useSharedValue(initial)
  useEffect(() => { simulation.set(initial) }, [simulation, initial])
  const focused = useIsFocused()
  const meter = useSharedValue(0)
  useEffect(()=>{
    meter.set(0)
    if(focused && !demo && (state==='recording' || state==='listening')){
      return audioSignal.subscribeMeter(v=>meter.set(v))
    }
  },[meter,focused,demo,state])

  // Per-layer opacity = base(state) × field pulse (searching sweep / error
  // flicker approximation). One shared value per layer, driven per frame.
  const pulse0 = useSharedValue(0.5)
  const pulse1 = useSharedValue(0.5)
  const pulse2 = useSharedValue(0.5)

  const frames = useFrameCallback((info) => {
    'worklet'
    const dt = Math.min(0.05, Math.max(0.001, (info.timeSincePreviousFrame ?? 16) / 1000))
    const t = info.timeSinceFirstFrame / 1000
    simulation.modify(sim => {
      'worklet'
      const level = sim.demo ? demoSignal(t) : meter.get()
      if (sim.state !== 'disabled') stepDotSim(sim, t, dt, level)
      return sim
    })

    let f = 1
    if (state === 'searching') f = 0.55 + 0.45 * Math.sin(t * 2.6)
    else if (state === 'error') f = 0.925 + 0.075 * Math.sin(t * 1.2)
    const base = STATE_CFG[state].alpha
    pulse0.value = Math.max(0.04, Math.min(1, base * LAYER_ALPHA[0] * f))
    pulse1.value = Math.max(0.04, Math.min(1, base * LAYER_ALPHA[1] * f))
    pulse2.value = Math.max(0.04, Math.min(1, base * LAYER_ALPHA[2] * f))
  }, false)
  useEffect(()=>{
    frames.setActive(focused && AppState.currentState==='active')
    const sub=AppState.addEventListener('change',s=>frames.setActive(focused && s==='active'))
    return ()=>{sub.remove();frames.setActive(false)}
  },[frames,focused])

  // Three depth layers, one immutable value array per Points node.
  const layer0 = useLayer(simulation,0)
  const layer1 = useLayer(simulation,1)
  const layer2 = useLayer(simulation,2)

  // Per-layer stroke width (point size) — changes only with state/size.
  const styles = layerStyles(state, width, height)
  const layers = [layer0, layer1, layer2]
  const pulses = [pulse0, pulse1, pulse2]

  return (
    <Canvas style={{ width, height }}>
      {[0, 1, 2].map(i => (
        <Points
          key={i}
          mode="points"
          points={layers[i]}
          strokeWidth={styles.width[i]}
          color={ink}
          opacity={pulses[i] as unknown as number}
        />
      ))}
    </Canvas>
  )
}
