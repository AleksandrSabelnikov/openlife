// Вход (web features/auth.tsx LoginPage — дословно).
//
// POST /api/v1/auth/login {email, password} → {access_token} (43 символа,
// 24 ч, без refresh). Ошибки: invalid_credentials → «Проверьте почту и
// пароль.», всё остальное → «Не удалось войти. Проверьте данные и
// соединение.»

import React, { useState } from 'react'
import { TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { AuthShell, AuthSubmit } from '../../components/auth/AuthShell'
import { Input } from '../../components/ui/controls'
import { Button, OLText } from '../../components/ui/primitives'
import { login } from '../../services/auth/auth'
import { useTheme } from '../../theme/ThemeProvider'
import { API_CONFIGURED } from '../../config/env'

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

export default function LoginScreen() {
  const router = useRouter()
  const passwordInput = React.useRef<React.ComponentRef<typeof TextInput>>(null)
  const { c, dark } = useTheme()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const canSubmit = API_CONFIGURED && email.trim().length > 0 && password.length > 0

  async function submit() {
    if (busy || !canSubmit) return
    setBusy(true)
    setErr('')
    try {
      await login(email.trim(), password)
      // The protected root stack returns to the index route on sign-in.
    } catch (e) {
      setErr(authFailMessage(e, 'Не удалось войти. Проверьте данные и соединение.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      title="Войти в OpenLife"
      description="Ваши записи и протоколы — в одном месте."
      mode="login"
      onSwitch={() => router.push('/register')}
    >
      <View style={{ gap: 14 }}>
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
          autoComplete="current-password"
          keyboardAppearance={dark ? 'dark' : 'light'}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          placeholder="Введите пароль"
        />
      </View>
      <View style={{ gap: 8 }}>
        <AuthSubmit label="Войти" busyLabel="Входим…" busy={busy} enabled={canSubmit} onPress={() => void submit()} />
        {!API_CONFIGURED ? (
          <OLText variant="caption" color={c.faint}>
            Сервер не настроен (EXPO_PUBLIC_API_URL). Задайте адрес бэкенда и перезапустите Metro.
          </OLText>
        ) : null}
      </View>
      {err ? (
        <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
          {err}
        </OLText>
      ) : null}
      <Button variant="ghost" style={{ alignSelf: 'center' }} onPress={() => router.push('/forgot-password')}>
        Забыли пароль?
      </Button>
    </AuthShell>
  )
}
