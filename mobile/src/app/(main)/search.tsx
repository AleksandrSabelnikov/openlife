// Поиск (web search.tsx, spec §7 — дословные группы и тексты).
//
// Web-модальное окно на mobile — полноценный экран (вкладка «Ещё» → Поиск).
// POST /api/v2/search/global, debounce 300 мс, min-длина 2, каждая новая
// query aborts предыдущую, ошибки тихие.

import React, { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { KeyboardScreen, formScroll } from '../../components/ui/KeyboardScreen'
import { useRouter } from 'expo-router'
import { v2 } from '../../services/api/client'
import type { GlobalSearchResult } from '../../services/api/types'
import { Icon } from '../../components/ui/Icon'
import { IconButton, OLText, PageIntro } from '../../components/ui/primitives'
import { fmtClock, fmtStamp } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

interface GroupItem {
  key: string
  main: string
  sub: string
  go: () => void
}

export default function SearchScreen() {
  const router = useRouter()
  const { c } = useTheme()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GlobalSearchResult | null>(null)
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const t = setTimeout(() => {
      void v2<GlobalSearchResult>('/search/global', {
        method: 'POST',
        body: { query: q, limit: 8 },
        signal: controller.signal,
      })
        .then(d => {
          if (!controller.signal.aborted) setResults(d)
        })
        .catch(() => {
          /* ошибки тихие — results не меняются (spec §7 B) */
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false)
        })
    }, 300)
    return () => {
      clearTimeout(t)
      controller.abort()
    }
  }, [query])

  const groups: Array<{ label: string; items: GroupItem[] }> = [
    {
      label: 'РАЗГОВОРЫ',
      items: (results?.conversations ?? []).map(cv => ({
        key: `c-${cv.id}`,
        main: cv.title,
        sub: `${fmtStamp(cv.recorded_at)} · ${cv.status === 'ready' ? 'готов' : cv.status}`,
        go: () => router.push(`/conversation/${cv.id}`),
      })),
    },
    {
      label: 'РАСШИФРОВКИ',
      items: (results?.transcripts ?? []).map(t => ({
        key: `t-${t.recording_id}-${t.segment_id}`,
        main: t.text,
        sub: `таймкод ${fmtClock(t.start)}`,
        go: () => router.push(`/conversation/${t.recording_id}`),
      })),
    },
    {
      label: 'ЗАДАЧИ',
      items: (results?.tasks ?? []).map(t => ({
        key: `task-${t.id}`,
        main: t.description,
        sub: `статус: ${t.status ?? '—'}`,
        go: () => router.push('/tasks'),
      })),
    },
    {
      label: 'ПАМЯТЬ',
      items: (results?.memory ?? []).map(m => ({
        key: `m-${m.id}`,
        main: m.summary,
        sub: m.evidence === 'user_edited' ? 'изменено вами' : 'из расшифровки',
        go: () => router.push('/memory'),
      })),
    },
    {
      label: 'ВАЖНЫЕ МОМЕНТЫ',
      items: (results?.moments ?? []).map(m => ({
        key: `mom-${m.id}`,
        main: m.value,
        sub: `${m.kind} · ${fmtStamp(m.observed_at)}`,
        go: () => router.push('/memory'),
      })),
    },
  ].filter(g => g.items.length > 0)

  const first = groups[0]?.items[0]

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen>
      <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <IconButton label="Назад" onPress={() => router.back()}>
            <Icon name="left" size={20} color={c.muted} />
          </IconButton>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderWidth: 1, borderColor: c.borderSubtle, borderRadius: 12, paddingHorizontal: 12 }}>
            <Icon name="search" size={18} color={c.faint} />
            <TextInput
              value={query}
              onChangeText={text => { setQuery(text); setResults(null); setBusy(text.trim().length >= 2) }}
              autoFocus
              returnKeyType="search"
              placeholder="Поиск по разговорам, расшифровкам, задачам и памяти"
              placeholderTextColor={c.faint}
              accessibilityLabel="Поисковый запрос"
              onSubmitEditing={first?.go}
              style={{ flex: 1, minHeight: 40, color: c.ink, fontSize: 15 }}
            />
          </View>
        </View>
        <PageIntro kicker="Поиск" title="Поиск" sub="По разговорам, расшифровкам, задачам и памяти." />
      </View>

      <ScrollView {...formScroll} contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        {busy ? (
          <OLText variant="body" color={c.faint} style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">
            Ищем…
          </OLText>
        ) : null}
        {!busy && results && query.trim().length >= 2 && groups.length === 0 ? (
          <OLText variant="body" color={c.faint} style={{ textAlign: 'center' }}>
            Ничего не найдено.
          </OLText>
        ) : null}
        {groups.map(g => (
          <View key={g.label} style={{ gap: 6 }}>
            <OLText variant="meta" color={c.faint} style={{ letterSpacing: 1 }}>
              {g.label}
            </OLText>
            {g.items.map(it => (
              <Pressable
                key={it.key}
                accessibilityRole="button"
                accessibilityLabel={it.main}
                onPress={it.go}
                style={({ pressed }) => ({
                  backgroundColor: c.surface,
                  borderColor: c.borderSubtle,
                  borderWidth: 1,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  gap: 3,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <OLText variant="sub" color={c.ink} numberOfLines={2}>
                  {it.main}
                </OLText>
                <OLText variant="caption" color={c.faint} numberOfLines={1}>
                  {it.sub}
                </OLText>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
      </KeyboardScreen>
    </SafeAreaView>
  )
}
