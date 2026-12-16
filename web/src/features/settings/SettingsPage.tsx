import {DevicesPage} from './Devices'
import {FreeUsage} from './Usage'
import {ModelKey} from './ModelKey'
import {VoiceProfile} from './VoiceProfile'
import {useEffect, useState, type FormEvent} from 'react'
import {
    fmtBytes,
    json,
    request,
    v2,
    type Privacy,
    type RecordingLimits,
    type Profile,
    type SessionInfo,
    type WebhookRow
} from '../../api'
import {Icon} from '../../icons'
import {SectionSkeleton, ErrorState} from '../../motion/components'

type Gpu = { available: boolean; enabled: boolean; scope: string | null; host: string | null; model: string | null }

const categories = ['Аккаунт', 'Безопасность', 'Модели AI', 'Записи и память', 'Использование', 'Дополнительно'] as const

export function SettingsPage({token, onLogout, profile, onProfile, profileFailed, retryProfile}: {
    token: string; onLogout: () => void; profile: Profile | null; onProfile: (p: Profile) => void
    profileFailed: boolean; retryProfile: () => void
}) {
    const section = new URLSearchParams(location.search).get('section')
    const [category, choose] = useState<typeof categories[number]>(
        section === 'models' ? 'Модели AI' : section === 'voice' ? 'Записи и память' : 'Аккаунт')
    const [privacy, setPrivacy] = useState<Privacy>()
    const [limits, setLimits] = useState<RecordingLimits>()
    const [gpu, setGpu] = useState<Gpu>()
    const [editedName, setName] = useState<string | null>(null)
    const name = editedName ?? profile?.name ?? ''
    const [err, setErr] = useState('')
    const [busy, setBusy] = useState(false)
    const [ver, refresh] = useState(0)

    useEffect(() => {
        setErr('')
        if (category !== 'Записи и память') return
        const c = new AbortController()
        void Promise.all([
            request<Privacy>('/settings/privacy', token, {signal: c.signal}),
            request<RecordingLimits>('/recordings/limits', token, {signal: c.signal}).catch(() => undefined),
            v2<Gpu>(token, '/asr/config', {signal: c.signal}).catch(() => undefined),
        ]).then(([p, l, g]) => {
            if (c.signal.aborted) return
            setPrivacy(p);
            setLimits(l);
            setGpu(g)
        }).catch(() => {
            if (!c.signal.aborted) setErr('Не удалось открыть настройки — проверьте соединение')
        })
        return () => c.abort()
    }, [token, ver, category])

    async function saveName(e: FormEvent) {
        e.preventDefault()
        if (!name.trim() || busy) return
        setBusy(true);
        setErr('')
        try {
            const p = await request<Profile>('/settings/profile', token, json('PUT', {name: name.trim()}))
            onProfile(p)
            setName(null)
        } catch {
            setErr('Имя не сохранено')
        } finally {
            setBusy(false)
        }
    }

    async function consent(accepted: boolean) {
        if (!privacy || busy) return
        setBusy(true);
        setErr('')
        try {
            setPrivacy(await request<Privacy>('/settings/consent', token, json('PUT', {
                accepted,
                policy_version: privacy.policy_version
            })))
        } catch {
            setErr('Согласие не сохранено — попробуйте ещё раз')
        } finally {
            setBusy(false)
        }
    }

    async function retention(days: number) {
        if (busy) return
        setBusy(true);
        setErr('')
        try {
            setPrivacy(await request<Privacy>('/settings/retention', token, json('PUT', {days})))
        } catch {
            setErr('Срок хранения не сохранён — попробуйте ещё раз')
        } finally {
            setBusy(false)
        }
    }

    async function toggleGpu() {
        if (!gpu?.scope || busy) return
        setErr('');
        setBusy(true)
        try {
            setGpu(await v2<Gpu>(token, '/asr/consent', json('PUT', {accepted: !gpu.enabled, scope: gpu.scope})))
        } catch {
            setErr('Не удалось изменить режим распознавания')
        } finally {
            setBusy(false)
        }
    }

    const retentionDays = privacy ? [7, 14, 30, 60, 90].filter(d => d !== privacy.retention_days).concat(privacy.retention_days).sort((x, y) => x - y) : [7, 14, 30, 60, 90]

    return (
        <section className="settings-page" aria-label="Раздел «Настройки»">
            <div className="page-intro">
                <span className="kicker">НАСТРОЙКИ</span>
                <h1>Настройки</h1>
                <p className="muted">Управляйте аккаунтом, записями и интеграциями</p>
            </div>
            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}

            <div className="settings-stack">
                <nav className="settings-nav" aria-label="Категории настроек">{categories.map(c => <button type="button"
                                                                                                           key={c}
                                                                                                           aria-pressed={category === c}
                                                                                                           onClick={() => choose(c)}>{c}</button>)}</nav>
                <label className="settings-category-picker">Раздел настроек
                    <select value={category}
                            onChange={e => choose(categories.find(c => c === e.target.value)!)}>{categories.map(c =>
                        <option key={c}>{c}</option>)}</select>
                </label>
                <div className="settings-body">
                    {category === 'Аккаунт' && <div className="settings-group">
                        {profileFailed && <ErrorState title="Не удалось загрузить профиль" onRetry={retryProfile}/>}
                        {!profile && !profileFailed ? <SectionSkeleton layout="profile" count={1}/> : <div className="setting">
                            <h3>Профиль</h3>
                            <form onSubmit={e => void saveName(e)} className="line-actions start"
                                  style={{display: 'grid', gap: '.5rem'}}>
                                <label
                                    style={{
                                        flex: 1,
                                        display: 'grid',
                                        gap: '.3rem',
                                        fontSize: '.85rem',
                                        color: 'var(--muted)'
                                    }}>
                                    Имя
                                    <input value={name} onChange={e => setName(e.target.value)} maxLength={80}/>
                                </label>
                                <button type="submit" className="solid" disabled={busy || !name.trim()}>Сохранить
                                </button>
                            </form>
                            {profile && <small
                                className="muted">{profile.email}{profile.email_verified && ' · почта подтверждена'}</small>}
                        </div>}

                        {profile?.is_admin && <div className="setting"><a href="/admin">Администрирование</a></div>}
                        <DevicesPage token={token} onLogout={onLogout}/>
                    </div>}
                    {category === 'Безопасность' && <div className="settings-group">
                        <ChangePassword token={token}/>
                        <Sessions token={token}/>
                        <DeleteAccount token={token} onLogout={onLogout}/>
                    </div>}
                    {category === 'Записи и память' && (!privacy && !err ? <SectionSkeleton layout="settings"/> : <div className="settings-group">
                        <div className="setting">
                            <h3>Обработка записей</h3>
                            <p className="muted">{privacy?.accepted ? 'Разрешена: аудио сохраняется на срок хранения и обрабатывается' : 'Не разрешена: без согласия новые записи не принимаются'}</p>
                            <div className="line-actions">
                                <button className="solid" disabled={busy || !privacy || privacy.accepted}
                                        onClick={() => void consent(true)}>Разрешить обработку
                                </button>
                                {privacy?.accepted &&
                                    <button disabled={busy} onClick={() => {
                                        if (confirm('Отозвать согласие и удалить ваши записи и память?')) void consent(false)
                                    }}>Отозвать согласие</button>}
                            </div>
                            {privacy?.accepted &&
                                <small className="muted">Отзыв согласия удаляет ваши записи и память</small>}
                        </div>

                        <VoiceProfile key={String(!!privacy?.accepted)} token={token} enabled={!!privacy?.accepted}/>
                        {privacy && <div className="setting">
                            <h3>Срок хранения</h3>
                            <p className="muted">Записи и память хранятся с даты загрузки</p>
                            <div className="line-actions">
                                <select aria-label="Срок хранения" value={String(privacy.retention_days)}
                                        disabled={busy}
                                        onChange={e => void retention(Number(e.target.value))}>
                                    {retentionDays.map(d => <option key={d} value={d}>{d} дн</option>)}
                                </select>
                            </div>
                        </div>}

                        {gpu?.available && <div className="setting">
                            <h3>Распознавание</h3>
                            <p className="muted">{gpu.enabled ? 'Разрешена передача аудио' : 'Разрешите передачу аудио'} на {gpu.host} для расшифровки · {gpu.model}</p>
                            <div className="line-actions">
                                <button disabled={!privacy?.accepted || busy}
                                        onClick={() => void toggleGpu()}>{gpu.enabled ? 'Отключить' : 'Разрешить распознавание'}</button>
                            </div>
                        </div>}

                        {limits && <div className="setting">
                            <h3>Ограничения записей</h3>
                            <p className="muted">Максимум на одну
                                запись: {fmtBytes(limits.max_upload_bytes)} и {Math.floor(limits.max_audio_seconds / 60)} мин</p>
                        </div>}

                        <section className="setting"><h3>Персональная память</h3><a href="/app/settings/memory">Посмотреть
                            источники и удалить воспоминания</a></section>
                    </div>)}
                    {category === 'Модели AI' && <ModelKey token={token}/>}
                    {category === 'Использование' && <FreeUsage token={token}/>}
                    {category === 'Дополнительно' && <Webhooks token={token}/>}
                </div>
            </div>
        </section>
    )
}

