import { useEffect, useState, type FormEvent } from 'react'
import { OpMark, Wordmark } from '../brand'
import { json, request, v2 } from '../api'
import { navigate } from '../router'
import { Icon } from '../icons'

type Gpu = { available: boolean; enabled: boolean; scope: string | null; host: string | null; model: string | null }
type Privacy = { accepted: boolean; policy_version: string; retention_days: number; external_embeddings: boolean }

function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth-screen">
      <header className="auth-logo" aria-label="OpenLife">
        <OpMark size={54} />
        <Wordmark size="1.9rem" />
        <span className="tagline">Память о ваших разговорах</span>
      </header>
      <section className="auth-card" aria-label={title}>{children}</section>
      <span className="hero-note"><a href="/" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>← На главную</a></span>
    </div>
  )
}

const authErrors: Record<string, string> = {
  invalid_credentials: 'Проверьте почту и пароль.',
  registration_conflict: 'Этот адрес уже зарегистрирован.',
  registration_disabled: 'Регистрация закрыта.',
  reset_link_invalid: 'Ссылка недействительна или уже использована.',
}

export function LoginPage() {
  const [busy, setBusy] = useState(false), [err, fail] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return
    const values = new FormData(e.currentTarget); setBusy(true); fail('')
    try {
      const { access_token } = await request<{ access_token: string }>(
        '/auth/login', undefined, json('POST', { email: values.get('email'), password: values.get('password') }),
      )
      window.dispatchEvent(new CustomEvent('openlife:login', { detail: access_token }))
      navigate('/app')
    } catch (e) { fail(authErrors[e instanceof Error ? e.message : ''] ?? 'Не удалось войти. Проверьте данные и соединение.') }
    finally { setBusy(false) }
  }
  return (
    <AuthShell title="Вход">
      <h2>Войти в OpenLife</h2>
      <p className="sub">Доступ к вашим записям и протоколам.</p>
      <form onSubmit={submit}>
        <label>Электронная почта<input autoFocus required name="email" type="email" autoComplete="email" /></label>
        <label>Пароль<input required name="password" type="password" autoComplete="current-password" /></label>
        <div className="line-actions">
          <button disabled={busy} className="solid">{busy ? 'Подождите…' : 'Войти'}</button>
          <button type="button" disabled={busy} onClick={() => navigate('/forgot-password')}>Забыли пароль?</button>
        </div>
      </form>
      {err && <p role="alert" className="error">{err}</p>}
      <p className="legal-link">Нет аккаунта? <a href="/register">Создать</a></p>
    </AuthShell>
  )
}

export function RegisterPage() {
  const [busy, setBusy] = useState(false), [err, fail] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return
    const values = new FormData(e.currentTarget); setBusy(true); fail('')
    try {
      const { access_token } = await request<{ access_token: string }>(
        '/auth/register', undefined, json('POST', { email: values.get('email'), password: values.get('password') }),
      )
      window.dispatchEvent(new CustomEvent('openlife:login', { detail: access_token }))
      navigate('/onboarding')
    } catch (e) { fail(authErrors[e instanceof Error ? e.message : ''] ?? 'Не удалось создать аккаунт.') }
    finally { setBusy(false) }
  }
  return (
    <AuthShell title="Регистрация">
      <h2>Создать аккаунт</h2>
      <p className="sub">Первый аккаунт в контуре становится оператором.</p>
      <form onSubmit={submit}>
        <label>Имя<input name="name" placeholder="Как к вам обращаться" autoComplete="name" /></label>
        <label>Электронная почта<input autoFocus required name="email" type="email" autoComplete="email" /></label>
        <label>Пароль<input required name="password" minLength={12} maxLength={256} type="password" autoComplete="new-password" /></label>
        <small className="muted">Не меньше 12 символов.</small>
        <div className="line-actions"><button disabled={busy} className="solid">{busy ? 'Подождите…' : 'Создать аккаунт'}</button>
          <button type="button" disabled={busy} onClick={() => navigate('/login')}>У меня есть аккаунт</button></div>
      </form>
      {err && <p role="alert" className="error">{err}</p>}
    </AuthShell>
  )
}

