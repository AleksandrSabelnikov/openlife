// Form controls: Input, Switch, Select (segmented), Composer, BottomSheet,
// Modal, Toast. Ported from web controls + iOS-native feel (PHASE 3/8/13).

import React, { useCallback, useEffect, useState } from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  useWindowDimensions,
  Modal as RNModal,
  Pressable,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Animated, {
  Easing,
  FadeInUp,
  useAnimatedStyle,
  useSharedValue,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '../../theme/ThemeProvider'
import { RADIUS, SPEED, TOUCH } from '../../theme/tokens'
import { OLText } from './primitives'
import { feedback } from '../../services/haptics'

// ---------- Input ----------

export interface InputProps extends Omit<TextInputProps, 'style'> {
  inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>
  label?: string
  error?: string | null
  containerStyle?: StyleProp<ViewStyle>
  inputStyle?: StyleProp<ViewStyle>
  leading?: React.ReactNode
  trailing?: React.ReactNode
}

export function Input({
  label,
  error,
  containerStyle,
  inputStyle,
  leading,
  trailing,
  inputRef,
  ...rest
}: InputProps) {
  const { c, fontScale } = useTheme()
  return (
    <View style={[{ gap: 6 }, containerStyle]}>
      {label ? (
        <OLText variant="caption" color={c.muted}>
          {label}
        </OLText>
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          minHeight: TOUCH,
          borderRadius: RADIUS.sm,
          borderWidth: 1,
          borderColor: error ? c.danger : c.border,
          backgroundColor: c.fill,
          paddingHorizontal: 12,
        }}
      >
        {leading}
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          placeholderTextColor={c.faint}
          style={[
            { flex: 1 },
            {
              minHeight: TOUCH - 8,
              fontSize: 16 * fontScale,
              lineHeight: 22 * fontScale,
              color: c.ink,
              padding: 0,
            },
            inputStyle,
          ]}
          {...rest}
        />
        {trailing}
      </View>
      {error ? (
        <OLText variant="caption" color={c.danger}>
          {error}
        </OLText>
      ) : null}
    </View>
  )
}

// ---------- Switch ----------

export function SwitchRow({
  label,
  hint,
  value,
  onValueChange,
  disabled = false,
}: {
  label: string
  hint?: string
  value: boolean
  onValueChange: (v: boolean) => void
  disabled?: boolean
}) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        feedback('selection')
        onValueChange(!value)
      }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: TOUCH,
        paddingHorizontal: 16,
        paddingVertical: 10,
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <OLText variant="sub">{label}</OLText>
        {hint ? (
          <OLText variant="caption" color={c.muted}>
            {hint}
          </OLText>
        ) : null}
      </View>
      <View
        style={{
          width: 51,
          height: 31,
          borderRadius: 16,
          backgroundColor: value ? c.surfaceInverted : c.surfaceHover,
          padding: 2,
          justifyContent: value ? 'flex-end' : 'flex-start',
          flexDirection: 'row',
        }}
      >
        <View
          style={{
            width: 27,
            height: 27,
            borderRadius: 14,
            backgroundColor: value ? c.invertedInk : c.bg2,
          }}
        />
      </View>
    </Pressable>
  )
}

// ---------- Segmented control ----------

export interface Segment<T extends string> {
  value: T
  label: string
}

export function Segmented<T extends string>({
  segments,
  value,
  onChange,
  disabled = false,
  style,
}: {
  segments: Segment<T>[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const { c } = useTheme()
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          borderRadius: RADIUS.sm,
          backgroundColor: c.fill,
          padding: 2,
          borderWidth: 1,
          borderColor: c.borderSubtle,
        },
        style,
      ]}
    >
      {segments.map(seg => {
        const active = seg.value === value
        return (
          <Pressable
            key={seg.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            onPress={() => {
              feedback('selection')
              onChange(seg.value)
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: TOUCH,
              borderRadius: RADIUS.xs,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: active ? c.surfaceInverted : 'transparent',
              paddingHorizontal: 8,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <OLText variant="caption" color={active ? c.invertedInk : c.muted}>
              {seg.label}
            </OLText>
          </Pressable>
        )
      })}
    </View>
  )
}

// ---------- BottomSheet ----------

export function BottomSheet({
  open,
  onClose,
  title,
  children,
  style,
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const reduceMotion = useReducedMotion()
  const translateY = useSharedValue(24)

  useEffect(() => {
    if (open) {
      translateY.value = withTiming(0, { duration: reduceMotion ? 0 : SPEED.sheet, easing: Easing.out(Easing.quad) })
    } else {
      translateY.value = reduceMotion ? 0 : 24
    }
  }, [open, translateY, reduceMotion])

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }))

  if (!open) return null

  return (
    <RNModal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
    <KeyboardAvoidingView behavior="padding" enabled={Platform.OS !== 'web'} style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Pressable
        accessibilityLabel="Закрыть"
        accessibilityRole="button"
        onPress={onClose}
        style={{
          position: 'absolute',
          inset: 0,
          backgroundColor: c.scrim,
        }}
      />
      <Animated.View
        style={[
          {
            backgroundColor: c.surface,
            borderTopLeftRadius: RADIUS.lg,
            borderTopRightRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: c.borderSubtle,
            borderBottomWidth: 0,
            paddingBottom: Math.max(insets.bottom, 12),
            maxHeight: '80%',
          },
          style,
          sheetStyle,
        ]}
      >
        <View
          style={{
            width: 36,
            height: 4,
            borderRadius: 2,
            backgroundColor: c.border,
            alignSelf: 'center',
            marginTop: 8,
            marginBottom: 4,
          }}
        />
        {title ? (
          <OLText variant="heading" style={{ paddingHorizontal: 20, paddingVertical: 8 }}>
            {title}
          </OLText>
        ) : null}
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: Math.max(100, (height - insets.top - insets.bottom) * 0.65) }}>
          {children}
        </ScrollView>
      </Animated.View>
    </KeyboardAvoidingView>
    </RNModal>
  )
}

