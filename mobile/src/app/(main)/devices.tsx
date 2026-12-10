import React, { useEffect, useState } from 'react'
import { Alert, Platform, ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { Input } from '../../components/ui/controls'
import { Button, OLText, Surface } from '../../components/ui/primitives'
import { KeyboardScreen, formScroll } from '../../components/ui/KeyboardScreen'
import { v2 } from '../../services/api/client'
import { useTheme } from '../../theme/ThemeProvider'

type Device = { id: string; label: string; platform: string; current: boolean }
export default function Devices() {
  const router = useRouter(),
    { c } = useTheme()
  const [rows, setRows] = useState<Device[] | null>(null),
    [name, setName] = useState(''),
    [error, setError] = useState('')
  const [busy, setBusy] = useState(false),
    [version, setVersion] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    void v2<Device[]>('/devices', { signal: abort.signal })
      .then((d) => {
        if (!abort.signal.aborted) {
          setRows(d)
          setError('')
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Не удалось получить устройства.')
      })
    return () => abort.abort()
  }, [version])
  async function change(id?: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (id) await v2('/devices/' + id, { method: 'DELETE' })
      else {
        await v2('/devices/current', { method: 'PUT', body: { label: name.trim(), platform: Platform.OS } })
        setName('')
      }
      setVersion((v) => v + 1)
    } catch {
      setError('Изменение не сохранено. Проверьте соединение.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardScreen>
        <ScrollView {...formScroll} contentContainerStyle={{ padding: 18, gap: 12 }}>
          <Button variant="ghost" onPress={() => router.dismissTo('/more')}>
            Назад
          </Button>
          <OLText variant="display">Устройства</OLText>
          <OLText color={c.muted}>Именованные сеансы вашего аккаунта.</OLText>
          <Input
            label="Название этого устройства"
            value={name}
            onChangeText={setName}
            maxLength={80}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (name.trim()) void change()
            }}
          />
          <Button disabled={busy || !name.trim()} onPress={() => void change()}>
            Сохранить устройство
          </Button>
          {error ? (
            <Button variant="secondary" onPress={() => setVersion((v) => v + 1)}>
              {error} Повторить
            </Button>
          ) : null}
          {!error && !rows ? (
            <OLText>Загрузка…</OLText>
          ) : rows?.length === 0 ? (
            <OLText>Пока нет зарегистрированных сеансов.</OLText>
          ) : null}
          {rows?.map((d) => (
            <Surface key={d.id} style={{ padding: 12, gap: 6 }}>
              <OLText variant="heading">{d.label}</OLText>
              <OLText>
                {d.platform}
                {d.current ? ' · это устройство' : ''}
              </OLText>
              <Button
                variant="secondary"
                disabled={busy}
                onPress={() =>
                  Alert.alert('Завершить сеанс?', d.label, [
                    { text: 'Отмена', style: 'cancel' },
                    { text: 'Отозвать доступ', style: 'destructive', onPress: () => void change(d.id) },
                  ])
                }
              >
                Отозвать доступ
              </Button>
            </Surface>
          ))}
          {__DEV__ ? (
            <Button variant="ghost" onPress={() => router.push('/device-simulator')}>
              Открыть симулятор Omi
            </Button>
          ) : null}
        </ScrollView>
      </KeyboardScreen>
    </SafeAreaView>
  )
}
