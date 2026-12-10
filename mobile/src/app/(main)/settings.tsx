// Настройки (web features/settings.tsx, spec §11 — дословно).
//
// 10 секций: Профиль, Оформление, Обработка записей, Срок хранения,
// Распознавание, Ограничения записей, Пароль, Сессии, Вебхуки,
// Удаление аккаунта. Общий busy-флаг блокирует все mutation-действия.
//
// Мобильные эквиваленты: web select (срок хранения) → BottomSheet;
// «в этом браузере» → «в этом приложении» (см. WEB_MOBILE_PARITY.md);
// logout-all / delete → logout() (роутер возвращает на вход).

import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { v1, v2 } from '../../services/api/client'
import type { Gpu, Privacy, Profile, RecordingLimits, SessionInfo, WebhookRow } from '../../services/api/types'
import { refreshProfile, useProfile } from '../../services/profile'
import { logout } from '../../services/auth/auth'
import { Icon } from '../../components/ui/Icon'
import { Button, IconButton, OLText, PageIntro, Surface } from '../../components/ui/primitives'
import { BottomSheet, Segmented, SwitchRow } from '../../components/ui/controls'
import { KeyboardScreen, formScroll } from '../../components/ui/KeyboardScreen'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { fmtBytes } from '../../utils/format'
import { setHaptics, usePrefs, useTheme, type ThemeMode } from '../../theme/ThemeProvider'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Surface bordered accessibilityLabel={title} style={{ gap: 8, padding: 16 }}>
      <OLText variant="heading" color={useTheme().c.ink}>
        {title}
      </OLText>
      {children}
    </Surface>
  )
}

