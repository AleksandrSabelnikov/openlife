import {useState, useEffect} from 'react'
import {json, request, v2, type Privacy} from '../../api'
import {SectionSkeleton} from '../../motion/Skeleton'

type Gpu = {
    local?:boolean
    available: boolean
    enabled: boolean
    scope: string | null
    host: string | null
    model: string | null
}

export function ProcessingPrefs({token, onReady, onLocal}: { token: string; onReady: (ready: boolean) => void; onLocal?:(local:boolean)=>void }) {
    const [privacy, accepted] = useState<Privacy>()
    const [gpu, setGpu] = useState<Gpu>()
    const [err, setErr] = useState(''),
        [busy, lock] = useState(false)
    useEffect(() => {
        const c = new AbortController()
        void request<Privacy>('/settings/privacy', token, {signal: c.signal})
            .then((p) => {
                if (!c.signal.aborted) accepted(p)
            })
            .catch(() => {
                if (!c.signal.aborted) setErr('Не удалось загрузить настройки обработки — обновите страницу')
            })
        void v2<Gpu>(token, '/asr/config', {signal: c.signal})
            .then((g) => {
                if (!c.signal.aborted) setGpu(g)
            })
            .catch(() => {
                if (!c.signal.aborted) setErr('Не удалось проверить доступность распознавания — обновите страницу')
            })
        return () => c.abort()
    }, [token])
    useEffect(() => {
        onReady(Boolean(privacy?.accepted && gpu?.available && gpu.enabled))
        onLocal?.(Boolean(gpu?.local))
    }, [privacy, gpu, onReady, onLocal])

    async function consent() {
        if (!privacy || !gpu?.available || !gpu.scope || busy) return
        lock(true)
        setErr('')
        try {
            if (!privacy.accepted) {
                accepted(await request<Privacy>('/settings/consent', token, json('PUT', {
                    accepted: true, policy_version: privacy.policy_version,
                })))
            }
            if (!gpu.enabled) {
                setGpu(await v2<Gpu>(token, '/asr/consent', json('PUT', {accepted: true, scope: gpu.scope})))
            }
        } catch {
            setErr('Не удалось сохранить разрешение — попробуйте ещё раз')
        } finally {
            lock(false)
        }
    }

    return (
        <div className="processing-prefs">
            {!err && (!gpu || (!privacy && gpu.available)) && <SectionSkeleton layout="summary" count={1}/>}
            {privacy && gpu?.available && (!privacy.accepted || !gpu.enabled) && (
                <div>
                    <p className="muted">{gpu.local ? `${gpu.model || 'Whisper'} расшифрует запись на этом компьютере без отправки аудио в облако` : `OpenLife отправит аудио на ${gpu.host || 'сервер распознавания'} для расшифровки`}
                        <br/>Срок хранения записи в OpenLife: {privacy.retention_days} дн</p>
                    <button type="button" disabled={busy} onClick={() => void consent()}>Разрешить обработку</button>
                </div>
            )}
            {gpu && !gpu.available && (
                <p role="status">Для распознавания <a href="/app/settings?section=models">подключите ключ Groq</a></p>
            )}
            {err && (
                <p role="alert" className="error">
                    {err}
                </p>
            )}
        </div>
    )
}
