// Онбординг — четыре шага после регистрации (web features/auth.tsx
// OnboardingPage — дословно).
//
// Шаг 0 — имя (PUT /settings/profile); шаг 1 — возможности; шаг 2 —
// согласия (PUT /settings/consent + v2 PUT /asr/consent, только если
// состояние отличается от серверного); шаг 3 — готово. После каждого
// шага PUT /settings/onboarding {step}. На mobile token берётся из
// auth-store (экран доступен только с сессией).

import React, { useEffect, useState } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { Redirect } from 'expo-router'
import { BrandWord } from '../components/brand/Brand'
import { CenteredFormScreen } from '../components/ui/CenteredFormScreen'
import { Icon } from '../components/ui/Icon'
import { Input } from '../components/ui/controls'
import { Button, OLText } from '../components/ui/primitives'
import { v1, v2 } from '../services/api/client'
import type { Gpu, Privacy } from '../services/api/types'
import {
  nextOnboardingProgress, ONBOARDING_COMPLETE, readOnboardingProgress, type OnboardingProgress,
} from '../services/onboardingProgress'
import { markOnboardingStep } from '../services/profile'
import { useTheme } from '../theme/ThemeProvider'

const STEPS = [
  { title: 'Как вас зовут?', text: 'Имя появится в заголовках протоколов и в отчётах о днях.' },
  { title: 'Что умеет OpenLife', text: 'Записи, расшифровка, протокол, задачи и память — вот весь контур.' },
  { title: 'Согласие на обработку', text: 'Для расшифровки OpenLife сохранит аудио на срок хранения и обработает речь.' },
  { title: 'Готово', text: 'Перед вами — «Главная»: ваши разговоры за день, статистика и задачи.' },
] as const

const FEATURES: { icon: 'mic' | 'upload' | 'chat' | 'memory'; text: string }[] = [
  { icon: 'mic', text: 'Запись разговора с паузой и отметками моментов' },
  { icon: 'upload', text: 'Загрузка аудиофайлов с идемпотентной повторной отправкой' },
  { icon: 'chat', text: 'Протокол встречи, расшифровка с таймкодами, задачи' },
  { icon: 'memory', text: 'Память: наблюдения и ответы на вопросы о договорённостях' },
]

