// Core UI primitives (PHASE 3). Monochrome, token-driven, accessible.
// Only components actually used by the product are created (directive rule).

import React from 'react'
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { RADIUS, SPEED, TOUCH, TYPE } from '../../theme/tokens'
import type { FontName } from '../../theme/fonts'
import { FONT } from '../../theme/fonts'
import { InteractivePressable } from './InteractivePressable'

// ---------- Text ----------

export type TextVariant = keyof typeof TYPE

export interface OLTextProps {
  children: React.ReactNode
  variant?: TextVariant
  color?: string
  family?: FontName
  style?: StyleProp<TextStyle>
  numberOfLines?: number
  selectable?: boolean
  accessibilityLabel?: string
  /** Live-region semantics for status text (web role=status/role=alert). */
  accessibilityLiveRegion?: 'none' | 'polite' | 'assertive'
}

export function OLText({
  children,
  variant = 'body',
  color,
  family,
  style,
  numberOfLines,
  selectable,
  accessibilityLabel,
  accessibilityLiveRegion,
}: OLTextProps) {
  const { c, fontScale } = useTheme()
  // Fallback на body: неизвестный variant не должен ронять экран
  // (тип TextVariant это уже ловит на этапе компиляции).
  const spec = TYPE[variant] ?? TYPE.body
  const fam =
    family ??
    (spec.mono
      ? spec.weight === 'medium'
        ? FONT.monoMedium
        : FONT.mono
      : spec.weight === 'semibold'
        ? FONT.semibold
        : spec.weight === 'bold'
          ? FONT.bold
          : spec.weight === 'medium'
            ? FONT.medium
            : FONT.regular)
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion={accessibilityLiveRegion}
      style={[
        {
          fontSize: spec.fontSize * fontScale,
          lineHeight: spec.lineHeight * fontScale,
          fontFamily: fam,
          color: color ?? c.ink,
          includeFontPadding: false,
        },
        style,
      ]}
    >
      {children}
    </Text>
  )
}

// ---------- Surface (card) ----------

export interface SurfaceProps {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  bordered?: boolean
  filled?: boolean
  inverted?: boolean
  radius?: number
  onPressIn?: () => void
  onPressOut?: () => void
  accessibilityLabel?: string
}

