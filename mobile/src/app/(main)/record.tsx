// Записать разговор (web features/record.tsx, spec §9 — адаптация под iOS).
//
// Отличия от web (задокументировано в WEB_MOBILE_PARITY.md):
//  - вместо canvas-волны — брендовый dot-field (DotField, Skia/статичный);
//  - «Микрофон браузера» → «Микрофон телефона», «в браузере» → «в приложении»;
//  - «Разрешите доступ в браузере» → «Разрешите доступ в настройках iOS»;
//  - нет выбора микрофонного устройства (iOS не даёт приложению менять
//    аппаратный вход — IOS_LIMITATIONS.md).
//  - прогресс загрузки не отчитывается RN fetch'ем → progress всегда null,
//    UI показывает состояние без фиктивного процента.

import React, { useEffect, useState } from 'react'
import { ScrollView, View, useWindowDimensions } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useIsFocused, useRouter } from 'expo-router'
import NetInfo from '@react-native-community/netinfo'
import { getRecordingPermissionsAsync } from 'expo-audio'
import { VoiceOrb } from '../../components/voice/VoiceOrb'
import { VoiceBackdrop } from '../../components/voice/VoiceBackdrop'
import { ProcessingAction, ProcessingCue } from '../../components/activity/ProcessingCue'
import type { OrbState } from '../../components/voice/dotSim'
import { Icon } from '../../components/ui/Icon'
import { InteractivePressable } from '../../components/ui/InteractivePressable'
import { Input } from '../../components/ui/controls'
import { Button, IconButton, OLText, Surface } from '../../components/ui/primitives'
import {
  addMark,
  cancel,
  discardPending,
  onRecorded,
  pause,
  resume,
  retryPending,
  start,
  stop,
  useRecorder,
  type RecSnapshot,
} from '../../services/recorder'
import { describe, terminal, useActivity } from '../../services/activity'
import { fmtBytes, fmtClock } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

function dotState(snap: RecSnapshot): OrbState {
  switch (snap.state) {
    case 'starting':
      return 'connecting'
    case 'recording':
      return 'recording'
    case 'uploading':
    case 'stopping':
      return 'connecting'
    case 'paused':
      return 'idle'
    default:
      return snap.error ? 'error' : 'idle'
  }
}