export function ForgotPasswordPage() {
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [token, setToken] = useState('')
  const [err, fail] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return
    const values = new FormData(e.currentTarget); setBusy(true); fail('')
    try {
      const res = await request<{ reset_token?: string }>('/auth/forgot', undefined, json('POST', { email: values.get('email') }))
      setSent(true); setToken(res?.reset_token ?? '')
    } catch { fail('Не удалось отправить запрос. Попробуйте ещё раз.') }
    finally { setBusy(false) }
  }
  return (
    <AuthShell title="Восстановление пароля">
      <h2>Забыли пароль?</h2>
      <p className="sub">Укажите почту — пришлём одноразовую ссылку для сброса (действует 1 час).</p>
      {!sent ? (
        <form onSubmit={submit}>
          <label>Электронная почта<input autoFocus required name="email" type="email" autoComplete="email" /></label>
          <div className="line-actions"><button disabled={busy} className="solid">{busy ? 'Подождите…' : 'Отправить ссылку'}</button></div>
        </form>
      ) : (
        <div>
          <p className="success">Запрос принят.</p>
          {token
            ? <div className="reset-note">
              Self-hosted-режим (почтовый канал не настроен): <a href={`/reset-password?token=${token}`} style={{ textDecoration: 'underline' }}>перейти к сбросу</a>
              <br />код: <code>{token}</code>
            </div>
            : <p className="muted">Проверьте входящие. Не забудьте папку «Спам».</p>}
          <div className="line-actions" style={{ marginTop: '1rem' }}>
            <button onClick={() => { setSent(false); setToken('') }}>Другой адрес</button>
            <button onClick={() => navigate('/login')}>К входу</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="error">{err}</p>}
    </AuthShell>
  )
}

export function ResetPasswordPage({ tokenFromUrl }: { tokenFromUrl: string | null }) {
  const [token, setToken] = useState(tokenFromUrl ?? ''), [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [err, fail] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy || !token || password.length < 12) return
    setBusy(true); fail('')
    try {
      await request('/auth/reset', undefined, json('POST', { token, password }))
      setDone(true)
    } catch (e) { fail(authErrors[e instanceof Error ? e.message : ''] ?? 'Не удалось сменить пароль.') }
    finally { setBusy(false) }
  }
  return (
    <AuthShell title="Сброс пароля">
      {done ? (
        <>
          <h2>Пароль сменён</h2>
          <p className="sub">Теперь войдите с новым паролем.</p>
          <div className="line-actions"><button className="solid" onClick={() => navigate('/login')}>Войти</button></div>
        </>
      ) : (
        <>
          <h2>Новый пароль</h2>
          <p className="sub">Одноразовая ссылка действует один час.</p>
          <form onSubmit={submit}>
            <label>Код восстановления{tokenFromUrl ? ' (из ссылки)' : ''}
              <input required name="token" value={token} onChange={e => setToken(e.target.value.trim())} placeholder="вставьте код из письма" /></label>
            <label>Новый пароль<input required value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={256} type="password" autoComplete="new-password" /></label>
            <small className="muted">Не меньше 12 символов.</small>
            <div className="line-actions"><button disabled={busy || !token || password.length < 12} className="solid">{busy ? 'Подождите…' : 'Сменить пароль'}</button></div>
          </form>
          {err && <p role="alert" className="error">{err}</p>}
        </>
      )}
    </AuthShell>
  )
}

// ============ Onboarding: four steps after registration ============

const STEPS = [
  { title: 'Как вас зовут?', text: 'Имя появится в заголовках протоколов и в отчётах о днях.' },
  { title: 'Что умеет OpenLife', text: 'Записи, расшифровка, протокол, задачи и память — вот весь контур.' },
  { title: 'Согласие на обработку', text: 'Для расшифровки OpenLife сохранит аудио на срок хранения и обработает речь.' },
  { title: 'Готово', text: 'Перед вами — «Сегодня»: ваши разговоры за день, статистика и задачи.' },
]