export default function SettingsScreen() {
  const router = useRouter()
  const { section } = useLocalSearchParams<{ section?: string }>()
  const sections = { profile: 'Профиль', appearance: 'Оформление', privacy: 'Записи и приватность', security: 'Безопасность', integrations: 'Интеграции' }
  const current = section && Object.hasOwn(sections, section) ? section as keyof typeof sections : null
  const { c, mode, setMode, setBgEnabled } = useTheme()
  const { bgEnabled, haptics } = usePrefs()
  const profile = useProfile()
  const [privacy, setPrivacy] = useState<Privacy>()
  const [limits, setLimits] = useState<RecordingLimits>()
  const [gpu, setGpu] = useState<Gpu>()
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const [name, setName] = useState('')
  const [currentPw, setCurrentPw] = useState('')
  const [nextPw, setNextPw] = useState('')
  const [confirmDelete, setConfirmDelete] = useState('')

  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([])
  const [webhooksLoaded, setWebhooksLoaded] = useState(false)
  const [hookUrl, setHookUrl] = useState('')
  const [hookEvents, setHookEvents] = useState('conversation.ready')
  const [hookSecret, setHookSecret] = useState('')

  const [retentionOpen, setRetentionOpen] = useState(false)

  // init: 4 GET (spec §11 B). First failure → page error.
  useEffect(() => {
    let alive = true
    void v1<Privacy>('/settings/privacy')
      .then(d => {
        if (alive) { setPrivacy(d); setErr('') }
      })
      .catch(() => {
        if (alive) setErr('Не удалось открыть настройки. Проверьте соединение.')
      })
    void v1<RecordingLimits>('/recordings/limits')
      .then(d => {
        if (alive) setLimits(d)
      })
      .catch(() => {})
    void v1<Profile>('/settings/profile')
      .then(d => {
        if (alive) setName(d.name ?? '')
      })
      .catch(() => {})
    void v2<Gpu>('/asr/config')
      .then(d => {
        if (alive) setGpu(d)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [ver])

  useEffect(() => {
    let alive = true
    void v1<SessionInfo[]>('/auth/sessions')
      .then(d => {
        if (alive) setSessions(d)
      })
      .catch(() => {})
    void v2<WebhookRow[]>('/webhooks')
      .then(d => {
        if (alive) {
          setWebhooks(d)
          setWebhooksLoaded(true)
        }
      })
      .catch(() => {
        if (alive) setWebhooksLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [ver])

  async function saveName() {
    const t = name.trim()
    if (!t || busy) return
    setBusy(true)
    try {
      await v1<Profile>('/settings/profile', { method: 'PUT', body: { name: t } })
      await refreshProfile()
      setNotice('')
    } catch {
      setErr('Имя не сохранено.')
    } finally {
      setBusy(false)
    }
  }

  async function setConsent(accepted: boolean) {
    if (!privacy || busy) return
    setErr('')
    setBusy(true)
    try {
      const d = await v1<Privacy>('/settings/consent', {
        method: 'PUT',
        body: { accepted, policy_version: privacy.policy_version },
      })
      setPrivacy(d)
    } catch {
      setErr('Согласие не сохранено. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  async function setRetention(days: number) {
    if (busy) return
    setErr('')
    setBusy(true)
    try {
      const d = await v1<Privacy>('/settings/retention', { method: 'PUT', body: { days } })
      setPrivacy(d)
    } catch {
      setErr('Срок хранения не сохранён. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleGpu() {
    if (!gpu?.scope || busy) return
    setErr('')
    setBusy(true)
    try {
      const d = await v2<Gpu>('/asr/consent', {
        method: 'PUT',
        body: { accepted: !gpu.enabled, scope: gpu.scope },
      })
      setGpu(d)
    } catch {
      setErr('Не удалось изменить режим распознавания.')
    } finally {
      setBusy(false)
    }
  }

  async function changePassword() {
    if (busy || !currentPw || nextPw.length < 8) return
    setErr('')
    setBusy(true)
    try {
      await v1('/auth/change-password', {
        method: 'POST',
        body: { current: currentPw, password: nextPw },
      })
      setNotice('Пароль сменён.')
      setCurrentPw('')
      setNextPw('')
    } catch (e) {
      const detail = e instanceof Error ? e.message : ''
      setErr(detail.includes('invalid_credentials') ? 'Текущий пароль неверен.' : 'Пароль не сменён.')
    } finally {
      setBusy(false)
    }
  }

  async function logoutAll() {
    if (busy) return
    setBusy(true)
    try {
      await v1<void>('/auth/logout-all', { method: 'POST' })
      await logout()
    } catch {
      setBusy(false)
    }
  }

  async function addWebhook() {
    const url = hookUrl.trim()
    if (!url || busy) return
    setErr('')
    try {
      // create-ответ содержит одноразовый secret (web: newSecret).
      const d = await v2<WebhookRow & { secret?: string | null }>('/webhooks', {
        method: 'POST',
        body: { url, events: hookEvents.split(',').map(s => s.trim()).filter(Boolean) },
      })
      const { secret, ...row } = d
      setWebhooks(rows => [row, ...rows])
      setHookSecret(secret ?? '')
      setHookUrl('')
      setHookEvents('conversation.ready')
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : 'Вебхук не создан.')
    }
  }

  function deleteWebhook(id: string) {
    void v2<void>(`/webhooks/${id}`, { method: 'DELETE' }).catch(() => {})
    setWebhooks(rows => rows.filter(w => w.id !== id))
  }

  async function deleteAccount() {
    if (busy || confirmDelete !== 'удалить') return
    setErr('')
    setBusy(true)
    try {
      await v1<void>('/auth/account', { method: 'DELETE' })
      await logout()
    } catch {
      setErr('Аккаунт не удалён. Попробуйте ещё раз.')
      setBusy(false)
    }
  }

  const retentionDays = (() => {
    const set = new Set([7, 14, 30, 60, 90])
    if (privacy) set.add(privacy.retention_days)
    return [...set].sort((a, b) => a - b)
  })()

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen><ScrollView {...formScroll} contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <PageIntro kicker={current ? 'Настройки' : ''} title={current ? sections[current] : 'Настройки'} />
        <Button variant="ghost" style={{ alignSelf: 'flex-start' }} onPress={() => {
          if (current) router.setParams({ section: '' })
          else router.dismissTo('/more')
        }}>{current ? 'Все настройки' : 'Назад'}</Button>
        {!current ? Object.entries(sections).map(([key, label]) => (
          <Button key={key} variant="secondary" onPress={() => { setNotice(''); router.setParams({ section: key }) }}>{label}</Button>
        )) : null}

        {err ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
            <OLText variant="body" color={c.danger} style={{ flex: 1 }}>
              {err}
            </OLText>
            <Button variant="ghost" onPress={() => setVer(v => v + 1)}>
              Повторить
            </Button>
          </View>
        ) : null}
        {notice ? (
          <OLText variant="body" color={c.success} accessibilityLiveRegion="polite">
            {notice}
          </OLText>
        ) : null}

        {/* 1. Профиль */}
        {current === 'profile' ? <Section title="Данные аккаунта">
          <OLText variant="meta" color={c.muted}>
            Имя
          </OLText>
          <TextInput
            value={name}
            onChangeText={setName}
            maxLength={80}
            autoCapitalize="words"
            autoComplete="name"
            accessibilityLabel="Имя"
            placeholder="Как к вам обращаться"
            placeholderTextColor={c.faint}
            style={inputStyle(c)}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Button disabled={busy || !name.trim()} onPress={() => void saveName()}>
              Сохранить
            </Button>
            {profile ? (
              <OLText variant="meta" color={c.muted} numberOfLines={2} style={{ flex: 1 }}>
                {profile.email}
                {profile.email_verified ? ' · почта подтверждена' : ' · почта не подтверждена'}
              </OLText>
            ) : null}
          </View>
        </Section> : null}

        {/* 2. Оформление */}
        {current === 'appearance' ? <Section title="Тема приложения">
          <OLText variant="meta" color={c.muted}>
            Тема и фон сохраняются в этом приложении.
          </OLText>
          <OLText variant="meta" color={c.muted} style={{ marginTop: 4 }}>
            Тема
          </OLText>
          <Segmented
            segments={[
              { value: 'light', label: 'Светлая' },
              { value: 'dark', label: 'Тёмная' },
              { value: 'system', label: 'Системная' },
            ]}
            value={mode}
            onChange={v => setMode(v as ThemeMode)}
          />
          <View style={{ marginTop: 4 }}>
            <SwitchRow label="Декоративный серебристый фон" value={bgEnabled} onValueChange={setBgEnabled} />
            <SwitchRow label="Тактильный отклик" value={haptics} onValueChange={setHaptics} />
          </View>
        </Section> : null}

        {/* 3. Обработка записей */}
        {current === 'privacy' ? <>
        {privacy ? (
          <Section title="Обработка записей">
            <OLText variant="body" color={c.muted}>
              {privacy.accepted
                ? 'Разрешена: аудио сохраняется на срок хранения и обрабатывается.'
                : 'Не разрешена: без согласия новые записи не принимаются.'}
            </OLText>
            {privacy.accepted ? (
              <>
                <Button variant="secondary" disabled={busy} onPress={() => void setConsent(false)}>
                  Отозвать согласие
                </Button>
                <OLText variant="meta" color={c.muted}>
                  Отзыв согласия удаляет ваши записи и память.
                </OLText>
              </>
            ) : (
              <Button disabled={busy} onPress={() => void setConsent(true)}>
                Разрешить обработку
              </Button>
            )}
          </Section>
        ) : null}

        {/* 4. Срок хранения */}
        {privacy ? (
          <Section title="Срок хранения">
            <OLText variant="meta" color={c.muted}>
              Записи и память хранятся с даты загрузки.
            </OLText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Срок хранения"
              disabled={busy}
              onPress={() => setRetentionOpen(true)}
              style={({ pressed }) => ({
                minHeight: 40,
                paddingHorizontal: 12,
                borderRadius: 12,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: c.borderSubtle,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="sub" color={c.ink}>
                {privacy.retention_days} дн.
              </OLText>
              <Icon name="down" size={14} color={c.faint} />
            </Pressable>
          </Section>
        ) : null}

        {/* 5. Распознавание */}
        {gpu?.available ? (
          <Section title="Распознавание">
            <OLText variant="body" color={c.muted}>
              {gpu.enabled
                ? 'Передача аудио на сервер для расшифровки разрешена.'
                : 'Разрешите передачу аудио на сервер для расшифровки.'}
            </OLText>
            <Button variant={gpu.enabled ? 'secondary' : 'primary'} disabled={busy} onPress={() => void toggleGpu()}>
              {gpu.enabled ? 'Отключить' : 'Разрешить распознавание'}
            </Button>
          </Section>
        ) : null}

        {/* 6. Ограничения записей */}
        {limits ? (
          <Section title="Ограничения записей">
            <OLText variant="body" color={c.muted}>
              Максимум на одну запись: {fmtBytes(limits.max_upload_bytes)} и {Math.floor(limits.max_audio_seconds / 60)} мин.
            </OLText>
          </Section>
        ) : null}

        {/* 7. Пароль */}
        </> : null}
        {current === 'security' ? <>
        <Section title="Пароль">
          <OLText variant="meta" color={c.muted}>
            Текущий пароль
          </OLText>
          <TextInput
            value={currentPw}
            onChangeText={setCurrentPw}
            secureTextEntry
            autoComplete="current-password"
            accessibilityLabel="Текущий пароль"
            style={inputStyle(c)}
          />
          <OLText variant="meta" color={c.muted} style={{ marginTop: 4 }}>
            Новый пароль (от 8 символов)
          </OLText>
          <TextInput
            value={nextPw}
            onChangeText={setNextPw}
            secureTextEntry
            maxLength={256}
            autoComplete="new-password"
            accessibilityLabel="Новый пароль"
            style={inputStyle(c)}
          />
          <Button disabled={busy || !currentPw || nextPw.length < 8} onPress={() => void changePassword()}>
            Сменить пароль
          </Button>
        </Section>

        {/* 8. Сессии */}
        <Section title="Сессии">
          <OLText variant="meta" color={c.muted}>
            Активные входы в вашу учётную запись.
          </OLText>
          {sessions.length > 0 ? (
            <View style={{ gap: 6 }}>
              {sessions.map((s, i) => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <OLText variant="caption" color={c.muted} numberOfLines={1} style={{ flex: 1 }}>
                    {s.user_agent ? s.user_agent.slice(0, 48) : 'Этот браузер'}
                  </OLText>
                  {s.current ? (
                    <View style={{ backgroundColor: c.fill, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                      <OLText variant="meta" color={c.muted}>
                        текущая
                      </OLText>
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          <Button variant="secondary" disabled={busy} onPress={() => void logoutAll()}>
            Закрыть все сессии, кроме этой
          </Button>
        </Section>

        {/* 9. Вебхуки */}
        </> : null}
        {current === 'integrations' ? <Section title="Вебхуки">
          <OLText variant="body" color={c.muted}>
            Уведомления вашему серверу о готовых разговорах и задачах (HMAC-подпись X-OpenLife-Signature).
          </OLText>
          {webhooksLoaded && webhooks.length > 0 ? (
            <View style={{ gap: 8 }}>
              {webhooks.map(w => (
                <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <OLText variant="caption" color={c.muted} numberOfLines={1}>
                      {w.url}
                    </OLText>
                    <OLText variant="meta" color={c.faint} numberOfLines={1}>
                      {w.events.join(', ')}
                    </OLText>
                  </View>
                  <IconButton
                    label="Удалить вебхук"
                    onPress={() => deleteWebhook(w.id)}
                  >
                    <Icon name="close" size={16} color={c.danger} />
                  </IconButton>
                </View>
              ))}
            </View>
          ) : null}
          <OLText variant="meta" color={c.muted} style={{ marginTop: 4 }}>
            Адрес вебхука
          </OLText>
          <TextInput
            value={hookUrl}
            onChangeText={setHookUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://ваш-сервер/webhook"
            placeholderTextColor={c.faint}
            accessibilityLabel="Адрес вебхука"
            style={inputStyle(c)}
          />
          <OLText variant="meta" color={c.muted}>
            События
          </OLText>
          <TextInput
            value={hookEvents}
            onChangeText={setHookEvents}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="События"
            accessibilityHint="conversation.ready, conversation.failed, tasks.proposed"
            style={[inputStyle(c), { maxWidth: '100%' }]}
          />
          <Button disabled={!hookUrl.trim() || busy} onPress={() => void addWebhook()}>
            Добавить
          </Button>
          {hookSecret ? (
            <View style={{ gap: 2 }}>
              <OLText variant="meta" color={c.muted}>
                Секрет (сохраните — он показан один раз):
              </OLText>
              <TextInput
                value={hookSecret}
                editable={false}
                accessibilityLabel="Секрет вебхука"
                style={[inputStyle(c), { color: c.ink, fontFamily: 'monospace' }]}
              />
            </View>
          ) : null}
        </Section> : null}

        {/* 10. Удаление аккаунта */}
        {current === 'security' ? <Section title="Удаление аккаунта">
          <OLText variant="body" color={c.muted}>
            Удаляет согласие, записи, память, задачи и историю диалогов. Файлы в хранилище удаляются фоновым процессом.
          </OLText>
          <OLText variant="meta" color={c.muted}>
            Напишите «удалить», чтобы подтвердить
          </OLText>
          <TextInput
            value={confirmDelete}
            onChangeText={setConfirmDelete}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            accessibilityLabel="Подтверждение удаления"
            placeholder="удалить"
            placeholderTextColor={c.faint}
            style={inputStyle(c)}
          />
          <Button
            variant="danger"
            disabled={busy || confirmDelete !== 'удалить'}
            onPress={() => void deleteAccount()}
            style={confirmDelete === 'удалить' && !busy ? { backgroundColor: c.ink } : undefined}
          >
            {busy ? 'Удаляем…' : 'Удалить аккаунт'}
          </Button>
        </Section> : null}
      </ScrollView></KeyboardScreen>

      <BottomSheet open={retentionOpen} onClose={() => setRetentionOpen(false)} title="Срок хранения">
        <View style={{ gap: 4, paddingBottom: 24 }}>
          {retentionDays.map(d => (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: privacy?.retention_days === d }}
              onPress={() => {
                setRetentionOpen(false)
                void setRetention(d)
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: privacy?.retention_days === d ? c.fill : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="sub" color={c.ink}>
                {d} дн.
              </OLText>
              {privacy?.retention_days === d ? (
                <OLText variant="meta" color={c.faint}>
                  текущий
                </OLText>
              ) : null}
            </Pressable>
          ))}
        </View>
      </BottomSheet>
    </SafeAreaView>
  )
}

function inputStyle(c: { surface: string; borderSubtle: string; ink: string }) {
  return {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderSubtle,
    color: c.ink,
    fontSize: 15,
  }
}
