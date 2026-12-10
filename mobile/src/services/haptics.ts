import { Platform } from 'react-native'
import * as Haptics from 'expo-haptics'
import { prefsStore } from '../theme/ThemeProvider'

export function feedback(kind: 'selection' | 'light' | 'success' | 'warning' | 'error') {
  if (!prefsStore.get().haptics || Platform.OS === 'web') return
  const pulse = kind === 'selection' ? Haptics.selectionAsync()
    : kind === 'light' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    : Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success
      : kind === 'error' ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Warning)
  void pulse.catch(() => {})
}
