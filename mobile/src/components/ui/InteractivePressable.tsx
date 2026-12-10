import React, { useEffect, useState } from 'react'
import { Animated, Easing, Pressable, StyleSheet, type PressableProps } from 'react-native'
import { feedback as pulse } from '../../services/haptics'
import { SPEED } from '../../theme/tokens'
import { useReducedMotion } from 'react-native-reanimated'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

type Props = Omit<PressableProps, 'children'> & {
  children: React.ReactNode
  feedback?: 'selection' | 'light'
  pressedScale?: number
}

/** Native-driver feedback; business callbacks run immediately on a valid press. */
export function InteractivePressable({
  children, disabled, feedback, pressedScale = 0.97, style, onPress, onPressIn, onPressOut, ...rest
}: Props) {
  const reduceMotion = useReducedMotion()
  const [pressed, setPressed] = useState(false)
  const [scale] = useState(() => new Animated.Value(1))

  useEffect(() => {
    if (disabled || reduceMotion) scale.setValue(1)
    return () => scale.stopAnimation()
  }, [disabled, reduceMotion, scale])

  function move(toValue: number, duration: number) {
    if (reduceMotion) return
    Animated.timing(scale, {
      toValue, duration, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    }).start()
  }

  const resolved = StyleSheet.flatten(typeof style === 'function' ? style({ pressed: pressed && !disabled }) : style)

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      style={[
        resolved,
        !reduceMotion && (!resolved?.transform || Array.isArray(resolved.transform)) ? {
          transform: [...(Array.isArray(resolved?.transform) ? resolved.transform : []), { scale }],
        } : null,
      ]}
      onPressIn={event => {
        setPressed(true)
        move(pressedScale, SPEED.instant)
        onPressIn?.(event)
      }}
      onPressOut={event => {
        setPressed(false)
        move(1, SPEED.fast)
        onPressOut?.(event)
      }}
      onPress={onPress ? event => {
        if (feedback) pulse(feedback)
        onPress(event)
      } : undefined}
    >
      {children}
    </AnimatedPressable>
  )
}
