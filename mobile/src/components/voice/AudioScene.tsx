// AudioScene (web features/audio-scene.tsx, spec §1 A.1) — компактная
// проекция глобального рекордера на «Сегодня»: dot-field + статус +
// действия. idle → «Начните с голоса» (Записать / Загрузить аудио);
// requesting → «Запрашиваем доступ к микрофону…»; busy → dot + timer +
// Остановить и отправить / Пауза / Продолжить / Отметки и устройство;
// uploading → «Передача на сервер · N%» / «Собираем файл…»;
// idle + pending → «В локальном хранилище запись N, ждущая сети.»

import React, { useState } from 'react'
import { View, useWindowDimensions } from 'react-native'
import { useRouter } from 'expo-router'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { VoiceOrb } from './VoiceOrb'
import type { OrbState } from './dotSim'
import { Icon } from '../ui/Icon'
import { Button, OLText, Surface } from '../ui/primitives'
import {
  discardPending,
  pause,
  resume,
  retryPending,
  stop,
  useRecorder,
  type RecSnapshot,
} from '../../services/recorder'
import { pickAndUploadAudio } from '../../services/fileUpload'
import { fmtBytes, fmtClock } from '../../utils/format'
import { SPEED } from '../../theme/tokens'
import { useTheme } from '../../theme/ThemeProvider'
import { VOICE_SURFACE } from '../../theme/voice'

function sceneState(snap: RecSnapshot): OrbState {
  switch (snap.state) {
    case 'recording':
      return 'recording'
    case 'uploading':
    case 'stopping':
      return 'connecting'
    case 'starting':
      return 'connecting'
    default:
      return 'idle'
  }
}

function SceneDot({ paused }: { paused: boolean }) {
  const { c } = useTheme()
  const scale = useSharedValue(1)
  React.useEffect(() => {
    if (paused) {
      scale.value = 1
    } else {
      scale.value = withRepeat(
        withSequence(
          withTiming(0.68, { duration: SPEED.medium, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: SPEED.medium, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
      )
    }
  }, [paused, scale])
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: paused ? 1 : scale.value }] }))
  return (
    <Animated.View
      style={[
        anim,
        { width: 10, height: 10, borderRadius: 5, backgroundColor: paused ? c.faint : c.ink },
      ]}
    />
  )
}

export function AudioScene({ expanded = false }: { expanded?: boolean }) {
  const router = useRouter()
  const { c, dark } = useTheme()
  const snap = useRecorder()
  const [picking, setPicking] = useState(false)
  const { width, height } = useWindowDimensions()
  const orbSize = expanded
    ? Math.max(100, Math.min(256, width - 84, height * 0.32))
    : Math.max(96, Math.min(172, width - 84))

  const busy = snap.state === 'recording' || snap.state === 'paused'
  const showPending = snap.pendingUri !== null && snap.state === 'idle'

  async function pickFile() {
    if (picking) return
    setPicking(true)
    try {
      const r = await pickAndUploadAudio()
      if (r) router.push(`/upload/${r.id}`)
    } finally {
      setPicking(false)
    }
  }

  return (
    <Surface bordered radius={30} style={{ gap: 12, padding: 20, backgroundColor: VOICE_SURFACE[dark ? 'dark' : 'light'].glass, ...(expanded ? { flexGrow: 1 } : {}) }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', gap: 12, ...(expanded ? { flexGrow: 1 } : {}) }}>
        <VoiceOrb size={orbSize} state={sceneState(snap)} still={snap.state === 'paused'} />

        {snap.state === 'starting' ? (
          <OLText variant="sub" color={c.muted} accessibilityLiveRegion="polite">
            Запрашиваем доступ к микрофону…
          </OLText>
        ) : null}

        {snap.state === 'stopping' ? (
          <OLText variant="sub" color={c.muted} accessibilityLiveRegion="polite">
            Сохраняем аудиофайл…
          </OLText>
        ) : null}

        {busy ? (
          <View style={{ alignItems: 'center', gap: 2 }} accessibilityLiveRegion="polite">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <SceneDot paused={snap.state === 'paused'} />
              <OLText variant="monoTimer" color={c.ink} style={{ fontSize: 22 }}>
                {fmtClock(snap.seconds)}
              </OLText>
            </View>
            <OLText variant="caption" color={c.muted}>
              {snap.state === 'paused' ? 'Пауза — звук не теряется' : 'Запись — волна реагирует на голос'}
            </OLText>
          </View>
        ) : null}

        {snap.state === 'uploading' ? (
          <View style={{ alignItems: 'center', gap: 4 }} accessibilityLiveRegion="polite">
            <OLText variant="sub" color={c.ink}>
              {snap.progress != null ? `Передача на сервер · ${snap.progress}%` : 'Собираем файл…'}
            </OLText>
            {snap.uncertain ? (
              <OLText variant="caption" color={c.muted}>
                Связь прервана. Файл сохранён в приложении и дойдёт позже.
              </OLText>
            ) : null}
          </View>
        ) : null}

        {snap.state === 'idle' && !showPending ? (
          <View style={{ alignItems: 'center', gap: 2 }}>
            <OLText variant={expanded ? 'title' : 'heading'} color={c.ink} style={{ textAlign: 'center' }}>
              {expanded ? 'Ваши разговоры' : 'Аудио'}
            </OLText>
          </View>
        ) : null}

        {showPending ? (
          <View style={{ alignItems: 'center', gap: 4 }}>
            <OLText variant="body" color={c.muted} style={{ textAlign: 'center' }}>
              В локальном хранилище запись {fmtBytes(snap.pendingSize)}, ждущая сети.
            </OLText>
          </View>
        ) : null}
        {snap.state === 'idle' && snap.error ? (
          <OLText variant="caption" color={c.danger} accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
            {snap.error}
          </OLText>
        ) : null}
      </View>

      {snap.state === 'idle' && !showPending ? (
        <View style={{ alignItems: 'center' }}>
          <Button variant="secondary" style={{ borderRadius: 999 }} disabled={picking} onPress={() => void pickFile()}>
            <Icon name="upload" size={17} color={c.ink} />
            {picking ? 'Открываем файлы…' : 'Загрузить аудио'}
          </Button>
        </View>
      ) : null}

      {snap.state === 'idle' && showPending ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          <Button onPress={() => void retryPending()}>Загрузить</Button>
          <Button variant="ghost" onPress={() => void discardPending()}>
            Удалить
          </Button>
        </View>
      ) : null}

      {busy ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            <Button onPress={() => stop()}>
              <Icon name="stop" size={16} color={c.invertedInk} />
              Остановить и отправить
            </Button>
            <Button variant="ghost" onPress={() => (snap.state === 'paused' ? resume() : pause())}>
              <Icon name={snap.state === 'paused' ? 'play' : 'pause'} size={16} color={c.muted} />
              {snap.state === 'paused' ? 'Продолжить' : 'Пауза'}
            </Button>
          </View>
        </View>
      ) : null}
    </Surface>
  )
}
