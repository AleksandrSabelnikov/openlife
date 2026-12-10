import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SectionList, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useIsFocused, useRouter } from 'expo-router'
import { ConversationCard } from '../../../components/conversation/ConversationCard'
import { Input } from '../../../components/ui/controls'
import { Button, OLText } from '../../../components/ui/primitives'
import { KeyboardScreen, formScroll } from '../../../components/ui/KeyboardScreen'
import { v2 } from '../../../services/api/client'
import type { ConversationRow } from '../../../services/api/types'
import { pickAndUploadAudio } from '../../../services/fileUpload'
import { useTheme } from '../../../theme/ThemeProvider'
import { todayIso } from '../../../utils/format'

const PAGE = 24
export default function ConversationsScreen() {
  const { c } = useTheme()
  const router = useRouter()
  const focused = useIsFocused()
  const [bookmarks, setBookmarks] = useState(false)
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<ConversationRow[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState(false)
  const [picking, setPicking] = useState(false)
  const cursor = useRef(0)
  const active = useRef<AbortController | null>(null)

  const load = useCallback(async (reset: boolean) => {
    if (!reset && active.current) return
    active.current?.abort()
    const request = new AbortController()
    active.current = request
    const offset = reset ? 0 : cursor.current
    setRefreshing(true)
    setError(false)
    try {
      const data = await v2<ConversationRow[]>(bookmarks ? '/bookmarks' : `/conversations?limit=${PAGE}&offset=${offset}`, { signal: request.signal })
      if (request.signal.aborted) return
      cursor.current = offset + data.length
      setMore(!bookmarks && data.length === PAGE)
      setRows(prev => [...new Map([...(reset ? [] : prev), ...data].map(r => [r.id, r])).values()])
    } catch { if (!request.signal.aborted) setError(true) }
    finally {
      if (active.current === request) { active.current = null; setRefreshing(false) }
    }
  }, [bookmarks])
  useEffect(() => {
    if (focused) void load(true)
    return () => { active.current?.abort(); active.current = null }
  }, [focused, load])
  const sections = useMemo(() => {
    const groups = new Map<string, ConversationRow[]>()
    for (const row of rows) {
      if (!row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) continue
      const key = todayIso(new Date(row.recorded_at))
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(row)
    }
    return [...groups].map(([key, data]) => ({ key, data }))
  }, [query, rows])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen>
        <SectionList
          {...formScroll}
          sections={sections} keyExtractor={row => row.id}
          contentContainerStyle={{ padding: 18, gap: 6, paddingBottom: 28 }}
          stickySectionHeadersEnabled={false} refreshing={refreshing} onRefresh={() => void load(true)}
          initialNumToRender={12}
          ListHeaderComponent={<View style={{ gap: 12, marginBottom: 8 }}>
            <OLText variant="display">Разговоры</OLText>
            <Input accessibilityLabel="Поиск по названию" placeholder="Поиск по загруженным разговорам" value={query} onChangeText={setQuery} autoCorrect={false} returnKeyType="search" />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button variant={bookmarks ? 'primary' : 'secondary'} accessibilityState={{ selected: bookmarks }}
                onPress={() => { active.current?.abort(); setRows([]); setMore(false); setBookmarks(v => !v) }}>Закладки</Button>
              <Button disabled={picking} variant="secondary" onPress={async () => {
                setPicking(true)
                try { const r = await pickAndUploadAudio(); if (r) router.push(`/upload/${r.id}`) }
                finally { setPicking(false) }
              }}>Загрузить аудио</Button>
            </View>
          </View>}
          renderSectionHeader={({ section }) => <OLText variant="caption" color={c.muted} style={{ marginTop: 10 }}>
            {new Date(section.data[0].recorded_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
          </OLText>}
          renderItem={({ item }) => <ConversationCard c={item} grouped onOpen={id =>
            router.push(item.status === 'ready' ? `/conversation/${id}?tab=minutes` : `/upload/${id}`)} />}
          ListEmptyComponent={!error ? <OLText color={c.muted}>{refreshing ? 'Загрузка…' : query ? 'Нет совпадений' : bookmarks ? 'Пока нет закладок' : 'Пока нет разговоров'}</OLText> : undefined}
          ListFooterComponent={error ? <Button variant="secondary" onPress={() => void load(true)}>Не удалось загрузить. Повторить</Button>
            : more ? <Button variant="ghost" disabled={refreshing} onPress={() => void load(false)}>Показать ещё</Button> : undefined}
        />
      </KeyboardScreen>
    </SafeAreaView>
  )
}
