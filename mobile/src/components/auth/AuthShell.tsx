// Shared, keyboard-aware layout for auth screens.

import React, { useEffect, useState } from 'react'
import { Animated, Easing, Keyboard, Pressable, View } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useTheme } from '../../theme/ThemeProvider'
import { WEB_URL } from '../../config/env'
import { BrandWord } from '../brand/Brand'
import { CenteredFormScreen } from '../ui/CenteredFormScreen'
import { Button, OLText } from '../ui/primitives'
import { RADIUS, TOUCH } from '../../theme/tokens'
import * as Linking from 'expo-linking'

type AuthMode = 'login' | 'register'

export function AuthShell({ title, children, description, mode, onSwitch }: {
  title: string
  description?: string
  mode?: AuthMode
  onSwitch?: () => void
  children: React.ReactNode
}) {
  const { c } = useTheme()
  return (
    <CenteredFormScreen liftOnKeyboard={!!mode}>
      <View accessible accessibilityLabel="OpenLife" style={{ alignSelf: 'flex-start', marginLeft: 4 }}>
        <BrandWord width={106} color={c.ink} />
      </View>
      <View style={{
        backgroundColor: c.surface, borderColor: c.borderSubtle, borderWidth: 1,
        borderRadius: 24, padding: 18, gap: 18,
      }}>
        {mode && onSwitch ? <AuthModeSwitch mode={mode} onSwitch={onSwitch} /> : null}
        {description ? (
          <View style={{ gap: 5 }}>
            <OLText variant="title">{title}</OLText>
            <OLText variant="sub" color={c.muted}>{description}</OLText>
          </View>
        ) : null}
        {children}
      </View>
      {WEB_URL ? (
        <View accessibilityLabel="Правовая информация" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 }}>
          {(['terms', 'privacy-policy', 'contact'] as const).map(p => {
            const label = p === 'terms' ? 'Условия' : p === 'privacy-policy' ? 'Конфиденциальность' : 'Контакты'
            return (
              <Pressable
                key={p}
                accessibilityRole="link"
                style={{ minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 6 }}
                onPress={() => {
                  void Linking.openURL(`${WEB_URL}/${p}`).catch(() => {})
                }}
              >
                <OLText variant="meta" color={c.muted}>{label}</OLText>
              </Pressable>
            )
          })}
        </View>
      ) : null}
    </CenteredFormScreen>
  )
}

function AuthModeSwitch({ mode, onSwitch }: { mode: AuthMode; onSwitch: () => void }) {
  const { c } = useTheme()
  return (
    <View accessibilityRole="tablist" style={{
      flexDirection: 'row', gap: 4, padding: 4, borderRadius: RADIUS.md,
      backgroundColor: c.bg, borderWidth: 1, borderColor: c.borderSubtle,
    }}>
      {(['login', 'register'] as const).map(value => {
        const selected = mode === value
        return (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={selected ? undefined : () => {
              Keyboard.dismiss()
              onSwitch()
            }}
            style={({ pressed }) => ({
              flex: 1, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center',
              borderRadius: RADIUS.sm, paddingHorizontal: 4, paddingVertical: 4,
              backgroundColor: selected ? c.fill : 'transparent', opacity: pressed ? 0.7 : 1,
            })}
          >
            <OLText variant="subStrong" color={selected ? c.ink : c.muted} style={{ textAlign: 'center' }}>
              {value === 'login' ? 'Вход' : 'Регистрация'}
            </OLText>
          </Pressable>
        )
      })}
    </View>
  )
}

export function AuthSubmit({ label, busyLabel, busy, enabled, onPress }: {
  label: string
  busyLabel: string
  busy: boolean
  enabled: boolean
  onPress: () => void
}) {
  return (
    <View>
      <Button
        fullWidth
        disabled={!enabled || busy}
        accessibilityState={{ busy, disabled: busy || !enabled }}
        accessibilityLiveRegion="polite"
        onPress={onPress}
        style={busy ? { minHeight: 50, paddingHorizontal: 48, opacity: 0.85 } : { minHeight: 50 }}
      >
        {busy ? busyLabel : label}
      </Button>
      {busy ? <AuthLoadingDots /> : null}
    </View>
  )
}

function AuthLoadingDots() {
  const { c } = useTheme()
  const reduceMotion = useReducedMotion()
  const [progress] = useState(() => new Animated.Value(0))

  useEffect(() => {
    if (reduceMotion) return
    const pulse = Animated.loop(Animated.timing(progress, {
      toValue: 1,
      duration: 900,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    }))
    pulse.start()
    return () => pulse.stop()
  }, [progress, reduceMotion])

  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ position: 'absolute', top: 0, bottom: 0, right: 14, flexDirection: 'row', alignItems: 'center', gap: 3 }}
    >
      {[0.2, 0.42, 0.64].map(peak => (
        <Animated.View key={peak} style={{
          width: 4, height: 4, borderRadius: 2, backgroundColor: c.invertedInk,
          opacity: reduceMotion ? 0.7 : progress.interpolate({
            inputRange: [0, peak - 0.18, peak, peak + 0.18, 1],
            outputRange: [0.35, 0.35, 1, 0.35, 0.35],
          }),
        }} />
      ))}
    </View>
  )
}
