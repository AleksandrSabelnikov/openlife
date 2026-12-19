import {useEffect, useState} from 'react'
import {SectionSkeleton} from '../../motion/Skeleton'
import {v2, json, request, fmtBytes, type AdminUser, type Privacy} from '../../api'

const labels: Record<string, string> = {
    transcription_seconds_monthly: 'Распознавание', protocol_generations_monthly: 'Протоколы',
    ai_requests_monthly: 'Вопросы AI', storage_bytes: 'Место для записей', max_recording_seconds: 'Длина одной записи',
}
type Usage = {
    mode: 'cloud' | 'community';
    plan: string | null;
    remaining?: Record<string, number>;
    limits?: Record<string, number>;
    used?: Record<string, number>;
    reserved?: Record<string, number>;
    resets_at?: string
}
const unit = (key: string, n: number) => key === 'storage_bytes' ? fmtBytes(n) : key.includes('seconds') ? `${Math.floor(n / 60)} мин ${n % 60} с` : String(n)

function Counters({u}: { u: Usage }) {
    return <>{Object.entries(u.remaining ?? {}).map(([k, n]) => <p key={k}><b>{labels[k]}</b>:
        использовано {unit(k, u.used?.[k] ?? 0)}, в обработке {unit(k, u.reserved?.[k] ?? 0)}, осталось {unit(k, n)}
    </p>)}
        {u.resets_at &&
            <small>Месячные лимиты обновятся {u.resets_at} (UTC) — место освобождается при удалении записей</small>}</>
}