// ---------- Modal (centered dialog) ----------

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
}) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <RNModal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View
        style={{
          flex: 1,
          backgroundColor: c.scrim,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: 420,
            backgroundColor: c.surface,
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: c.border,
            padding: 20,
            gap: 12,
          }}
        >
          {title ? <OLText variant="title">{title}</OLText> : null}
          {children}
        </View>
      </View>
    </RNModal>
  )
}

// ---------- Toast (imperative, top of screen) ----------

export type ToastKind = 'info' | 'error' | 'success'

type ToastState = { id: number; text: string; kind: ToastKind } | null

let toastListener: ((t: ToastState) => void) | null = null
let toastState: ToastState = null
let toastId = 0
let toastTimer: ReturnType<typeof setTimeout> | null = null

export function toast(text: string, kind: ToastKind = 'info', ms = 3200): void {
  toastState = { id: ++toastId, text, kind }
  toastListener?.(toastState)
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastState = null
    toastListener?.(null)
  }, ms)
}

/** Mount once at the root; renders the current toast. */
export function ToastHost() {
  const { c } = useTheme()
  const [state, setState] = useState<ToastState>(null)
  useEffect(() => {
    toastListener = setState
    return () => {
      toastListener = null
    }
  }, [])
  if (!state) return null
  const bg = state.kind === 'error' ? c.danger : c.surfaceInverted
  const fg = state.kind === 'error' ? '#151515' : c.invertedInk
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }}
    >
      <Animated.View
        key={state.id}
        entering={FadeInUp.springify().damping(20)}
        style={{
          marginTop: 54,
          marginHorizontal: 24,
          borderRadius: RADIUS.pill,
          backgroundColor: bg,
          paddingHorizontal: 16,
          paddingVertical: 10,
          maxWidth: '85%',
        }}
      >
        <OLText variant="caption" color={fg} numberOfLines={2}>
          {state.text}
        </OLText>
      </Animated.View>
    </View>
  )
}

// ---------- Composer (chat input) ----------

export interface ComposerProps {
  value: string
  onChangeText: (t: string) => void
  onSubmit: () => void
  onCancel?: () => void
  disabled?: boolean
  /** Max characters; counter shows when near the limit (web: 1200). */
  maxLength?: number
  placeholder?: string
  /** Show cancel (stop) instead of send. */
  cancelling?: boolean
  onAccessoryRight?: () => void
  accessoryRight?: React.ReactNode
}

/**
 * Native composer: multiline, auto-height, keyboard-aware, haptic send.
 * Mirrors web .composer: rounded field, send/cancel button on the right.
 */
export function Composer({
  value,
  onChangeText,
  onSubmit,
  onCancel,
  disabled = false,
  maxLength = 1200,
  placeholder = 'Спросите о ваших разговорах…',
  cancelling = false,
  accessoryRight,
  onAccessoryRight,
}: ComposerProps) {
  const { c, fontScale } = useTheme()

  const handleSend = useCallback(() => {
    if (!value.trim()) return
    feedback('light')
    onSubmit()
  }, [value, onSubmit])

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 8,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: RADIUS.card,
        backgroundColor: c.fill,
        paddingHorizontal: 10,
        paddingVertical: 6,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {accessoryRight ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Дополнительно"
          onPress={onAccessoryRight}
          hitSlop={8}
          style={{ padding: 4 }}
        >
          {accessoryRight}
        </Pressable>
      ) : null}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onEndEditing={() => {
          if (value.trim()) handleSend()
        }}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        multiline
        maxLength={maxLength}
        editable={!disabled}
        scrollEnabled
        style={{
          flex: 1,
          maxHeight: 140,
          minHeight: 24,
          fontSize: 16 * fontScale,
          lineHeight: 22 * fontScale,
          color: c.ink,
          paddingVertical: 6,
        }}
        accessibilityLabel="Ваш вопрос"
      />
      {cancelling ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Остановить"
          onPress={() => {
            Keyboard.dismiss()
            onCancel?.()
          }}
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: c.surfaceInverted,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View
            style={{
              width: 12,
              height: 12,
              borderRadius: 2,
              backgroundColor: c.invertedInk,
            }}
          />
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Отправить"
          disabled={!value.trim() || disabled}
          onPress={() => {
            Keyboard.dismiss()
            handleSend()
          }}
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: value.trim() && !disabled ? c.surfaceInverted : c.surfaceHover,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <OLText variant="subStrong" color={value.trim() && !disabled ? c.invertedInk : c.faint}>
            ↑
          </OLText>
        </Pressable>
      )}
    </View>
  )
}
