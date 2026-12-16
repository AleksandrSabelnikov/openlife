import NetInfo from '@react-native-community/netinfo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, AppState, Text, View } from 'react-native'
import type { Session } from './api'
import { consent, enqueue, pending, permissions, removeTake, upload, type Take } from './queue'
import { Button, s } from './ui'

function confirm(title: string, message: string) {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: 'Отмена', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Разрешить', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  )
}

export function Outbox({
  session,
  refresh,
  report,
}: {
  session: Session
  refresh: () => void
  report: (e: unknown) => void
}) {
  const [takes, setTakes] = useState(() => pending(session))
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const sync = useCallback(
    async (selected?: Take) => {
      if (active.current) return
      const controller = new AbortController()
      active.current = controller
      setBusy(true)
      try {
        if (selected) {
          const grants = await permissions(session).catch((e) => {
            // An explicit send while offline can be retried, but the retry must
            // never grant consent on the user's behalf.
            if (!selected.queued && !controller.signal.aborted && e instanceof TypeError) {
              enqueue(session, selected)
            }
            throw e
          })
          if (controller.signal.aborted) return
          if (!grants.asr.available) throw new Error('no_asr')
          if (!grants.privacy.accepted || !grants.asr.enabled) {
            if (
              !(await confirm(
                'Разрешить обработку?',
                `OpenLife будет хранить и обрабатывать записи на ${session.server} и передавать аудио для распознавания на ${grants.asr.host}`,
              ))
            )
              return
            if (controller.signal.aborted) return
            await consent(session, grants)
          }
          if (controller.signal.aborted) return
          if (!selected.queued) enqueue(session, selected)
        }
        for (const take of pending(session)) {
          if (!take.queued || (selected && take.key !== selected.key)) continue
          if (controller.signal.aborted) return
          try {
            await upload(session, take, controller.signal)
            if (!controller.signal.aborted) refresh()
          } catch (e) {
            if (!controller.signal.aborted) report(e)
          }
        }
      } catch (e) {
        if (!controller.signal.aborted) report(e)
      } finally {
        if (active.current === controller) {
          active.current = null
          setTakes(pending(session))
          setBusy(false)
        }
      }
    },
    [session, refresh, report],
  )

  useEffect(() => {
    const off = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) void sync()
    })
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync()
    })
    return () => {
      off()
      listener.remove()
      active.current?.abort()
      active.current = null
    }
  }, [sync])

  if (!takes.length) return null
  return (
    <View style={s.panel}>
      <Text style={s.heading}>{busy ? 'Синхронизация…' : 'На телефоне'}</Text>
      {takes.map((take) => (
        <View key={take.key} style={{ gap: 8 }}>
          <Text style={s.hint}>
            {new Date(take.recordedAt).toLocaleString('ru-RU')} · {take.queued ? 'В очереди' : 'Черновик'}
          </Text>
          <View style={s.row}>
            <Button
              primary
              title={take.queued ? 'Повторить' : 'Отправить'}
              disabled={busy}
              onPress={() => sync(take)}
            />
            <Button
              title="Удалить"
              disabled={busy}
              onPress={() =>
                Alert.alert('Удалить с телефона?', 'Локальную копию нельзя будет восстановить', [
                  { text: 'Отмена', style: 'cancel' },
                  {
                    text: 'Удалить',
                    style: 'destructive',
                    onPress: () => {
                      if (active.current) return
                      try {
                        removeTake(session, take)
                        setTakes(pending(session))
                      } catch (e) {
                        report(e)
                      }
                    },
                  },
                ])
              }
            />
          </View>
        </View>
      ))}
    </View>
  )
}