export default function RecordScreen() {
  const router = useRouter()
  const focused = useIsFocused()
  const { c } = useTheme()
  const { width, height } = useWindowDimensions()
  const snap = useRecorder()

  const [micGranted, setMicGranted] = useState<boolean | null>(null)
  const [markLabel, setMarkLabel] = useState('')
  const [offline, setOffline] = useState(false)
  const [receiptId, setReceiptId] = useState<string | null>(null)

  const busy = snap.state === 'recording' || snap.state === 'paused'
  const sending = snap.state === 'stopping' || snap.state === 'uploading'
  const followReceipt = snap.state === 'idle' ? receiptId : null
  const { snapshot, connection } = useActivity(followReceipt, focused && !!followReceipt)
  const result = snapshot?.record.id === followReceipt ? snapshot : null
  const ready = result?.record.status === 'ready'
  const finished = result ? terminal(result.record.status) : false

  // Permission state without prompting (web: devices.length check).
  useEffect(() => {
    let alive = true
    void getRecordingPermissionsAsync()
      .then(r => {
        if (alive) setMicGranted(r.granted)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [snap.state])

  // Offline banner (web: online/offline events).
  useEffect(
    () => NetInfo.addEventListener(s => setOffline(s.isConnected === false)),
    [],
  )

  // Keep the result in place; only an explicit tap opens another route.
  useEffect(() => {
    if (focused) return onRecorded(setReceiptId)
  }, [focused])

  const orbSize = Math.max(120, Math.min(330, width - 48, height * 0.42))
  const compact = busy || sending || !!followReceipt

  let actionName: string
  let actionDesc: string
  if (followReceipt) {
    actionName = ready ? 'Протокол готов' : describe(result)
    actionDesc = !finished && connection === 'offline' ? 'Не удалось обновить статус. Повторяем подключение…' : ''
  } else if (snap.state === 'starting') {
    actionName = 'Запрашиваем доступ к микрофону'
    actionDesc = 'Разрешите доступ в настройках iOS.'
  } else if (snap.state === 'stopping') {
    actionName = 'Сохраняем аудио…'
    actionDesc = ''
  } else if (snap.state === 'uploading') {
    actionName = 'Отправляем аудио…'
    actionDesc = ''
  } else if (snap.state === 'paused') {
    actionName = 'Пауза'
    actionDesc = ''
  } else if (snap.state === 'recording') {
    actionName = 'Запись'
    actionDesc = ''
  } else {
    actionName = 'Готово к записи'
    actionDesc = ''
  }

  const showPending = snap.pendingUri !== null && snap.state === 'idle'

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top', 'bottom']}>
      <VoiceBackdrop recording />
      <View style={{
        paddingHorizontal: 18, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12,
      }}>
        <IconButton label="Закрыть экран записи" style={{ backgroundColor: c.fill, borderRadius: 22 }} onPress={() => {
          if (router.canGoBack()) router.back()
          else router.replace('/today')
        }}>
          <Icon name="close" size={20} color={c.ink} />
        </IconButton>
        <OLText variant="title" style={{ flex: 1 }}>Запись</OLText>
      </View>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12, gap: 16 }}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ flexGrow: 1, gap: 14 }}>
          {/* rec-top */}
          {snap.state === 'idle' && micGranted === false && !showPending && !followReceipt ? (
            <View style={{
              alignSelf: 'center', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8,
              paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: c.fill,
            }} accessibilityLiveRegion="polite">
                  <Icon name="mic" size={16} color={c.muted} />
                  <OLText variant="caption" color={c.muted} style={{ flexShrink: 1 }}>
                    Доступ к микрофону при старте
                  </OLText>
            </View>
          ) : null}

          {/* rec-stage: dot-field + action line */}
          <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <VoiceOrb size={compact ? 120 : orbSize}
              state={followReceipt ? (ready ? 'success' : finished ? 'error' : 'connecting') : dotState(snap)}
              still={snap.state === 'paused'} />
            <View style={{ minHeight: compact ? 90 : undefined, width: '100%', justifyContent: 'center' }}>
              {busy ? (
                <View style={{ alignItems: 'center', gap: 4 }}>
                  <OLText variant="monoTimer" style={{ fontSize: 54, lineHeight: 64 }} accessibilityLabel={`Таймер записи: ${fmtClock(snap.seconds)}`}>
                    {fmtClock(snap.seconds)}
                  </OLText>
                  <OLText variant="subStrong" accessibilityLiveRegion="polite">{actionName}</OLText>
                </View>
              ) : <ProcessingCue label={actionName} detail={actionDesc || undefined} />}
            </View>
          </View>

          {/* offline notice */}
          {offline && (busy || snap.state === 'uploading') ? (
            <OLText variant="body" color={c.warning} accessibilityLiveRegion="polite">
              {busy ? 'Нет сети. Запись продолжается на телефоне.' : 'Нет сети. Если отправка не удастся, запись останется на телефоне.'}
            </OLText>
          ) : null}

          {/* idle error */}
          {snap.error && snap.state === 'idle' ? (
            <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
              {snap.error}
            </OLText>
          ) : null}

          {/* idle controls */}
          {followReceipt ? (
            <View style={{ gap: 8 }}>
              <ProcessingAction ready={ready} onPress={() => router.push(ready
                ? `/conversation/${followReceipt}?tab=minutes`
                : `/upload/${followReceipt}`)} />
              <Button variant="ghost" onPress={() => { setReceiptId(null); setMarkLabel('') }}>Новая запись</Button>
            </View>
          ) : null}
          {(snap.state === 'idle' && !showPending && !followReceipt) || snap.state === 'starting' ? (
            <Button
              variant="accent"
              fullWidth
              disabled={snap.state === 'starting'}
              onPress={() => void start()}
              style={{ minHeight: 56, borderRadius: 999 }}
              accessibilityLabel="Начать запись"
            >
              <Icon name="mic" size={18} color={c.invertedInk} />
              {snap.state === 'starting' ? 'Запрашиваем доступ…' : 'Начать запись'}
            </Button>
          ) : null}

          {/* busy controls */}
          {busy ? (
            <Surface bordered radius={24} style={{ gap: 14, padding: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28 }}>
                <InteractivePressable
                  accessibilityRole="button"
                  feedback="selection"
                  pressedScale={0.92}
                  accessibilityLabel={snap.state === 'paused' ? 'Продолжить' : 'Пауза'}
                  onPress={() => (snap.state === 'paused' ? resume() : pause())}
                  style={({ pressed }) => ({
                    width: 60,
                    height: 60,
                    borderRadius: 30,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: c.fill,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Icon name={snap.state === 'paused' ? 'play' : 'pause'} size={22} color={c.ink} />
                </InteractivePressable>
                <InteractivePressable
                  accessibilityRole="button"
                  feedback="light"
                  pressedScale={0.94}
                  accessibilityLabel="Остановить и загрузить"
                  onPress={() => stop()}
                  style={({ pressed }) => ({
                    width: 76,
                    height: 76,
                    borderRadius: 38,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: c.surfaceInverted,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Icon name="stop" size={26} color={c.invertedInk} />
                </InteractivePressable>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
                <Button variant="ghost" disabled={snap.state === 'paused'} onPress={() => addMark(markLabel)}>
                  <Icon name="flag" size={16} color={c.muted} />
                  Отметить момент
                </Button>
                <Button variant="ghost" onPress={() => cancel()}>
                  <Icon name="close" size={16} color={c.danger} />
                  Отменить запись
                </Button>
              </View>
              <Input
                label="Подпись к отметке (необязательно)"
                value={markLabel}
                onChangeText={setMarkLabel}
                maxLength={120}
                placeholder="например: договорились о сроках"
              />
              {snap.marks.length > 0 ? (
                <View accessibilityLabel="Отметки" style={{ gap: 6 }}>
                  {snap.marks.map((m, i) => (
                    <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
                      <OLText variant="monoSmall" color={c.muted} style={{ minWidth: 44 }}>
                        {fmtClock(m.at)}
                      </OLText>
                      <OLText variant="sub" color={c.ink}>
                        {m.label || 'Важный момент'}
                      </OLText>
                    </View>
                  ))}
                </View>
              ) : null}
            </Surface>
          ) : null}

          {/* pending local file */}
          {showPending ? (
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 6 }}>
              <OLText variant="body" color={c.muted} style={{ textAlign: 'center' }}>
                В локальном хранилище запись {fmtBytes(snap.pendingSize)}, ждущая загрузки
                {snap.uncertain ? ' (связь была прервана)' : ''}.
              </OLText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
                <Button onPress={() => void retryPending()}>Загрузить сохранённое</Button>
                <Button variant="ghost" onPress={() => void discardPending()}>
                  Удалить
                </Button>
              </View>
            </View>
          ) : null}

        </View>
      </ScrollView>
    </SafeAreaView>
  )
}
