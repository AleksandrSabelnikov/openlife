// Память (web features/memory.tsx, spec §5 — дословно).
//
// v1-наблюдения: плоский список, правка summary, удаление, источник
// (таймкоды + цитата), «Открыть разговор».

import React, { useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { v1 } from '../../../services/api/client'
import type { MemoryView } from '../../../services/api/types'
import { Icon } from '../../../components/ui/Icon'
import { Button, OLText, PageIntro, Surface } from '../../../components/ui/primitives'
import { Input, Segmented } from '../../../components/ui/controls'
import { KeyboardScreen, formScroll } from '../../../components/ui/KeyboardScreen'
import { fmtClock, fmtStamp } from '../../../utils/format'
import { useTheme } from '../../../theme/ThemeProvider'

export default function MemoryScreen() {
  const router = useRouter()
  const { c } = useTheme()
  const [rows, setRows] = useState<MemoryView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [busyId, setBusyId] = useState('')
  const [editId, setEditId] = useState('')
  const [draft, setDraft] = useState('')
  const [openSource, setOpenSource] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const visible = rows.filter(m => (filter === 'all' || m.evidence === filter) &&
    `${m.summary} ${m.source.quote}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  useEffect(() => {
    let alive = true
    void v1<MemoryView[]>('/memories?limit=50&offset=0')
      .then(d => {
        if (alive) { setRows(d); setErr('') }
      })
      .catch(() => {
        if (alive) {
          setRows([])
          setErr('Не удалось открыть память. Проверьте соединение.')
        }
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [ver])

  async function save(m: MemoryView) {
    if (!draft.trim() || busyId !== '') return
    setBusyId(m.id)
    try {
      await v1<MemoryView>(`/memories/${m.id}`, { method: 'PATCH', body: { summary: draft.trim() } })
      setEditId('')
      setVer(v => v + 1)
    } catch {
      setErr('Не удалось сохранить наблюдение.')
    } finally {
      setBusyId('')
    }
  }

  async function remove(m: MemoryView) {
    setBusyId(m.id)
    try {
      await v1<void>(`/memories/${m.id}`, { method: 'DELETE' })
      setVer(v => v + 1)
    } catch {
      setErr('Не удалось удалить наблюдение.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen><ScrollView {...formScroll} contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <PageIntro
          kicker="Память"
          title="Память"
        />
        <Input accessibilityLabel="Найти в памяти" placeholder="Найти в последних наблюдениях" value={query} onChangeText={setQuery} returnKeyType="search" autoCorrect={false} />
        <Segmented value={filter} onChange={setFilter} segments={[{value:'all',label:'Все'}, {value:'user_edited',label:'Изменённые'}]} />
        {loaded && !err && rows.length > 0 && !visible.length ? <OLText color={c.muted}>Нет совпадений</OLText> : null}

        {err ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
            <OLText variant="body" color={c.danger} style={{ flex: 1 }}>
              {err}
            </OLText>
            <Button variant="ghost" onPress={() => setVer(v => v + 1)}>
              Повторить
            </Button>
          </View>
        ) : null}

        {loaded && !err && rows.length === 0 ? (
          <OLText variant="body" color={c.muted}>
            Пока нет наблюдений. Они появятся после обработки первой записи.
          </OLText>
        ) : null}

        {loaded && !err &&
          visible.map(m => {
            const editing = editId === m.id
            return (
              <Surface key={m.id} bordered style={{ gap: 8, padding: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <OLText variant="metaMono" color={c.faint}>
                    {fmtStamp(m.observed_at)}
                  </OLText>
                  <View style={{ flex: 1 }} />
                  <View style={{ backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                    <OLText variant="meta" color={c.muted}>
                      {m.evidence === 'user_edited' ? 'изменено вами' : 'из расшифровки'}
                    </OLText>
                  </View>
                </View>

                {editing ? (
                  <View style={{ gap: 8 }}>
                    <TextInput
                      value={draft}
                      onChangeText={setDraft}
                      multiline
                      accessibilityLabel="Текст наблюдения"
                      style={{
                        minHeight: 56,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 12,
                        backgroundColor: c.fill,
                        borderWidth: 1,
                        borderColor: c.borderSubtle,
                        color: c.ink,
                        fontSize: 15,
                        textAlignVertical: 'top',
                      }}
                    />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Button loading={busyId === m.id} disabled={!draft.trim() || busyId !== ''} onPress={() => void save(m)}>
                        {busyId === m.id ? 'Сохраняем…' : 'Сохранить'}
                      </Button>
                      <Button variant="ghost" onPress={() => setEditId('')}>
                        Отмена
                      </Button>
                    </View>
                  </View>
                ) : (
                  <OLText variant="body" color={c.ink}>
                    {m.summary}
                  </OLText>
                )}

                <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setOpenSource(openSource === m.id ? '' : m.id)}>
                  <OLText variant="caption" color={c.faint}>
                    Источник · {fmtClock(m.source.start)}–{fmtClock(m.source.end)}
                  </OLText>
                </Pressable>
                {openSource === m.id ? (
                  <OLText
                    variant="caption"
                    color={c.muted}
                    style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: c.border }}
                  >
                    {m.source.quote}
                  </OLText>
                ) : null}

                <Button variant="ghost" onPress={() => router.push(`/conversation/${m.source.recording_id}`)}>
                  <Icon name="chat" size={15} color={c.muted} />
                  Открыть разговор
                </Button>

                {!editing ? (
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyId !== ''}
                      hitSlop={6}
                      onPress={() => {
                        setEditId(m.id)
                        setDraft(m.summary)
                      }}
                      style={({ pressed }) => ({ opacity: pressed ? 0.7 : busyId ? 0.4 : 1 })}
                    >
                      <OLText variant="caption" color={c.muted}>
                        Изменить
                      </OLText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyId !== ''}
                      hitSlop={6}
                      onPress={() => Alert.alert('Удалить наблюдение?', 'Это действие нельзя отменить.', [
                        { text: 'Оставить', style: 'cancel' },
                        { text: 'Удалить', style: 'destructive', onPress: () => void remove(m) },
                      ])}
                      style={({ pressed }) => ({ opacity: pressed ? 0.7 : busyId ? 0.4 : 1 })}
                    >
                      <OLText variant="caption" color={c.danger}>
                        Удалить
                      </OLText>
                    </Pressable>
                  </View>
                ) : null}
              </Surface>
            )
          })}
      </ScrollView></KeyboardScreen>
    </SafeAreaView>
  )
}