function ChangePassword({token}: { token: string }) {
    const [current, setCurrent] = useState(''), [next, setNext] = useState('')
    const [busy, setBusy] = useState(false), [msg, setMsg] = useState('')
    const [err, setErr] = useState('')

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (busy) return
        setBusy(true);
        setErr('');
        setMsg('')
        try {
            await request('/auth/change-password', token, json('POST', {current, password: next}))
            setCurrent('');
            setNext('');
            setMsg('Пароль сменён')
        } catch (e) {
            setErr(e instanceof Error && e.message === 'invalid_credentials' ? 'Текущий пароль неверен' : 'Пароль не сменён')
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="setting">
            <h3>Пароль</h3>
            <form onSubmit={e => void submit(e)} className="line-actions start" style={{display: 'grid', gap: '.5rem'}}>
                <label style={{flex: 1, display: 'grid', gap: '.3rem', fontSize: '.85rem', color: 'var(--muted)'}}>
                    Текущий пароль
                    <input type="password" value={current} onChange={e => setCurrent(e.target.value)} required
                           autoComplete="current-password"/>
                </label>
                <label style={{flex: 1, display: 'grid', gap: '.3rem', fontSize: '.85rem', color: 'var(--muted)'}}>
                    Новый пароль (от 8 символов)
                    <input type="password" value={next} onChange={e => setNext(e.target.value)} required minLength={8}
                           maxLength={256} autoComplete="new-password"/>
                </label>
                <button type="submit" className="solid" disabled={busy || !current || next.length < 8}>Сменить пароль
                </button>
            </form>
            {msg && <p className="success" role="status">{msg}</p>}
            {err && <p role="alert" className="error">{err}</p>}
        </div>
    )
}

