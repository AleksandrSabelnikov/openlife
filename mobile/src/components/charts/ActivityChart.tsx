// Активность за 30 дней — monochrome area chart (web: Recharts AreaChart,
// ported to native SVG so there is no web-only chart dependency).
//
// Contract (spec §1 F): height 216 (mobile 160), ink stroke 2 + gradient
// fill 0.20→0, x labels = `toLocaleDateString('ru-RU', {day, month:short})`
// with the dot removed, interval 4 (every 5th day), no fractional y ticks,
// monochrome by design.

import React from 'react'
import { View } from 'react-native'
import { Line, Path, Rect, Svg, Text as SvgText } from 'react-native-svg'
import { OLText } from '../ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'

export interface DayStat {
  key: string
  label: string
  weekday: string
  audio: number
  count: number
}

interface ActivityChartProps {
  data: DayStat[]
  metric: 'audio' | 'count'
  height?: number
}

export function ActivityChart({ data, metric, height = 160 }: ActivityChartProps) {
  const { c } = useTheme()
  const [width, setWidth] = React.useState(0)

  const values = data.map(d => (metric === 'audio' ? d.audio : d.count))
  const max = Math.max(1, ...values)
  const n = data.length

  const padL = 4
  const padR = 4
  const padT = 8
  const padB = 20
  const innerW = Math.max(10, width - padL - padR)
  const innerH = Math.max(10, height - padT - padB)

  const x = (i: number) => padL + (n > 1 ? (i / (n - 1)) * innerW : innerW / 2)
  const y = (v: number) => padT + innerH - (v / max) * innerH

  const baseline = padT + innerH
  let line = ''
  let area = ''
  if (width > 0 && n > 0) {
    line = values.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
    area = `${line} L ${x(n - 1).toFixed(1)} ${baseline} L ${x(0).toFixed(1)} ${baseline} Z`
  }

  return (
    <View onLayout={e => setWidth(e.nativeEvent.layout.width)} style={{ height }}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Rect x={0} y={0} width={width} height={height} fill="none" />
          <Path d={area} fill={c.ink} fillOpacity={0.12} stroke="none" />
          {line ? <Path d={line} stroke={c.ink} strokeWidth={2} fill="none" /> : null}
          {/* baseline */}
          <Line x1={padL} y1={baseline} x2={width - padR} y2={baseline} stroke={c.borderSubtle} strokeWidth={1} />
          {/* x labels: every 5th day (web interval={4}) */}
          {data.map((d, i) =>
            i % 5 === 0 ? (
              <SvgText
                key={d.key}
                x={x(i)}
                y={height - 4}
                fontSize={10}
                fill={c.faint}
                textAnchor={i === 0 ? 'start' : 'middle'}
              >
                {d.label}
              </SvgText>
            ) : null,
          )}
        </Svg>
      ) : null}
      {width > 0 && Math.max(0, ...values) === 0 ? (
        <OLText
          variant="caption"
          color={c.faint}
          style={{ position: 'absolute', top: '40%', alignSelf: 'center' }}
          accessibilityLabel="Пока нет активности"
        >
          Пока нет активности за 30 дней.
        </OLText>
      ) : null}
    </View>
  )
}