/** A card panel: surface color, 1px delicate border (web .card). */
export function Surface({
  children,
  style,
  bordered = true,
  filled = false,
  inverted = false,
  radius = RADIUS.card,
  onPressIn,
  onPressOut,
  accessibilityLabel,
}: SurfaceProps) {
  const { c } = useTheme()
  const bg = inverted ? c.surfaceInverted : filled ? c.fill : c.surface
  const handleRelease = () => { if (onPressOut) onPressOut() }
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      onStartShouldSetResponder={() => (onPressIn ? true : false)}
      onResponderGrant={onPressIn}
      onResponderRelease={handleRelease}
      onResponderTerminate={handleRelease}
      style={[
        {
          backgroundColor: bg,
          borderRadius: radius,
          borderWidth: bordered ? 1 : 0,
          borderColor: inverted ? 'transparent' : c.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}

// ---------- Button ----------

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger'

export interface ButtonProps extends Omit<PressableProps, 'children'> {
  children: React.ReactNode
  variant?: ButtonVariant
  disabled?: boolean
  loading?: boolean
  fullWidth?: boolean
  /** haptic: light (default for primary), none for ghost. */
  haptic?: boolean
}

export function Button({
  children,
  variant = 'primary',
  disabled = false,
  loading = false,
  fullWidth = false,
  haptic = true,
  style,
  onPress,
  ...rest
}: ButtonProps) {
  const { c } = useTheme()
  const colors =
    variant === 'accent' || variant === 'primary'
      ? { bg: c.surfaceInverted, fg: c.invertedInk }
      : variant === 'secondary'
        ? { bg: c.fill, fg: c.ink }
        : variant === 'danger'
          ? { bg: 'transparent', fg: c.danger }
          : { bg: 'transparent', fg: c.ink }
  const inactive = disabled || loading
  return (
    <InteractivePressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={inactive ? undefined : onPress}
      feedback={haptic && variant !== 'ghost' ? (variant === 'primary' || variant === 'accent' ? 'light' : 'selection') : undefined}
      style={state => [
        {
          minHeight: TOUCH, borderRadius: RADIUS.md, flexDirection: 'row',
          alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16,
          backgroundColor: colors.bg, opacity: inactive ? 0.5 : state.pressed ? 0.84 : 1,
          width: fullWidth ? '100%' : undefined,
        },
        typeof style === 'function' ? style(state) : style,
      ]}
      {...rest}
    >
      {loading ? <ActivityIndicator size="small" color={colors.fg} /> : null}
      {React.Children.map(children, child =>
        typeof child === 'string' || typeof child === 'number'
          ? <OLText variant="subStrong" color={colors.fg} style={{ textAlign: 'center', flexShrink: 1 }}>{child}</OLText>
          : child,
      )}
    </InteractivePressable>
  )
}

// ---------- IconButton ----------

export interface IconButtonProps extends Omit<PressableProps, 'children'> {
  label: string
  size?: number
  color?: string
  badge?: number
  haptic?: boolean
}

/** 44×44 hit target, 20pt icon (PHASE 3: touch + icon size consistency). */
export function IconButton({
  label,
  size = 20,
  color,
  badge = 0,
  haptic = true,
  style,
  onPress,
  disabled,
  children,
  ...rest
}: IconButtonProps & { children: React.ReactNode }) {
  const { c } = useTheme()
  return (
    <InteractivePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      feedback={haptic ? 'selection' : undefined}
      pressedScale={0.92}
      hitSlop={6}
      style={state => [
        {
          width: TOUCH, height: TOUCH, borderRadius: RADIUS.sm,
          alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent',
          opacity: disabled ? 0.4 : state.pressed ? 0.7 : 1,
        },
        typeof style === 'function' ? style(state) : style,
      ]}
      {...rest}
    >
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {children}
      </View>
      {badge > 0 && (
        <View
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            minWidth: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: c.surfaceInverted,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 3,
          }}
        >
          <Text
            style={{
              color: c.invertedInk,
              fontSize: 10,
              fontFamily: FONT.semibold,
              includeFontPadding: false,
            }}
          >
            {badge > 9 ? '9+' : badge}
          </Text>
        </View>
      )}
    </InteractivePressable>
  )
}

// ---------- Divider ----------

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme()
  return <View style={[{ height: 1, backgroundColor: c.borderSubtle }, style]} />
}

// ---------- Skeleton ----------

/** Placeholder shimmer block for loading states (web .skeleton). */
export function Skeleton({
  width,
  height = 16,
  radius = RADIUS.xs,
  style,
}: {
  width: number | string
  height?: number
  radius?: number
  style?: StyleProp<ViewStyle>
}) {
  const { c } = useTheme()
  return (
    <View
      accessibilityElementsHidden
      style={[
        { width, height, borderRadius: radius, backgroundColor: c.surface2 },
        style,
      ]}
    />
  )
}

// ---------- Spinner ----------

