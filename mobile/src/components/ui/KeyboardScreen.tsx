import React from 'react'
import { KeyboardAvoidingView, Platform, type ScrollViewProps } from 'react-native'

/** Use once around the scrollable body. Native insets and JS padding must not stack. */
export function KeyboardScreen({ children }: { children: React.ReactNode }) {
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'ios'}>
    {children}
  </KeyboardAvoidingView>
}

export const formScroll = {
  automaticallyAdjustKeyboardInsets: false,
  keyboardShouldPersistTaps: 'handled',
  keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag',
} as const satisfies ScrollViewProps