export default function OnboardingScreen() {
  const { c, dark } = useTheme()

  const [step, setStep] = useState<OnboardingProgress>(0)
  const [name, setName] = useState('')
  const [privacy, setPrivacy] = useState<Privacy | null>(null)
  const [gpu, setGpu] = useState<Gpu | null>(null)
  const [gpuOn, setGpuOn] = useState(false)
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // Restore the onboarding step and consent state (web parity: parallel GETs).
  useEffect(() => {
    let alive = true
    void v1<{ onboarding: number }>('/settings/profile', { timeoutMs: 15000 })
      .then(p => {
        if (!alive) return
        const progress = readOnboardingProgress(p.onboarding)
        if (progress === ONBOARDING_COMPLETE) markOnboardingStep(progress)
        setStep(current => current === ONBOARDING_COMPLETE ? current : progress)
      })
      .catch(() => {})
    void v1<Privacy>('/settings/privacy', { timeoutMs: 15000 })
      .then(p => {
        if (alive) setPrivacy(p)
      })
      .catch(() => {})
    void v2<Gpu>('/asr/config', { timeoutMs: 15000 })
      .then(g => {
        if (!alive) return
        setGpu(g)
        // A fresh account starts with remote GPU ASR enabled so uploads work
        // out of the box; the toggle stays visible so the consent is informed.
        setGpuOn(g.enabled)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  async function advance() {
    if (busy || step === ONBOARDING_COMPLETE || (step === 0 && !name.trim())) return
    if (step === 0) Keyboard.dismiss()
    setBusy(true)
    setErr('')
    try {
      if (step === 0 && name.trim()) {
        await v1<void>('/settings/profile', { method: 'PUT', body: { name: name.trim() } })
      }
      if (step === 2) {
        if (accept && privacy && !privacy.accepted) {
          const updated = await v1<Privacy>('/settings/consent', {
            method: 'PUT',
            body: { accepted: true, policy_version: privacy.policy_version },
          })
          setPrivacy(updated)
        }
        if (gpu?.scope && gpuOn !== gpu.enabled) {
          const updated = await v2<Gpu>('/asr/consent', {
            method: 'PUT',
            body: { accepted: gpuOn, scope: gpu.scope },
          })
          setGpu(updated)
        }
      }
      const next = nextOnboardingProgress(step)
      await v1<void>('/settings/onboarding', { method: 'PUT', body: { step: next } })
      markOnboardingStep(next)
      setStep(next)
    } catch {
      setErr('Не удалось сохранить шаг. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  if (step === ONBOARDING_COMPLETE) return <Redirect href="/today" />

  const { title, text } = STEPS[step]
  return (
    <CenteredFormScreen liftOnKeyboard={step === 0}>
      <View style={{ gap: 16 }}>
        <View accessible accessibilityLabel="OpenLife" style={{ alignSelf: 'flex-start', marginLeft: 4 }}>
          <BrandWord width={106} color={c.ink} />
        </View>
        <View
          style={{
            backgroundColor: c.surface,
            borderColor: c.borderSubtle,
            borderWidth: 1,
            borderRadius: 24,
            padding: 18,
            gap: 16,
          }}
        >
          <View style={{ gap: 8 }}>
            <OLText variant="caption" color={c.muted}>Шаг {step + 1} из {STEPS.length}</OLText>
            <View aria-hidden style={{ flexDirection: 'row', gap: 6 }}>
              {STEPS.map(({ title }, i) => (
                <View key={title} style={{
                  flex: 1, height: 3, borderRadius: 2,
                  backgroundColor: i <= step ? c.ink : c.border,
                }} />
              ))}
            </View>
          </View>
          <OLText variant="h2">{title}</OLText>
          <OLText variant="body" color={c.muted}>
            {text}
          </OLText>

          {step === 0 ? (
            <Input
              label="Имя"
              value={name}
              onChangeText={setName}
              maxLength={80}
              autoComplete="name"
              autoCapitalize="words"
              keyboardAppearance={dark ? 'dark' : 'light'}
              returnKeyType="next"
              onSubmitEditing={() => void advance()}
              placeholder="Как к вам обращаться"
            />
          ) : null}

          {step === 1 ? (
            <View style={{ gap: 12 }}>
              {FEATURES.map(f => (
                <View key={f.icon} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <View style={{ marginTop: 2 }}>
                    <Icon name={f.icon} size={18} color={c.ink} />
                  </View>
                  <OLText variant="sub" color={c.ink}>
                    {f.text}
                  </OLText>
                </View>
              ))}
            </View>
          ) : null}

          {step === 2 ? (
            <View style={{ gap: 12 }}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!privacy?.accepted || accept, disabled: !privacy || privacy.accepted }}
                disabled={!privacy || privacy.accepted || busy} onPress={() => setAccept(v => !v)}
                style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Icon name={privacy?.accepted || accept ? 'check' : 'plus'} size={18} color={c.muted} />
                <OLText variant="sub" color={c.ink} style={{ flex: 1 }}>
                  Разрешаю сохранять аудио на срок {privacy?.retention_days ?? '…'} дн. и обрабатывать речь
                </OLText>
              </Pressable>
              {gpu?.available ? (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: gpuOn }}
                  onPress={() => setGpuOn(v => !v)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 10,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Icon name={gpuOn ? 'check' : 'close'} size={18} color={gpuOn ? c.ink : c.muted} />
                  <OLText variant="sub" color={c.ink}>
                    Разрешаю передачу аудио на сервер для расшифровки
                  </OLText>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {step === 3 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon name="check" size={18} color={c.ink} />
              <OLText variant="sub" color={c.ink}>
                Настройка завершена. Разрешения можно изменить в настройках.
              </OLText>
            </View>
          ) : null}

          {err ? (
            <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
              {err}
            </OLText>
          ) : null}

          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            {step > 0 ? (
              <Button variant="ghost" disabled={busy} onPress={() => setStep(s => readOnboardingProgress(s - 1))}>
                Назад
              </Button>
            ) : null}
            <Button disabled={busy || (step === 0 && !name.trim())} loading={busy && step !== 3} onPress={() => void advance()}>
              {step === 3 ? 'Открыть «Главную»' : 'Далее'}
            </Button>
          </View>
        </View>
      </View>
    </CenteredFormScreen>
  )
}
