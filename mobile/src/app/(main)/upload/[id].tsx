// Загрузка / обработка (web features/upload.tsx JobPanel, spec §10 A.1).
//
// Mobile: файл выбирается не перетаскиванием, а камерой (запись на
// /record) — после остановки записи рекордер сам ведёт сюда по id.
// Экран — панель обработки: статусная строка, ProcessingTimeline,
// «Остановить обработку» / «Повторить обработку», и по готовности —
// переход в карточку разговора.

import React, { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter, useLocalSearchParams } from 'expo-router'
import { useActivity } from '../../../services/activity'
import { ProcessingTimeline } from '../../../components/activity/ProcessingTimeline'
import { ProcessingAction } from '../../../components/activity/ProcessingCue'
import { Button, OLText } from '../../../components/ui/primitives'
import { useTheme } from '../../../theme/ThemeProvider'

export default function UploadScreen() {
  const router = useRouter()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { c } = useTheme()
  const { snapshot, connection, cancel, retry } = useActivity(typeof id === 'string' ? id : null)
  const [actionBusy, setActionBusy] = useState(false)

  const a = snapshot
  const ready = a?.record.status === 'ready'
  const status = a?.record.status

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }}>
        <OLText variant="display">{a?.record.title || 'Запись'}</OLText>
        {connection === 'offline' || connection === 'reconnecting' ? (
          <OLText color={c.muted} accessibilityLiveRegion="polite">Нет связи. Восстанавливаем соединение…</OLText>
        ) : null}
        {ready ? <ProcessingAction ready onPress={() => router.replace(`/conversation/${id}?tab=minutes`)} /> : null}

        {a ? (
          <View
            accessibilityLabel="Обработка записи"
            style={{ backgroundColor: c.surface, borderColor: c.borderSubtle, borderWidth: 1, borderRadius: 20, padding: 16, gap: 14 }}
          >
            <ProcessingTimeline
              activity={a}
              variant="detailed"
              actions={
                <>
                  {status === 'queued' ? (
                    <Button
                      variant="ghost"
                      disabled={actionBusy || a.cancel_requested}
                      loading={actionBusy}
                      onPress={async () => {
                        setActionBusy(true)
                        try {
                          await cancel()
                        } finally {
                          setActionBusy(false)
                        }
                      }}
                    >
                      Остановить обработку
                    </Button>
                  ) : null}
                  {status === 'failed' || status === 'cancelled' ? (
                    <Button
                      disabled={actionBusy}
                      loading={actionBusy}
                      onPress={async () => {
                        setActionBusy(true)
                        try {
                          await retry()
                        } finally {
                          setActionBusy(false)
                        }
                      }}
                    >
                      Повторить обработку
                    </Button>
                  ) : null}
                </>
              }
            />
            <Button variant="ghost" onPress={() => router.dismissTo('/today')}>
              Свернуть
            </Button>
          </View>
        ) : (
          <View style={{ backgroundColor: c.surface, borderColor: c.borderSubtle, borderWidth: 1, borderRadius: 20, padding: 24, alignItems: 'center', gap: 8 }}>
            <OLText variant="body" color={c.muted}>
              Запрашиваем состояние…
            </OLText>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}
