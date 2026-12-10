import React, { useEffect, useState } from 'react'
import { Animated, Easing, Keyboard, Platform, ScrollView } from 'react-native'
import { KeyboardScreen, formScroll } from './KeyboardScreen'
import { useReducedMotion } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '../../theme/ThemeProvider'

/** Shared keyboard and scroll behavior for short forms such as auth and onboarding. */
export function CenteredFormScreen({ children, liftOnKeyboard = false }: {
  children: React.ReactNode
  liftOnKeyboard?: boolean
}) {
  const { c } = useTheme()
  const reduceMotion = useReducedMotion()
  const [offset] = useState(() => new Animated.Value(0))

  useEffect(() => {
    if (!liftOnKeyboard || reduceMotion || Platform.OS === 'web') return

    // The avoiding view reserves the actual keyboard inset. The short
    // native lift responds to focus without changing the scroll offset.
    const move = (toValue: number) => {
      Animated.timing(offset, {
        toValue, duration: 150, easing: Easing.out(Easing.cubic),
        useNativeDriver: true, isInteraction: false,
      }).start()
    }

    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => move(-10))
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => move(0))
    return () => {
      show.remove()
      hide.remove()
      offset.stopAnimation()
      offset.setValue(0)
    }
  }, [liftOnKeyboard, offset, reduceMotion])

  return (
    <KeyboardScreen>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top', 'bottom']}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            flexGrow: 1, paddingHorizontal: 20, paddingVertical: 20, justifyContent: 'center',
          }}
          {...formScroll}
        >
          <Animated.View style={{
            width: '100%', maxWidth: 440, alignSelf: 'center', gap: 16,
            transform: [{ translateY: offset }],
          }}>
            {children}
          </Animated.View>
        </ScrollView>
      </SafeAreaView>
    </KeyboardScreen>
  )
}