export function Spinner({ label, size = 'small' }: { label?: string; size?: 'small' | 'large' }) {
  const { c } = useTheme()
  return (
    <View
      accessibilityLabel={label ?? 'Загрузка'}
      accessibilityRole="progressbar"
      style={{ alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <ActivityIndicator size={size} color={c.muted} />
      {label ? (
        <OLText variant="caption" color={c.muted} style={{ marginTop: 8 }}>
          {label}
        </OLText>
      ) : null}
    </View>
  )
}

// ---------- EmptyState / ErrorState ----------

export function EmptyState({
  title,
  hint,
  icon,
  action,
  style,
}: {
  title: string
  hint?: string
  icon?: React.ReactNode
  action?: React.ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const { c } = useTheme()
  return (
    <View
      style={[
        {
          alignItems: 'center',
          justifyContent: 'center',
          paddingVertical: 48,
          paddingHorizontal: 24,
          gap: 8,
        },
        style,
      ]}
    >
      {icon ? (
        <View style={{ opacity: 0.5, marginBottom: 8 }}>{icon}</View>
      ) : null}
      <OLText variant="subStrong" color={c.muted} style={{ textAlign: 'center' }}>
        {title}
      </OLText>
      {hint ? (
        <OLText variant="caption" color={c.faint} style={{ textAlign: 'center' }}>
          {hint}
        </OLText>
      ) : null}
      {action ? <View style={{ marginTop: 12 }}>{action}</View> : null}
    </View>
  )
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = 'Повторить',
  style,
}: {
  message: string
  onRetry?: () => void
  retryLabel?: string
  style?: StyleProp<ViewStyle>
}) {
  const { c } = useTheme()
  return (
    <View
      style={[
        { alignItems: 'center', paddingVertical: 32, paddingHorizontal: 24, gap: 12 },
        style,
      ]}
    >
      <OLText variant="sub" color={c.muted} style={{ textAlign: 'center' }}>
        {message}
      </OLText>
      {onRetry ? (
        <Button variant="secondary" onPress={onRetry} style={{ minWidth: 120 }}>
          {retryLabel}
        </Button>
      ) : null}
    </View>
  )
}

// ---------- StatusIndicator ----------

export type StatusTone = 'idle' | 'active' | 'error' | 'done'

export function StatusIndicator({
  tone,
  label,
  pulsing = false,
}: {
  tone: StatusTone
  label?: string
  pulsing?: boolean
}) {
  const { c } = useTheme()
  const color =
    tone === 'active' ? c.ink : tone === 'error' ? c.danger : tone === 'done' ? c.success : c.faint
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View
        accessibilityLabel={label}
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: color,
          opacity: pulsing ? 1 : 0.8,
        }}
      />
      {label ? <OLText variant="caption" color={c.muted}>{label}</OLText> : null}
    </View>
  )
}

// ---------- Avatar (initial) ----------

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const { c } = useTheme()
  const initial = (name.trim()[0] ?? '?').toUpperCase()
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: c.surfaceInverted,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          color: c.invertedInk,
          fontFamily: FONT.semibold,
          fontSize: size * 0.42,
          includeFontPadding: false,
        }}
      >
        {initial}
      </Text>
    </View>
  )
}

// ---------- ListItem ----------

export interface ListItemProps {
  title: string
  subtitle?: string
  trailing?: React.ReactNode
  onPress?: () => void
  chevron?: boolean
  disabled?: boolean
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
}

/** A standard row (web .row): tap target ≥ 44pt. */
export function ListItem({
  title,
  subtitle,
  trailing,
  onPress,
  chevron = false,
  disabled = false,
  accessibilityLabel,
  style,
}: ListItemProps) {
  const { c } = useTheme()
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.45 : 1 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <OLText variant="sub" numberOfLines={1}>
          {title}
        </OLText>
        {subtitle ? (
          <OLText variant="caption" color={c.muted} numberOfLines={1}>
            {subtitle}
          </OLText>
        ) : null}
      </View>
      {trailing}
      {chevron ? (
        <OLText variant="caption" color={c.faint}>
          ›
        </OLText>
      ) : null}
    </View>
  )
  if (!onPress) {
    return (
      <View style={[{ minHeight: TOUCH, paddingHorizontal: 16, paddingVertical: 10 }, style]}>
        {content}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: TOUCH,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: pressed ? c.surfaceHover : 'transparent',
        ...(style as ViewStyle | null),
      })}
    >
      {content}
    </Pressable>
  )
}

// ---------- PageIntro (web .page-intro: kicker + h1 with accent dot + sub) ----------

export interface PageIntroProps {
  kicker: string
  title: string
  sub?: string
  right?: React.ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Screen header (web .page-intro): uppercase kicker, h1 with the brand
 * accent dot, muted one-line description. `right` holds a compact action.
 */
export function PageIntro({ kicker, title, sub, right, style }: PageIntroProps) {
  const { c } = useTheme()
  return (
    <View style={[{ gap: 6 }, style]}>
      {kicker && kicker !== title ? <OLText variant="meta" color={c.faint} style={{ letterSpacing: 1.2, textTransform: 'uppercase' }}>
        {kicker}
      </OLText> : null}
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: right ? 10 : 0 }}>
        <OLText variant="display" color={c.ink} style={{ flexShrink: 1 }}>
          {title}
        </OLText>
        {right ? (
          <View style={{ marginLeft: 'auto' }}>{right}</View>
        ) : null}
      </View>
      {sub ? (
        <OLText variant="body" color={c.muted}>
          {sub}
        </OLText>
      ) : null}
    </View>
  )
}

export { SPEED }