export function FreeUsage({token,modelsOnly=false}: { token: string; modelsOnly?:boolean }) {
    type Consent = { provider: string; local_ai?: boolean; models?: string[]; host?:string;analysis_model?:string;allowed: boolean; auto_protocol: boolean; external_consent_scope: string | null }
    const [consent, setConsent] = useState<Consent>()
    const [privacy, setPrivacy] = useState<Privacy>()
    type Speech={available:boolean;enabled:boolean;host:string;scope:string;local?:boolean;model?:string}
    const [speech,setSpeech]=useState<Speech>()
    const [revision, reload] = useState(0)
    const [consentError, setConsentError] = useState('')
    const [u, set] = useState<Usage>(), [err, fail] = useState(''), [busy, wait] = useState(false)
    useEffect(() => {
        const c = new AbortController();
        setConsent(undefined)
        setConsentError('')
        void Promise.all([
            v2<Consent>(token, '/chat/config', {signal: c.signal}),
            request<Privacy>('/settings/privacy', token, {signal: c.signal}),
            modelsOnly?v2<Speech>(token,'/asr/config',{signal:c.signal}):undefined,
        ]).then(([config, policy, audio]) => {
            if (c.signal.aborted) return
            setSpeech(audio)
            setConsent(config)
            setPrivacy(policy)
        }).catch(() => {
            if (!c.signal.aborted) setConsentError('Не удалось загрузить настройки AI')
        })
        return () => c.abort()
    }, [token, revision,modelsOnly])

    async function toggleSpeech(){
        if(!speech?.scope || busy || !privacy?.accepted)return
        wait(true);setConsentError('')
        try{
            setSpeech(await v2<Speech>(token,'/asr/consent',json('PUT',{accepted:!speech.enabled,scope:speech.scope})))
        }catch{setConsentError('Не удалось изменить разрешение на расшифровку')}
        finally{wait(false)}
    }

    async function allowProcessing() {
        if (!privacy || busy) return
        wait(true)
        setConsentError('')
        try {
            setPrivacy(await request<Privacy>('/settings/consent', token, json('PUT', {
                accepted: true, policy_version: privacy.policy_version,
            })))
        } catch {
            setConsentError('Не удалось разрешить обработку записей — обновите настройки')
        } finally {
            wait(false)
        }
    }

    async function changeConsent(autoProtocol?: boolean) {
        if (!consent?.external_consent_scope || busy || !privacy?.accepted) return;
        setConsentError('')
        wait(true);
        try {
            setConsent(await v2<Consent>(token, '/chat/consent', json('PUT', {
                accepted: autoProtocol === undefined ? !consent.allowed : true,
                scope: consent.external_consent_scope,
                auto_protocol: autoProtocol
            })))
        } catch (error) {
            const reason = error instanceof Error ? error.message : ''
            if (reason === 'processing_consent_required' || reason === 'consent_version_mismatch') {
                setConsent(undefined)
                setConsentError('Настройки обработки изменились — обновите их и подтвердите выбор заново')
            } else setConsentError('Не удалось сохранить настройки AI — попробуйте ещё раз')
        } finally {
            wait(false)
        }
    }

    useEffect(() => {
        if(modelsOnly)return
        const c = new AbortController();
        void v2<Usage>(token, '/usage', {signal: c.signal}).then(set).catch(() => {
            if (!c.signal.aborted) fail('Не удалось получить данные')
        });
        return () => c.abort()
    }, [token,modelsOnly])

    async function download() {
        wait(true);
        try {
            const r = await fetch('/api/v1/auth/export.zip', {headers: {Authorization: `Bearer ${token}`}});
            if (!r.ok) throw Error()
            const url = URL.createObjectURL(await r.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = 'openlife.zip';
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000)
        } catch {
            fail('Не удалось скачать архив')
        } finally {
            wait(false)
        }
    }

    if(modelsOnly && consent && !consent.external_consent_scope && !speech?.available)return null
    return <section className="setting"><h3>{modelsOnly?'Разрешения':'Тариф и данные'}</h3>
        {(!modelsOnly?!u && !err:!consent && !consentError) && <SectionSkeleton layout="summary" count={1}/>}
        {u &&
        <p>{u.mode === 'community' ? 'Community · самостоятельная установка' : 'Cloud Free · бесплатный план'}</p>}
        {u?.mode === 'cloud' && <Counters u={u}/>}
        {consent?.external_consent_scope && <>
            {consent.host && <p>Сервис · {consent.local_ai?'Ollama на этом компьютере':consent.host}<br/>Анализ и протоколы · {consent.analysis_model}</p>}
            {!!consent.models?.length && <p className="muted small">Модели для вопросов по памяти: {consent.models.join(', ')}</p>}
            <p className="muted small">При уточнении ответа модель получит до двух предыдущих вопросов из этого диалога и выбранные фрагменты подтверждённых реплик</p>
            {!privacy?.accepted ? <>
                <p>Сначала разрешите обработку записей в OpenLife</p>
                <p className="muted small">Сервер будет обрабатывать и хранить аудио в течение {privacy?.retention_days} дней
                    {' '}— передачу фрагментов модели AI вы разрешите отдельно</p>
                <button className="solid" disabled={busy} onClick={() => void allowProcessing()}>
                    Разрешить обработку записей
                </button>
            </> : <>
            <p>
                <button disabled={busy}
                        onClick={() => void changeConsent()}>{consent.allowed ? 'Отозвать согласие на использование AI' : 'Разрешить передачу выбранных фрагментов модели AI'}</button>
            </p>
            {consent.allowed && <>
            <label className="consent-check">
                <input type="checkbox" checked={consent.auto_protocol} disabled={busy}
                       onChange={e => void changeConsent(e.target.checked)}/>
                Автоматически формировать протокол после расшифровки
            </label>
            <p className="muted small">Согласие на передачу стенограмм новых записей настроенной модели AI — можно
                отключить в любой момент</p>
            </>}
            </>}
        </>}
        {consentError && <div>
            <p role="alert">{consentError}</p>
            <button disabled={busy} onClick={() => reload(n => n + 1)}>Обновить настройки</button>
        </div>}
        {modelsOnly && speech?.available && <>
            <p className="muted">{speech.local ? `${speech.model || 'Whisper'} работает на этом компьютере` : `Для расшифровки аудио будет передаваться на ${speech.host}`}</p>
            {!privacy?.accepted && !consent?.external_consent_scope && <button disabled={busy} onClick={()=>void allowProcessing()}>Разрешить обработку записей</button>}
            <button disabled={busy || !privacy?.accepted} onClick={()=>void toggleSpeech()}>
                {speech.enabled?'Отключить распознавание':'Разрешить распознавание'}</button>
        </>}
        {!modelsOnly && <button disabled={busy} onClick={() => void download()}>Скачать мои данные</button>}
        {err && <p role="alert">{err}</p>}</section>
}

type Summary = {
    controls: {
        registration: boolean;
        pending_jobs: number;
        parallel_jobs: number;
        monthly_audio_budget: number | null
    };
    limits: Record<string, number>;
    usage: Usage | null;
    resources: {
        resource: string;
        state: string;
        amount: number;
        operations: number;
        prompt_tokens: number | null;
        completion_tokens: number | null
    }[];
    audit: { id: number; action: string; reason: string; created: string; actor: string }[]
}

