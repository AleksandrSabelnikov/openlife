import React from 'react'
import { View } from 'react-native'
import { InteractivePressable } from '../ui/InteractivePressable'
import { Icon } from '../ui/Icon'
import { OLText } from '../ui/primitives'
import { fmtDurH, fmtRelDate } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'
import type { ConversationRow } from '../../services/api/types'

export function ConversationCard({ c: row, grouped = false, onOpen }: {
  c: ConversationRow
  grouped?: boolean
  onOpen: (id: string, tab?: string) => void
}) {
  const { c } = useTheme()
  const status = row.status === 'ready' ? 'Готов' : row.status === 'cancelled' ? 'Остановлено'
    : ['failed', 'upload_failed'].includes(row.status) ? 'Ошибка' : 'Обработка'
  const date = grouped
    ? new Date(row.recorded_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : fmtRelDate(row.recorded_at)
  return (
    <InteractivePressable accessibilityRole="button" onPress={() => onOpen(row.id)}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64,
        paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16,
        backgroundColor: pressed ? c.fill : c.surface,
      })}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <OLText variant="subStrong" numberOfLines={2}>{row.title || 'Без названия'}</OLText>
        <OLText variant="caption" color={c.muted}>
          {date}{row.duration_seconds != null ? ` · ${fmtDurH(row.duration_seconds)}` : ''} · {status}
        </OLText>
      </View>
      {row.bookmarked ? <Icon name="bookmark-filled" size={15} color={c.muted} /> : null}
      <Icon name="right" size={16} color={c.faint} />
    </InteractivePressable>
  )
}
