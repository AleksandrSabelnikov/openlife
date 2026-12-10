import React, { useReducer, useState } from 'react'
import { ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Redirect, useRouter } from 'expo-router'
import { Button, OLText } from '../../components/ui/primitives'
import { useTheme } from '../../theme/ThemeProvider'
import { DeviceManager, SimulatedPendant } from '../../services/devices/omi'

export default function DeviceSimulator() {
  const { c } = useTheme(),
    router = useRouter()
  const [sim] = useState(() => new SimulatedPendant(new DeviceManager(() => {})))
  const [found, setFound] = useState(false)
  const [, refresh] = useReducer((v) => v + 1, 0)
  const action = (fn: () => void) => () => {
    fn()
    refresh()
  }
  if (!__DEV__) return <Redirect href="/more" />
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Button variant="ghost" onPress={() => router.dismissTo('/more')}>
          Назад
        </Button>
        <OLText variant="display">Устройства</OLText>
        <OLText>Симулятор без Bluetooth. Данные не отправляются в аккаунт.</OLText>
        {!found ? (
          <Button onPress={() => setFound(sim.discover().length > 0)}>Найти симулятор</Button>
        ) : (
          <>
            <OLText variant="heading">Omi · симулятор</OLText>
            <OLText>
              {sim.manager.connected ? `Подключён · батарея ${sim.manager.battery}%` : 'Отключён'}
            </OLText>
            <Button onPress={action(() => (sim.manager.connected ? sim.disconnect() : sim.connect()))}>
              {sim.manager.connected ? 'Отключить' : 'Подключить'}
            </Button>
            <Button variant="secondary" onPress={action(() => sim.toggleRecording())}>
              {sim.recording ? 'Остановить генерацию' : 'Разрешить генерацию кадров'}
            </Button>
            <Button disabled={!sim.recording} variant="secondary" onPress={action(() => sim.sample())}>
              Создать кадр
            </Button>
            <Button disabled={!sim.manager.connected || !sim.pending} onPress={action(() => sim.sync())}>
              Синхронизировать
            </Button>
            <OLText>
              Кадров собрано: {sim.manager.received}. Пакетов в буфере: {sim.pending}. Потеряно:{' '}
              {sim.overflow + sim.manager.dropped}.
            </OLText>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}