export function FreeAdmin({token, users}: { token: string; users: AdminUser[] }) {
    const [mode, setMode] = useState(''), [owner, setOwner] = useState(''), [summary, setSummary] = useState<Summary>(), [resource, setResource] = useState(Object.keys(labels)[0])
    const [value, setValue] = useState('1'), [reason, setReason] = useState(''), [expires, setExpires] = useState(''), [revision, refresh] = useState(0), [err, fail] = useState(''), [busy, wait] = useState(false)
    useEffect(() => {
        void v2<Usage>(token, '/usage').then(u => setMode(u.mode)).catch(() => fail('Нет данных о режиме'))
    }, [token])
    useEffect(() => {
        if (mode !== 'cloud') return;
        const c = new AbortController();
        setSummary(undefined);
        void v2<Summary>(token, '/admin/free' + (owner ? '?owner=' + owner : ''), {signal: c.signal}).then(setSummary).catch(() => {
            if (!c.signal.aborted) fail('Не удалось получить лимиты')
        });
        return () => c.abort()
    }, [token, mode, owner, revision])

    async function apply(action: string, data: object) {
        wait(true);
        fail('');
        try {
            await v2(token, '/admin/free', json('POST', {
                action,
                data,
                owner: owner || null,
                reason,
                expires: action === 'grant' ? new Date(expires).toISOString() : null
            }));
            refresh(n => n + 1);
            setReason('')
        } catch {
            fail('Изменение не сохранено — проверьте поля и права')
        } finally {
            wait(false)
        }
    }

    if (mode !== 'cloud') return null
    const disabled = busy || !reason.trim() || !summary
    return <section className="card"><h3>Ресурсы Cloud Free</h3>
        <label>Для кого <select value={owner} onChange={e => setOwner(e.target.value)}>
            <option value="">Вся установка</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.email}</option>)}</select></label>
        {summary?.usage && <Counters u={summary.usage}/>}
        {summary?.resources.map(r => <p key={r.resource + r.state}>{labels[r.resource]} · {({
            committed: 'подтверждено',
            reserved: 'зарезервировано',
            released: 'освобождено'
        } as Record<string, string>)[r.state]}: {unit(r.resource, r.amount)} ({r.operations} операций){r.prompt_tokens != null ? ` · токены вход/выход: ${r.prompt_tokens}/${r.completion_tokens}` : ''}</p>)}
        <div className="wiz-form"><label>Ресурс <select value={resource}
                                                        onChange={e => setResource(e.target.value)}>{Object.entries(labels).map(([k, v]) =>
            <option key={k} value={k}>{v}</option>)}</select></label>
            <p>Текущий лимит: {summary && unit(resource, summary.limits[resource])}</p>
            <label>Количество (секунды, байты или запросы) <input type="number" min="0" value={value}
                                                                  onChange={e => setValue(e.target.value)}/></label>
            <label>Причина <input value={reason} maxLength={240} onChange={e => setReason(e.target.value)}/></label>
            <button disabled={disabled || !value}
                    onClick={() => void apply('limits', {[resource]: Number(value)})}>Сохранить лимит
            </button>
            {owner ? <><label>Дополнительный ресурс действует до <input type="datetime-local" value={expires}
                                                                        onChange={e => setExpires(e.target.value)}/></label>
                <button disabled={disabled || !expires || resource === 'max_recording_seconds'}
                        onClick={() => void apply('grant', {[resource]: Number(value)})}>Предоставить дополнительно
                </button>
                <button disabled={disabled} onClick={() => void apply('block', {})}>Заблокировать пользователя</button>
                <button disabled={disabled} onClick={() => void apply('unblock', {})}>Разблокировать</button>
            </> : <>
                <button disabled={disabled}
                        onClick={() => void apply('controls', {registration: !summary?.controls.registration})}>{summary?.controls.registration ? 'Закрыть' : 'Открыть'} регистрацию
                </button>
                <button disabled={disabled} onClick={() => void apply('controls', {pending_jobs: Number(value)})}>Лимит
                    очереди: {summary?.controls.pending_jobs}</button>
                <button disabled={disabled}
                        onClick={() => void apply('controls', {monthly_audio_budget: value === '' ? null : Number(value)})}>Месячный
                    бюджет всех записей: {summary?.controls.monthly_audio_budget ?? 'не задан'} (с)
                </button>
                <button disabled={disabled} onClick={() => void apply('controls', {parallel_jobs: Number(value)})}>Лимит
                    одновременно выполняемых заданий: {summary?.controls.parallel_jobs}</button>
            </>}
        </div>
        {err && <p role="alert">{err}</p>}
        <details>
            <summary>Журнал изменений</summary>
            {summary?.audit.map(e => <p key={e.id}>{e.created} · {e.action} · {e.reason} · {e.actor}</p>)}</details>
    </section>
}
