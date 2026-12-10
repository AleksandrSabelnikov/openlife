import React, { useEffect, useState } from 'react'
import { FlatList, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { Button, ListItem, OLText } from '../../components/ui/primitives'
import { BottomSheet, Input, Segmented } from '../../components/ui/controls'
import { v2 } from '../../services/api/client'
import { useTheme } from '../../theme/ThemeProvider'
import { fmtStamp, todayIso } from '../../utils/format'

type Item = {
  id: string
  at: string
  track: string
  recording_id: string
  label: string
  start: number | null
}
type Page = { items: Item[]; next: Record<string, string> | null }
const tracks: Record<string, string> = {
  conversation: 'Разговор',
  decision: 'Решение',
  moment: 'Момент',
  memory: 'Память',
  task: 'Задача',
  event: 'Событие',
}
export default function Timeline() {
  const router = useRouter(),
    { c } = useTheme()
  const [days, setDays] = useState('7')
  const [cursor, setCursor] = useState<Record<string, string> | null>(null)
  const [page, setPage] = useState<Page>({ items: [], next: null })
  const [status, setStatus] = useState('loading')
  const [version, setVersion] = useState(0)
  const [track, setTrack] = useState(''),
    [filters, setFilters] = useState(false)
  const [from, setFrom] = useState(todayIso()),
    [to, setTo] = useState(todayIso())
  const [custom, setCustom] = useState<{ since: string; until: string } | null>(null)
  function reset() {
    setPage({ items: [], next: null })
    setCursor(null)
    setStatus('loading')
  }
  const d1 = new Date(from + 'T00:00:00'),
    d2 = new Date(to + 'T00:00:00')
  const datesValid =
    Number.isFinite(+d1) &&
    Number.isFinite(+d2) &&
    todayIso(d1) === from &&
    todayIso(d2) === to &&
    d2 >= d1 &&
    +d2 - +d1 <= 365 * 86400000
  useEffect(() => {
    const abort = new AbortController()
    const start = new Date(),
      end = new Date()
    start.setHours(0, 0, 0, 0)
    end.setHours(0, 0, 0, 0)
    if (days === 'month') {
      start.setDate(1)
      end.setMonth(end.getMonth() + 1, 1)
    } else {
      start.setDate(start.getDate() - Number(days) + 1)
      end.setDate(end.getDate() + 1)
    }
    const q = new URLSearchParams({
      ...(custom ?? { since: start.toISOString(), until: end.toISOString() }),
      ...(track ? { track } : {}),
      ...cursor,
    })
    void v2<Page>('/life/timeline?' + q, { signal: abort.signal })
      .then((d) => {
        if (!abort.signal.aborted) {
          setPage((p) => ({ items: cursor ? [...p.items, ...d.items] : d.items, next: d.next }))
          setStatus('ready')
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus('error')
      })
    return () => abort.abort()
  }, [days, cursor, version, track, custom])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={page.items}
        keyExtractor={(i) => i.track + i.id}
        contentContainerStyle={{ padding: 18, gap: 8 }}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <Button variant="ghost" onPress={() => router.dismissTo('/more')}>
              Назад
            </Button>
            <OLText variant="display">Хронология</OLText>
            <Segmented
              value={custom ? 'custom' : days}
              segments={[
                { value: '1', label: 'День' },
                { value: '7', label: 'Неделя' },
                { value: 'month', label: 'Месяц' },
              ]}
              onChange={(v) => {
                if (v !== days || custom) {
                  reset()
                  setCustom(null)
                  setDays(v)
                }
              }}
            />
            <Button variant="secondary" onPress={() => setFilters(true)}>
              {track ? tracks[track] : 'Все дорожки'} · Период
            </Button>
          </View>
        }
        renderItem={({ item }) => (
          <ListItem
            title={item.label}
            subtitle={`${fmtStamp(item.at)} · ${tracks[item.track] ?? item.track}`}
            onPress={() =>
              router.push(
                `/conversation/${item.recording_id}${item.start !== null ? `?tab=transcript&t=${item.start}` : ''}`,
              )
            }
          />
        )}
        ListEmptyComponent={
          <OLText color={c.muted}>
            {status === 'loading' ? 'Загрузка…' : status === 'ready' ? 'За этот период событий нет.' : ''}
          </OLText>
        }
        ListFooterComponent={
          status === 'error' ? (
            <Button
              onPress={() => {
                setStatus('loading')
                setVersion((v) => v + 1)
              }}
            >
              Не удалось загрузить. Повторить
            </Button>
          ) : page.next ? (
            <Button
              disabled={status === 'loading'}
              onPress={() => {
                setStatus('loading')
                setCursor(page.next)
              }}
            >
              Ещё
            </Button>
          ) : undefined
        }
      />
      <BottomSheet title="Период и дорожки" open={filters} onClose={() => setFilters(false)}>
        <View style={{ padding: 16, gap: 8 }}>
          <Input label="С даты · ГГГГ-ММ-ДД" value={from} onChangeText={setFrom} autoCorrect={false} />
          <Input label="По дату · ГГГГ-ММ-ДД" value={to} onChangeText={setTo} autoCorrect={false} />
          <Button
            disabled={!datesValid}
            onPress={() => {
              d2.setDate(d2.getDate() + 1)
              reset()
              setCustom({ since: d1.toISOString(), until: d2.toISOString() })
              setFilters(false)
            }}
          >
            Применить период
          </Button>
          {Object.entries({ '': 'Все дорожки', ...tracks }).map(([k, label]) => (
            <Button
              key={k}
              variant={k === track ? 'primary' : 'ghost'}
              onPress={() => {
                if (k !== track) {
                  reset()
                  setTrack(k)
                }
                setFilters(false)
              }}
            >
              {label}
            </Button>
          ))}
        </View>
      </BottomSheet>
    </SafeAreaView>
  )
}
