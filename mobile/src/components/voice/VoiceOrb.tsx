import React, { memo, useEffect, useState } from 'react'
import { Animated, Easing, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useIsFocused } from 'expo-router'
import { useReducedMotion } from 'react-native-reanimated'
import { audioSignal } from '../../services/audio/meter'
import { useTheme } from '../../theme/ThemeProvider'
import type { OrbState } from './dotSim'

const wave = 'M0 50 C20 50 22 47 37 50 S56 62 68 50 S87 16 101 50 S123 90 140 50 S160 23 173 50 S195 65 211 50 S237 50 260 50'
/** Transform three static vector layers from one microphone subscription. */
export const VoiceOrb = memo(function VoiceOrb({ size, state, still = false }: {
  size: number
  state: OrbState
  still?: boolean
}) {
  const { c } = useTheme()
  const focused = useIsFocused()
  const reduceMotion = useReducedMotion()
  const [level] = useState(() => new Animated.Value(0))

  useEffect(() => {
    if (!focused || reduceMotion || still) return
    const reset = () => {
      level.stopAnimation()
      level.setValue(0)
    }
    if (state === 'recording') {
      let previous = 0
      const unsubscribe = audioSignal.subscribeMeter(target => {
        if (Math.abs(target - previous) < 0.015) return
        Animated.timing(level, {
          toValue: target, duration: target > previous ? 85 : 185,
          easing: Easing.out(Easing.quad), useNativeDriver: true, isInteraction: false,
        }).start()
        previous = target
      })
      return () => { unsubscribe(); reset() }
    }
    if (state !== 'connecting') return
    const duration = 850
    const timing = (toValue: number) => Animated.timing(level, {
      toValue, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false,
    })
    const motion = Animated.loop(Animated.sequence([timing(0.35), timing(0)]))
    motion.start()
    return () => {
      motion.stop()
      reset()
    }
  }, [focused, level, reduceMotion, state, still])

  return (
    <View pointerEvents="none" aria-hidden style={{ width: size, height: size * 0.65, alignItems: 'center', justifyContent: 'center' }}>
      {[0.45, 0.72, 1].map((gain, i) => (
        <Animated.View key={gain} style={{
          position: 'absolute', width: '100%', height: '100%', opacity: 0.25 + i * 0.3,
          transform: [{ scaleY: level.interpolate({ inputRange: [0, 1], outputRange: [
            still || state === 'recording' || state === 'connecting' ? 0.08 : 0.36 * gain,
            0.2 + gain,
          ] }) }],
        }}>
          <Svg width="100%" height="100%" viewBox="0 0 260 100" preserveAspectRatio="none">
            <Path d={wave} fill="none" stroke={c.ink} strokeWidth={2} vectorEffect="non-scaling-stroke"
              transform={`translate(${4 * i} ${i - 1}) scale(${1 - i * 0.016} 1)`} />
          </Svg>
        </Animated.View>
      ))}
    </View>
  )
})
