import React, { useState } from 'react'
import { TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { AuthShell, AuthSubmit } from '../../components/auth/AuthShell'
import { Input } from '../../components/ui/controls'
import { OLText } from '../../components/ui/primitives'
import { API_CONFIGURED } from '../../config/env'
import { v1 } from '../../services/api/client'
import type { Token } from '../../services/api/types'
import { setSessionToken } from '../../services/auth/auth'
import { useTheme } from '../../theme/ThemeProvider'

const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: 'Проверьте почту и пароль.',
  registration_conflict: 'Этот адрес уже зарегистрирован.',
  registration_disabled: 'Регистрация закрыта.',
  reset_link_invalid: 'Ссылка недействительна или уже использована.',
}

function authFailMessage(e: unknown, fallback: string): string {
  const code = (e as { code?: string })?.code
  if (code && AUTH_ERRORS[code]) return AUTH_ERRORS[code]
  return fallback
}

export default function RegisterScreen() {
  const router = useRouter()
  const passwordInput = React.useRef<React.ComponentRef<typeof TextInput>>(null)
  const { c, dark } = useTheme()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [codeStep, setCodeStep] = useState(false), [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const canSubmit = API_CONFIGURED && email.trim().length > 0 && password.length >= 8

  async function submit() {
    if (busy || !canSubmit) return
    setBusy(true)
    setErr('')
    try {
      if (!codeStep) {
        const res = await v1<{code?:string}|undefined>('/auth/otp', {body:{email:email.trim(),purpose:'register'}})
        setCode(res?.code ?? ''); setCodeStep(true); setBusy(false); return
      }
      const res = await v1<Token>('/auth/register', { body: { email: email.trim(), password, email_otp: code } })
      if (!res.access_token) throw new Error('unexpected_token_shape')
      await setSessionToken(res.access_token)
    } catch (e) {
      setErr(authFailMessage(e, 'Не удалось создать аккаунт.'))
      setBusy(false)
    }
  }

  return (
    <AuthShell
      title="Создать аккаунт"
      description="Укажи почту и придумай пароль для входа."
      mode="register"
      onSwitch={() => router.dismissTo('/login')}
    >
      {codeStep ? <Input label="Код из письма" value={code} onChangeText={v => setCode(v.replace(/\D/g,''))} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" /> : <View style={{ gap: 14 }}>
        <Input
          label="Электронная почта"
          value={email}
          onChangeText={setEmail}
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordInput.current?.focus()}
          keyboardAppearance={dark ? 'dark' : 'light'}
          placeholder="name@example.com"
        />
        <Input
          label="Пароль"
          inputRef={passwordInput}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
          keyboardAppearance={dark ? 'dark' : 'light'}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          placeholder="Придумай пароль"
          maxLength={256}
        />
        <OLText variant="caption" color={c.muted}>
          Минимум 8 символов.
        </OLText>
      </View>}
      <AuthSubmit label={codeStep ? "Создать аккаунт" : "Получить код"} busyLabel="Создаём аккаунт…" busy={busy} enabled={canSubmit && (!codeStep || code.length === 6)} onPress={() => void submit()} />
      {!API_CONFIGURED ? (
        <OLText variant="caption" color={c.muted}>Сервер не настроен.</OLText>
      ) : null}
      {err ? (
        <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
          {err}
        </OLText>
      ) : null}
    </AuthShell>
  )
}
