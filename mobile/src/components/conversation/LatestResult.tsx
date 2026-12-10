import React from 'react'
import { View } from 'react-native'
import { useIsFocused, useRouter } from 'expo-router'
import { describe, terminal, useActivity } from '../../services/activity'
import type { ConversationRow } from '../../services/api/types'
import { useTheme } from '../../theme/ThemeProvider'
import { VOICE_SURFACE } from '../../theme/voice'
import { fmtDurH, fmtRelDate } from '../../utils/format'
import { OLText, Surface } from '../ui/primitives'
import { ProcessingAction, ProcessingCue } from '../activity/ProcessingCue'

export function LatestResult({ row }: { row: ConversationRow }) {
  const { c, dark } = useTheme()
  const focused = useIsFocused()
  const router = useRouter()
  const { snapshot, connection } = useActivity(row.id, focused && !terminal(row.status))
  const status = terminal(row.status) ? row.status : snapshot?.record.status ?? row.status
  const ready = status === 'ready'
  const stateLabel = ready ? 'Протокол готов'
    : status === 'cancelled' ? 'Обработка остановлена'
    : terminal(status) ? 'Обработка не удалась'
    : snapshot ? describe(snapshot) : 'Обработка записи'

  return (
    <Surface radius={26} style={{ gap: 16, padding: 20, backgroundColor: VOICE_SURFACE[dark ? 'dark' : 'light'].glass }}>
      <OLText variant="caption" color={c.muted}>Последний разговор</OLText>
      <View style={{ gap: 4 }}>
        <OLText variant="display" numberOfLines={3}>{row.title || 'Без названия'}</OLText>
        <OLText variant="caption" color={c.muted}>
          {fmtRelDate(row.recorded_at)}{row.duration_seconds != null ? ` · ${fmtDurH(row.duration_seconds)}` : ''}
        </OLText>
      </View>
      <ProcessingCue label={stateLabel}
        detail={!terminal(status) && connection === 'offline' ? 'Не удалось обновить статус.' : undefined} />
      <ProcessingAction ready={ready} onPress={() => router.push(ready ? `/conversation/${row.id}?tab=minutes` : `/upload/${row.id}`)} />
    </Surface>
  )
}
