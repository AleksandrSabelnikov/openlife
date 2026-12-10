import React, { useId } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import { usePrefs, useTheme } from '../../theme/ThemeProvider'
import { VOICE_SURFACE } from '../../theme/voice'

/** A quiet, non-interactive backdrop for the voice screens. */
export function VoiceBackdrop({ recording = false }: { recording?: boolean }) {
  const { dark } = useTheme()
  const { bgEnabled } = usePrefs()
  const id = `voice-${useId().replace(/[^a-z0-9_-]/gi, '')}`
  const { halo, glow } = VOICE_SURFACE[dark ? 'dark' : 'light']

  if (!bgEnabled) return null
  return (
    <View pointerEvents="none" aria-hidden style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 400 800" preserveAspectRatio="none">
        <Defs>
          <RadialGradient id={id} cx={recording ? '48%' : '10%'} cy={recording ? '38%' : '14%'} rx="86%" ry="55%">
            <Stop offset="0" stopColor={halo} stopOpacity={dark ? 0.44 : 0.34} />
            <Stop offset="0.62" stopColor={halo} stopOpacity={dark ? 0.16 : 0.15} />
            <Stop offset="1" stopColor={halo} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`${id}-base`} cx={recording ? '0%' : '100%'} cy="86%" rx="86%" ry="46%">
            <Stop offset="0" stopColor={glow} stopOpacity={dark ? 0.33 : 0.23} />
            <Stop offset="0.62" stopColor={glow} stopOpacity={dark ? 0.13 : 0.10} />
            <Stop offset="1" stopColor={glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="400" height="800" fill={`url(#${id})`} />
        <Rect width="400" height="800" fill={`url(#${id}-base)`} />
      </Svg>
    </View>
  )
}
