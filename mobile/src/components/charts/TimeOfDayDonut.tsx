// По времени суток — donut (web today.tsx: SVG circle R=42, strokeWidth 11,
// viewBox 100×100, strokeDasharray-сегменты; центр — доля самого большого
// сегмента; легенда-строки: pct + точка + label + range + длительность).

import React from 'react'
import { View } from 'react-native'
import { Circle, G, Svg, Text as SvgText } from 'react-native-svg'
import { OLText } from '../ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'

export interface TimeBucket {
  key: string
  label: string
  range: string
  seconds: number
}

const R = 42
const C = 2 * Math.PI * R

export function TimeOfDayDonut({ buckets, size = 120 }: { buckets: TimeBucket[]; size?: number }) {
  const { c } = useTheme()
  const colors = [c.warning, c.accent, c.info, c.faint]
  const total = buckets.reduce((s, b) => s + b.seconds, 0)
  const topIdx = buckets.reduce((best, b, i) => (b.seconds > (buckets[best]?.seconds ?? 0) ? i : best), 0)
  const topPct = total > 0 ? Math.round((buckets[topIdx].seconds / total) * 100) : 0

  const segs = buckets.map((b, i) => {
    const share = total > 0 ? b.seconds / total : 0
    const prior = buckets.slice(0, i).reduce((sum, bucket) => sum + bucket.seconds, 0)
    return { share, dash: share * C, off: total ? -C * prior / total : 0, color: colors[i] }
  })

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <G transform="rotate(-90 50 50)">
          <Circle cx={50} cy={50} r={R} stroke={c.fill} strokeWidth={11} fill="none" />
          {segs.map((s, i) =>
            s.share > 0 ? (
              <Circle
                key={i}
                cx={50}
                cy={50}
                r={R}
                stroke={s.color}
                strokeWidth={11}
                fill="none"
                strokeDasharray={`${s.dash} ${C - s.dash}`}
                strokeDashoffset={s.off}
              />
            ) : null,
          )}
        </G>
        <SvgText x={50} y={48} fontSize={16} fontWeight="600" fill={c.ink} textAnchor="middle">
          {total > 0 ? `${topPct}%` : '—'}
        </SvgText>
        <SvgText x={50} y={62} fontSize={9} fill={c.faint} textAnchor="middle">
          {total > 0 ? buckets[topIdx].label : 'нет данных'}
        </SvgText>
      </Svg>
      <View style={{ flex: 1, gap: 6 }}>
        {buckets.map((b, i) => {
          const pct = total > 0 ? Math.round((b.seconds / total) * 100) : 0
          return (
            <View key={b.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <OLText variant="caption" color={c.muted} style={{ minWidth: 34, textAlign: 'right' }}>
                {pct}%
              </OLText>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors[i] }} />
              <OLText variant="caption" color={c.ink} numberOfLines={1}>
                {b.label}
              </OLText>
              <OLText variant="caption" color={c.faint} style={{ flexShrink: 1 }}>
                {b.range}
              </OLText>
              <OLText variant="caption" color={c.faint} style={{ marginLeft: 'auto' }}>
                {b.seconds > 0 ? fmtMini(b.seconds) : ''}
              </OLText>
            </View>
          )
        })}
      </View>
    </View>
  )
}

/** Compact legend duration ("43 мин", "1 ч 2 мин"). */
function fmtMini(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s} с`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} мин`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return rm ? `${h} ч ${rm} мин` : `${h} ч`
}
