import React, { useEffect, useState } from 'react'
import { AppState, ScrollView } from 'react-native'
import { useIsFocused, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Button, OLText } from '../../components/ui/primitives'
import { v2 } from '../../services/api/client'
import { useTheme } from '../../theme/ThemeProvider'
import { fmtClock } from '../../utils/format'

type Session = { id: string; at: string; samples: number; segments: { id: string; text: string }[] }
export default function LiveScreen() {
  const { c } = useTheme(),
    router = useRouter(),
    focused = useIsFocused()
  const [visible, setVisible] = useState(AppState.currentState === 'active')
  const [session, setSession] = useState<Session | null>(null)
  const [status, setStatus] = useState('loading')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setVisible(s === 'active'))
    return () => sub.remove()
  }, [])
  useEffect(() => {
    if (!focused || !visible) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const update = async () => {
      try {
        const d = await v2<{ session: Session | null }>('/realtime/active', {
          signal: abort.signal,
          timeoutMs: 8000,
        })
        if (!abort.signal.aborted) {
          setSession(d.session)
          setStatus('ready')
        }
      } catch {
        if (!abort.signal.aborted) {
          setSession(null)
          setStatus('error')
        }
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void update(), 4000)
    }
    void update()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [focused, visible])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }}>
        <Button variant="ghost" onPress={() => router.dismissTo('/more')}>
          Назад
        </Button>
        <OLText variant="display">Живой разговор</OLText>
        <OLText accessibilityLiveRegion="polite">
          {status === 'error'
            ? 'Нет подтверждения от сервера.'
            : status === 'loading'
              ? 'Подключение…'
              : session
                ? `Сервер принял ${fmtClock(session.samples / 16000)} аудио.`
                : 'На этом узле нет подключённого сеанса.'}
        </OLText>
        {session?.segments.length ? <OLText variant="heading">Предварительный текст</OLText> : null}
        {session?.segments.map((s) => (
          <OLText key={s.id}>{s.text}</OLText>
        ))}
        {!session ? (
          <Button variant="secondary" onPress={() => router.push('/record')}>
            Открыть диктофон
          </Button>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  )
}