function Sessions({token}: { token: string }) {
    const [rows, setRows] = useState<SessionInfo[]>()
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    useEffect(() => {
        const c = new AbortController()
        void request<SessionInfo[]>('/auth/sessions', token, {signal: c.signal}).then(setRows)
            .catch(() => { if (!c.signal.aborted) setMessage('Не удалось получить список сессий') })
        return () => c.abort()
    }, [token])

    async function logoutAll() {
        setBusy(true)
        try {
            await request('/auth/logout-all', token, {method: 'POST'});
            setRows(previous => previous?.filter(s => s.current))
            setMessage('Другие сессии закрыты — эта сессия активна')
        } catch {
            setMessage('Не удалось закрыть другие сессии — попробуйте ещё раз')
        } finally {
            setBusy(false)
        }
    }

    const ua = (s: string | null) => (s ?? '').slice(0, 48)
    return (
        <div className="setting">
            <h3>Сессии</h3>
            <p className="muted">Активные входы в вашу учётную запись</p>
            {!rows && !message && <SectionSkeleton layout="history" count={2}/>}
            {rows && rows.length > 0 && (
                <ul style={{listStyle: 'none', padding: 0, margin: '0 0 .6rem', display: 'grid', gap: '.3rem'}}>
                    {rows.map((s, i) => (
                        <li key={i} className="muted" style={{fontSize: '.85rem', display: 'flex', gap: '.6rem'}}>
                            <span style={{
                                flex: 1,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                             }}>{ua(s.user_agent) || (s.current ? 'Этот браузер' : 'Другое устройство')}</span>
                            {s.current && <span className="badge">текущая</span>}
                        </li>
                    ))}
                </ul>
            )}
            <div className="line-actions">
                <button disabled={busy} onClick={() => void logoutAll()}>Закрыть все сессии, кроме этой</button>
            </div>
            {message && <p role="status">{message}</p>}
        </div>
    )
}