export function OnboardingPage({ token, onComplete }: { token: string; onComplete: () => void }) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [privacy, setPrivacy] = useState<Privacy>()
  const [gpu, setGpu] = useState<Gpu>()
  const [gpuOn, setGpuOn] = useState(false)
  const [busy, setBusy] = useState(false), [err, fail] = useState('')

  useEffect(() => {
    const c = new AbortController()
    void request<Privacy>('/settings/privacy', token, { signal: c.signal })
      .then(p => { if (!c.signal.aborted) setPrivacy(p) }).catch(() => {})
    void v2<Gpu>(token, '/asr/config', { signal: c.signal })
      .then(g => { if (!c.signal.aborted) { setGpu(g); setGpuOn(g.enabled) } }).catch(() => {})
    void request<{ onboarding: number }>('/settings/profile', token, { signal: c.signal })
      .then(p => { if (!c.signal.aborted) setStep(Math.min(p.onboarding, 3)) }).catch(() => {})
    return () => c.abort()
  }, [token])

  async function advance() {
    if (busy) return
    setBusy(true); fail('')
    try {
      if (step === 0 && name.trim()) {
        await request('/settings/profile', token, json('PUT', { name: name.trim() }))
      }
      if (step === 2) {
        if (privacy && !privacy.accepted) {
          setPrivacy(await request<Privacy>('/settings/consent', token, json('PUT', { accepted: true, policy_version: privacy.policy_version })))
        }
        if (gpu?.scope && gpuOn !== gpu.enabled) {
          setGpu(await v2<Gpu>(token, '/asr/consent', json('PUT', { accepted: gpuOn, scope: gpu.scope })))
        }
      }
      const next = step + 1
      await request('/settings/onboarding', token, json('PUT', { step: next }))
      setStep(next)
      if (next >= 4) { onComplete(); navigate('/app') }
    } catch { fail('Не удалось сохранить шаг. Попробуйте ещё раз.') }
    finally { setBusy(false) }
  }

  return (
    <div className="onboard">
      <OpMark size={40} />
      <div className="onboard-card">
        <div className="step-dots" aria-hidden="true">
          {STEPS.map((_, i) => <span key={i} className={i === step ? 'on' : ''} />)}
        </div>
        <h2>{STEPS[step].title}</h2>
        <p>{STEPS[step].text}</p>
        {step === 0 && (
          <form onSubmit={e => { e.preventDefault(); void advance() }}>
            <label>Имя<input value={name} onChange={e => setName(e.target.value)} maxLength={80} autoFocus /></label>
          </form>
        )}
        {step === 1 && (
          <div className="onboard-feats">
            <div><Icon name="mic" size={18} />Запись разговора с паузой и отметками моментов</div>
            <div><Icon name="upload" size={18} />Загрузка аудиофайлов с идемпотентной повторной отправкой</div>
            <div><Icon name="chat" size={18} />Протокол встречи, расшифровка с таймкодами, задачи</div>
            <div><Icon name="memory" size={18} />Память: наблюдения и ответы на вопросы о договорённостях</div>
          </div>
        )}
        {step === 2 && (
          <div className="onboard-feats">
            <div className="consent-check">
              <input type="checkbox" checked={Boolean(privacy?.accepted)} readOnly />
              <span>Разрешаю сохранять аудио на срок {privacy?.retention_days ?? '…'} дн. и обрабатывать речь</span>
            </div>
            {gpu?.available && (
              <label className="consent-check" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={gpuOn} onChange={e => setGpuOn(e.target.checked)} />
                <span>Быстрое распознавание на GPU-сервере {gpu.host} (частная сеть, модель {gpu.model})</span>
              </label>
            )}
          </div>
        )}
        {step === 3 && (
          <div className="onboard-feats">
            <div><Icon name="check" size={18} />Настройка завершена, согласия сохранены</div>
          </div>
        )}
        {err && <p role="alert" className="error">{err}</p>}
        <div className="line-actions">
          {step > 0
            ? <button onClick={() => setStep(s => Math.max(0, s - 1))} disabled={busy}>Назад</button>
            : <span />}
          <button className="solid" onClick={() => void advance()} disabled={busy || (step === 0 && !name.trim())}>
            {step === 3 ? 'Открыть «Сегодня»' : busy ? 'Сохраняем…' : 'Далее'}
          </button>
        </div>
      </div>
    </div>
  )
}
