import React, { useState } from 'react'
import { useRouter } from 'expo-router'
import { AuthShell } from '../../components/auth/AuthShell'
import { Input } from '../../components/ui/controls'
import { Button, OLText } from '../../components/ui/primitives'
import { v1 } from '../../services/api/client'

export default function Recovery() {
  const router = useRouter()
  const [step, next] = useState<'email' | 'code' | 'password' | 'done'>('email')
  const [email, setEmail] = useState(''),
    [code, setCode] = useState('')
  const [token, setToken] = useState(''),
    [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  async function submit() {
    if (busy) return
    setBusy(true)
    fail('')
    try {
      if (step === 'email') {
        const result = await v1<{ code?: string } | undefined>('/auth/otp', {
          body: { email: email.trim(), purpose: 'reset' },
        })
        setCode(result?.code ?? '')
        next('code')
      } else if (step === 'code') {
        const result = await v1<{ reset_token: string }>('/auth/reset/verify', {
          body: { email: email.trim(), code },
        })
        setToken(result.reset_token)
        setCode('')
        next('password')
      } else {
        await v1('/auth/reset', { body: { token, password } })
        setToken('')
        setPassword('')
        next('done')
      }
    } catch {
      fail(
        step === 'code'
          ? 'Проверьте код из последнего письма.'
          : 'Не удалось выполнить действие. Попробуйте позже.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthShell
      title="Восстановление пароля"
      description={step === 'done' ? 'Пароль изменён' : 'Подтвердите почту, чтобы выбрать новый пароль.'}
    >
      {step === 'email' && (
        <Input
          label="Почта"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
        />
      )}
      {step === 'code' && (
        <Input
          label="Код из письма"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, ''))}
          maxLength={6}
          keyboardType="number-pad"
          autoComplete="one-time-code"
        />
      )}
      {step === 'password' && (
        <Input
          label="Новый пароль"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
        />
      )}
      {error ? <OLText accessibilityLiveRegion="polite">{error}</OLText> : null}
      {step !== 'done' && (
        <Button
          disabled={
            busy ||
            (step === 'email' ? !email.trim() : step === 'code' ? code.length !== 6 : password.length < 8)
          }
          onPress={() => void submit()}
        >
          {step === 'email' ? 'Получить код' : step === 'code' ? 'Подтвердить код' : 'Сменить пароль'}
        </Button>
      )}
      {step === 'code' && (
        <Button
          disabled={busy}
          variant="ghost"
          onPress={() => {
            fail('')
            next('email')
          }}
        >
          Запросить другой код
        </Button>
      )}
      <Button variant="ghost" onPress={() => router.replace('/login')}>
        К входу
      </Button>
    </AuthShell>
  )
}