function Webhooks({token}: { token: string }) {
    const [rows, setRows] = useState<WebhookRow[]>([])
    const [loaded, setLoaded] = useState(false)
    const [url, setUrl] = useState('')
    const [events, setEvents] = useState('conversation.ready')
    const [newSecret, setNewSecret] = useState('')
    const [err, setErr] = useState('')
    useEffect(() => {
        const c = new AbortController()
        void v2<WebhookRow[]>(token, '/webhooks', {signal: c.signal})
            .then(r => {
                setRows(r);
                setLoaded(true)
            }).catch(() => setLoaded(true))
        return () => c.abort()
    }, [token, newSecret])

    async function create(e: FormEvent) {
        e.preventDefault();
        setErr('')
        try {
            const res = await v2<WebhookRow>(token, '/webhooks', json('POST', {
                url,
                events: events.split(',').map(s => s.trim()).filter(Boolean)
            }))
            setNewSecret(res.secret ?? '')
            setUrl('');
            setRows(r => [...r, res])
        } catch (e2) {
            setErr(e2 instanceof Error ? e2.message : 'Вебхук не создан')
        }
    }

    async function remove(id: string) {
        await v2(token, `/webhooks/${id}`, {method: 'DELETE'})
        setRows(r => r.filter(x => x.id !== id))
    }

    return (
        <div className="setting">
            <h3>Вебхуки</h3>
            <p className="muted">Уведомления вашему серверу о готовых разговорах и задачах (HMAC-подпись
                X-OpenLife-Signature)</p>
            {!loaded && <SectionSkeleton layout="history" count={2}/>}
            {loaded && rows.length > 0 && (
                <ul style={{listStyle: 'none', padding: 0, margin: '0 0 .6rem', display: 'grid', gap: '.3rem'}}>
                    {rows.map(w => (
                        <li key={w.id}
                            style={{display: 'flex', gap: '.6rem', alignItems: 'center', fontSize: '.85rem'}}>
                            <span className="muted" style={{
                                flex: 1,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                            }}>{w.url}</span>
                            <span className="faint">{w.events.join(', ')}</span>
                            <button className="icon-btn" aria-label="Удалить вебхук" onClick={() => void remove(w.id)}>
                                <Icon name="close" size={14}/></button>
                        </li>
                    ))}
                </ul>
            )}
            <form onSubmit={e => void create(e)} className="line-actions start" style={{display: 'grid', gap: '.5rem'}}>
                <input value={url} onChange={e => setUrl(e.target.value)} required
                       placeholder="https://ваш-сервер/webhook" aria-label="Адрес вебхука" pattern="https?://.*"/>
                <div className="line-actions start">
                    <input value={events} onChange={e => setEvents(e.target.value)} style={{maxWidth: '16rem'}}
                           aria-label="События"
                           title="conversation.ready, conversation.failed, tasks.proposed"/>
                    <button type="submit" className="solid" disabled={!url}>Добавить</button>
                </div>
            </form>
            {newSecret && <p className="reset-note" style={{marginTop: '.6rem'}}>Секрет (сохраните — он показан один
                раз): <code>{newSecret}</code></p>}
            {err && <p role="alert" className="error">{err}</p>}
        </div>
    )
}

function DeleteAccount({token, onLogout}: { token: string; onLogout: () => void }) {
    const [confirmText, setConfirmText] = useState('')
    const [busy, setBusy] = useState(false), [err, setErr] = useState('')

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (busy || confirmText !== 'удалить') return
        setBusy(true);
        setErr('')
        try {
            await request('/auth/account', token, {method: 'DELETE'});
            onLogout()
        } catch {
            setErr('Аккаунт не удалён — попробуйте ещё раз');
            setBusy(false)
        }
    }

    return (
        <div className="setting">
            <h3>Удаление аккаунта</h3>
            <p className="muted">Удаляет согласие, записи, память, задачи и историю диалогов — файлы в хранилище
                удаляются фоновым процессом</p>
            <form onSubmit={e => void submit(e)} className="line-actions start" style={{display: 'grid', gap: '.5rem'}}>
                <label style={{display: 'grid', gap: '.3rem', fontSize: '.85rem', color: 'var(--muted)'}}>
                    Напишите «удалить», чтобы подтвердить
                    <input value={confirmText} onChange={e => setConfirmText(e.target.value)} autoComplete="off"/>
                </label>
                <button type="submit" disabled={busy || confirmText !== 'удалить'} className="solid" style={{
                    background: 'var(--ink)',
                    color: 'var(--bg)'
                }}>{busy ? 'Удаляем…' : 'Удалить аккаунт'}</button>
            </form>
            {err && <p role="alert" className="error">{err}</p>}
        </div>
    )
}
