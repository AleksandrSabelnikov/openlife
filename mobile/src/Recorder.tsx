import { useState } from 'react'
import { Text, View } from 'react-native'
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio'
import { Button, s } from './ui'
import { duration } from './day'
import { saveDraft } from './queue'
import type { Session } from './api'

const options = {
  ...RecordingPresets.HIGH_QUALITY,
  directory: 'document' as const,
  isMeteringEnabled: true,
  numberOfChannels: 1,
  bitRate: 64000,
}

export function Recorder({ session, close }: { session: Session; close: () => void }) {
  const recorder = useAudioRecorder(options)
  const status = useAudioRecorderState(recorder, 140)
  const [started, setStarted] = useState(0)
  const [stopped, setStopped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      setError('Не удалось выполнить действие — попробуйте ещё раз')
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    const permission = await AudioModule.requestRecordingPermissionsAsync()
    if (!permission.granted) {
      setError('Разрешите доступ к микрофону в настройках телефона')
      return
    }
    await setAudioModeAsync({
      allowsRecording: true,
      allowsBackgroundRecording: true,
      playsInSilentMode: true,
    })
    try {
      await recorder.prepareToRecordAsync()
      recorder.record()
      setStarted(Date.now())
    } catch (e) {
      await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false })
      throw e
    }
  }
  async function finish() {
    if (!stopped) {
      await recorder.stop()
      setStopped(true)
      await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false }).catch(
        () => undefined,
      )
    }
    if (!recorder.uri) throw new Error('missing_audio')
    saveDraft(session, recorder.uri, started)
    close()
  }
  const level = status.isRecording ? Math.max(0, Math.min(1, ((status.metering ?? -60) + 60) / 54)) : 0
  const phase = status.durationMillis / 480
  return (
    <View style={s.panel}>
      <Text style={s.heading}>
        {stopped ? 'Сохранение' : !started ? 'Новая запись' : status.isRecording ? 'Идёт запись' : 'Пауза'}
      </Text>
      {!started ? (
        <>
          <Text style={s.body}>Предупредите участников и получите согласие на запись</Text>
          <Text style={s.hint}>Звук останется на телефоне до отправки</Text>
          <Button primary title="Начать запись" disabled={busy} onPress={() => run(start)} />
          <Button title="Отмена" disabled={busy} onPress={close} />
        </>
      ) : (
        <>
          <Text style={[s.title, { textAlign: 'center', fontVariant: ['tabular-nums'] }]}>
            {duration(status.durationMillis / 1000)}
          </Text>
          <View
            style={{
              height: 92,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            {Array.from({ length: 42 }, (_, i) => {
              const height =
                4 + 80 * level * Math.abs(Math.sin(i * 0.26 + phase) * Math.sin(i * 0.09 + phase * 0.47))
              return (
                <View key={i} style={{ width: 3, height, borderRadius: 3, backgroundColor: '#181818' }} />
              )
            })}
          </View>
          {!stopped && (
            <Button
              title={status.isRecording ? 'Пауза' : 'Продолжить'}
              disabled={busy}
              onPress={() =>
                run(async () => {
                  if (recorder.getStatus().isRecording) recorder.pause()
                  else recorder.record()
                })
              }
            />
          )}
          <Button
            primary
            disabled={busy}
            title={stopped ? 'Повторить сохранение' : 'Завершить и сохранить'}
            onPress={() => run(finish)}
          />
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
