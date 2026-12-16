import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { api, RequestError, savedSession, signIn, signOut, type Session } from '../api'
import { cards, dateKey, duration, shiftDay, type Day, type Highlight } from '../day'
import { Outbox } from '../Outbox'
import { Recorder } from '../Recorder'
import { Button, s } from '../ui'

function Login({ done }: { done: (value: Session) => void }) {
  const [server, setServer] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      done(await signIn(server, name, password))
    } catch (e) {
      setError(
        e instanceof RequestError && e.status === 401
          ? 'Проверьте логин и пароль'
          : 'Не удалось войти — укажите HTTPS-адрес сервера OpenLife без пути и проверьте соединение',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <ScrollView
      contentContainerStyle={[s.page, { justifyContent: 'center' }]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={s.brand}>OpenLife</Text>
      <Text style={s.title}>Войти в кабинет</Text>
      <Text style={s.hint}>Укажите адрес своей установки OpenLife и данные существующего аккаунта</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Сервер"
        placeholder="https://example.org"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        value={server}
        onChangeText={setServer}
      />
      <TextInput
        style={s.input}
        accessibilityLabel="Логин"
        placeholder="Логин"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect={false}
        value={name}
        onChangeText={setName}
      />
      <TextInput
        style={s.input}
        accessibilityLabel="Пароль"
        placeholder="Пароль"
        autoComplete="current-password"
        value={password}
        secureTextEntry
        onChangeText={setPassword}
        onSubmitEditing={submit}
      />
      {!!error && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <Button
        primary
        title={busy ? 'Входим…' : 'Войти'}
        disabled={busy || !server || !name.trim() || !password}
        onPress={submit}
      />
    </ScrollView>
  )
}

function Point({ point }: { point: Highlight }) {
  const [expanded, toggle] = useState(false)
  const label =
    point.kind === 'decision'
      ? 'Решение'
      : point.status === 'suggested'
        ? 'Возможная задача'
        : point.status === 'done'
          ? 'Выполнено'
          : 'Задача'
  return (
    <Pressable
      style={s.panel}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={() => toggle(!expanded)}
    >
      <View style={s.split}>
        <Text style={s.hint}>{label}</Text>
        <Text style={s.time}>
          {duration(point.start)} {expanded ? '−' : '+'}
        </Text>
      </View>
      <Text style={s.body}>{point.label}</Text>
      {expanded && (
        <Text selectable style={s.hint}>
          «{point.quote}»
        </Text>
      )}
    </Pressable>
  )
}

function Feed({ session, leave }: { session: Session; leave: () => void }) {
  const [date, setDate] = useState(() => new Date())
  const [data, setData] = useState<Day>()
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(() => {
    setLoading(true)
    setError('')
    setRevision((n) => n + 1)
  }, [])
  const report = useCallback((e: unknown) => {
    if (e instanceof RequestError && e.status === 401) {
      setError('Сессия истекла — сохраните запись и войдите заново')
    } else if (e instanceof Error && e.message === 'no_asr') {
      setError('На сервере не настроено распознавание — запись осталась на телефоне')
    } else if (e instanceof Error && e.message === 'permission_required') {
      setError('Нажмите «Повторить», чтобы разрешить обработку')
    } else {
      setError('Не удалось синхронизировать данные — проверьте подключение и повторите попытку')
    }
  }, [])
  const day = dateKey(date)
  const today = dateKey(new Date())
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  useEffect(() => {
    const request = new AbortController()
    const path = `v2/day?date=${day}&tz=${encodeURIComponent(zone)}&highlights=true`
    void api<Day>(session, path, { signal: request.signal })
      .then((value) => {
        if (!request.signal.aborted) setData(value)
      })
      .catch((e) => {
        if (!request.signal.aborted) report(e)
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false)
      })
    return () => request.abort()
  }, [session, day, zone, revision, report])
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh()
    })
    return () => listener.remove()
  }, [refresh])
  useEffect(() => {
    if (
      !data?.conversations.some((c) => ['queued', 'uploading', 'processing'].includes(c.status)) ||
      error ||
      loading
    )
      return
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') refresh()
    }, 15000)
    return () => clearTimeout(timer)
  }, [data, error, loading, refresh])
  const feed = data?.date === day ? data : undefined
  return (
    <ScrollView
      contentContainerStyle={s.page}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}
    >
      <View style={s.split}>
        <Text style={s.brand}>OpenLife</Text>
        <Button
          title="Выйти"
          disabled={recording}
          onPress={() => signOut(session).then(leave).catch(report)}
        />
      </View>
      {recording ? (
        <Recorder
          session={session}
          close={() => {
            setRecording(false)
            setDate(new Date())
          }}
        />
      ) : (
        <Button primary title="Записать разговор" onPress={() => setRecording(true)} />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      {!recording && <Outbox session={session} refresh={refresh} report={report} />}
      <View style={s.split}>
        <Text style={s.title}>
          {day === today ? 'Сегодня' : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}
        </Text>
        <View style={s.row}>
          <Button
            title="←"
            label="Предыдущий день"
            onPress={() => {
              setDate(shiftDay(date, -1))
              refresh()
            }}
          />
          <Button
            title="→"
            label="Следующий день"
            disabled={day >= today}
            onPress={() => {
              setDate(shiftDay(date, 1))
              refresh()
            }}
          />
        </View>
      </View>
      {feed && (
        <>
          <Text style={s.hint}>
            {date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })} ·{' '}
            {duration(feed.stats.audio_seconds)} аудио
          </Text>
          {!feed.conversations.length && <Text style={s.body}>В этот день пока нет разговоров</Text>}
          {cards(feed).map((clip) => (
            <View key={clip.id} style={s.item}>
              <View style={s.split}>
                <Text style={s.time}>
                  {new Date(clip.recorded_at).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
                <Text style={s.hint}>
                  {clip.status === 'ready'
                    ? duration(clip.duration_seconds ?? 0)
                    : ['queued', 'processing', 'uploading'].includes(clip.status)
                      ? 'Обработка'
                      : 'Не обработано'}
                </Text>
              </View>
              <Text style={s.heading}>
                {clip.bookmarked ? '★ ' : ''}
                {clip.title}
              </Text>
              {clip.tasks > 0 && <Text style={s.hint}>Задач: {clip.tasks}</Text>}
              {clip.points.map((point) => (
                <Point key={point.id} point={point} />
              ))}
            </View>
          ))}
        </>
      )}
      {!!error && <Button title="Обновить ленту" onPress={refresh} />}
    </ScrollView>
  )
}

export default function Home() {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    void savedSession()
      .then(setSession)
      .catch(() => setSession(null))
  }, [])
  return (
    <SafeAreaView style={s.safe}>
      {session === undefined ? (
        <ActivityIndicator />
      ) : session ? (
        <Feed session={session} leave={() => setSession(null)} />
      ) : (
        <Login done={setSession} />
      )}
    </SafeAreaView>
  )
}
