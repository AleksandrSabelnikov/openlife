import {useEffect, useState} from 'react'
import {json, request, v2} from '../api'
import {navigate} from '../router'
import {Icon} from '../icons'

type Gpu = { available: boolean; enabled: boolean; scope: string | null; host: string | null; model: string | null }
type Privacy = { accepted: boolean; policy_version: string; retention_days: number; external_embeddings: boolean }

// ============ Onboarding: four steps after registration ============

const STEPS = [
    {title: 'Как вас зовут?', text: 'Имя появится в заголовках протоколов и в отчётах о днях.'},
    {title: 'Что умеет OpenLife', text: 'Записи, расшифровка, протокол, задачи и память — вот весь контур.'},
    {
        title: 'Согласие на обработку',
        text: 'Для расшифровки OpenLife сохранит аудио на срок хранения и обработает речь.'
    },
    {title: 'Готово', text: 'Перед вами — «Главная»: ваши разговоры за день, статистика и задачи.'},
]

export function OnboardingPage({token, onComplete}: { token: string; onComplete: () => void }) {
    const [step, setStep] = useState(0)
    const [name, setName] = useState('')
    const [privacy, setPrivacy] = useState<Privacy>()
    const [gpu, setGpu] = useState<Gpu>()
    const [gpuOn, setGpuOn] = useState(false)
    const [busy, setBusy] = useState(false), [err, fail] = useState('')

    useEffect(() => {
        const c = new AbortController()
        void request<Privacy>('/settings/privacy', token, {signal: c.signal})
            .then(p => {
                if (!c.signal.aborted) setPrivacy(p)
            }).catch(() => {
            })
        void v2<Gpu>(token, '/asr/config', {signal: c.signal})
            .then(g => {
                if (c.signal.aborted) return
                setGpu(g)
                // Remote GPU ASR is the only processing path (local models are gone):
                // a fresh account starts with it enabled so uploads work out of the
                // box. The toggle stays visible, so the consent is informed.
                setGpuOn(g.available)
            }).catch(() => {
            })
        void request<{ onboarding: number }>('/settings/profile', token, {signal: c.signal})
            .then(p => {
                if (!c.signal.aborted) setStep(Math.min(p.onboarding, 3))
            }).catch(() => {
            })
        return () => c.abort()
    }, [token])

    async function advance() {
        if (busy) return
        setBusy(true);
        fail('')
        try {
            if (step === 0 && name.trim()) {
                await request('/settings/profile', token, json('PUT', {name: name.trim()}))
            }
            if (step === 2) {
                if (privacy && !privacy.accepted) {
                    setPrivacy(await request<Privacy>('/settings/consent', token, json('PUT', {
                        accepted: true,
                        policy_version: privacy.policy_version
                    })))
                }
                if (gpu?.scope && gpuOn !== gpu.enabled) {
                    setGpu(await v2<Gpu>(token, '/asr/consent', json('PUT', {accepted: gpuOn, scope: gpu.scope})))
                }
            }
            const next = step + 1
            await request('/settings/onboarding', token, json('PUT', {step: next}))
            setStep(next)
            if (next >= 4) {
                onComplete();
                navigate('/app')
            }
        } catch {
            fail('Не удалось сохранить шаг. Попробуйте ещё раз.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="onboard">
            <img className="theme-img theme-img--white theme-img--mark" src="/openlife-mark-white.svg" alt="OpenLife"
                 style={{height: 52}}/>
            <img className="theme-img theme-img--black theme-img--mark" src="/openlife-mark-black.svg" alt=""
                 aria-hidden style={{height: 52}}/>
            <div className="onboard-card">
                <div className="step-dots" aria-hidden="true">
                    {STEPS.map((_, i) => <span key={i} className={i === step ? 'on' : ''}/>)}
                </div>
                <h2>{STEPS[step].title}</h2>
                <p>{STEPS[step].text}</p>
                {step === 0 && (
                    <form onSubmit={e => {
                        e.preventDefault();
                        void advance()
                    }}>
                        <label>Имя<input value={name} onChange={e => setName(e.target.value)} maxLength={80} autoFocus/></label>
                    </form>
                )}
                {step === 1 && (
                    <div className="onboard-feats">
                        <div><Icon name="mic" size={18}/>Запись разговора с паузой и отметками моментов</div>
                        <div><Icon name="upload" size={18}/>Загрузка аудиофайлов с идемпотентной повторной отправкой
                        </div>
                        <div><Icon name="chat" size={18}/>Протокол встречи, расшифровка с таймкодами, задачи</div>
                        <div><Icon name="memory" size={18}/>Память: наблюдения и ответы на вопросы о договорённостях
                        </div>
                    </div>
                )}
                {step === 2 && (
                    <div className="onboard-feats">
                        <div className="consent-check">
                            <input type="checkbox" checked={Boolean(privacy?.accepted)} readOnly/>
                            <span>Разрешаю сохранять аудио на срок {privacy?.retention_days ?? '…'} дн. и обрабатывать речь</span>
                        </div>
                        {gpu?.available && (
                            <label className="consent-check" style={{cursor: 'pointer'}}>
                                <input type="checkbox" checked={gpuOn} onChange={e => setGpuOn(e.target.checked)}/>
                                <span>Разрешаю передачу аудио на сервер для расшифровки</span>
                            </label>
                        )}
                    </div>
                )}
                {step === 3 && (
                    <div className="onboard-feats">
                        <div><Icon name="check" size={18}/>Настройка завершена, согласия сохранены</div>
                    </div>
                )}
                {err && <p role="alert" className="error">{err}</p>}
                <div className="line-actions">
                    {step > 0
                        ? <button onClick={() => setStep(s => Math.max(0, s - 1))} disabled={busy}>Назад</button>
                        : <span/>}
                    <button className="solid" onClick={() => void advance()}
                            disabled={busy || (step === 0 && !name.trim())}>
                        {step === 3 ? 'Открыть «Главную»' : busy ? 'Сохраняем…' : 'Далее'}
                    </button>
                </div>
            </div>
        </div>
    )
}
