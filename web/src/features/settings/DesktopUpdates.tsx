import {useEffect, useState} from 'react'
import {RefreshCw} from 'lucide-react'
import {fmtBytes, v2} from '../../api'

const endpoint = '/desktop/updates'
const messages = {
    idle: '',
    checking: 'Проверяем GitHub Releases…',
    current: 'Новых стабильных версий для этого компьютера нет',
    available: 'Доступна новая версия',
    downloading: 'Скачиваем обновление',
    ready: 'Обновление проверено и установится при выходе из OpenLife',
    error: 'Не удалось получить обновление с GitHub',
    invalid: 'Не удалось подтвердить подлинность обновления · Установка отменена',
    space: 'Освободите место на диске и повторите загрузку',
    install_failed: 'Не удалось установить обновление · Попробуйте обновить приложение вручную',
}
type Status = {
    state: keyof typeof messages
    current: string
    latest?: string
    automatic: boolean
    can_install: boolean
    received: number
    size: number
}

export function DesktopUpdates({token}:{token:string}) {
    const [info, setInfo] = useState<Status>()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState(false)
    const running = info?.state === 'checking' || info?.state === 'downloading'
    useEffect(() => {
        if (pending) return
        const c = new AbortController()
        let timer: number
        async function refresh() {
            try {
                const data = await v2<Status>(token, endpoint, {signal:c.signal})
                if (c.signal.aborted) return
                setInfo(data)
                timer = window.setTimeout(refresh, ['checking','downloading'].includes(data.state) ? 1000 : 30000)
            } catch {
                if (!c.signal.aborted) setError(true)
            }
        }
        void refresh()
        return () => { c.abort(); window.clearTimeout(timer) }
    }, [token, pending])

    async function act(action: string) {
        setPending(true)
        setError(false)
        try {
            setInfo(await v2<Status>(token, `${endpoint}/${action}`, {method:'POST'}))
        } catch {
            setError(true)
        } finally {
            setPending(false)
        }
    }

    return <section className="setting desktop-updates">
        <h3><RefreshCw size={17}/>Обновления OpenLife</h3>
        {info && <>
            <p className="muted">Версия {info.current} · {info.automatic
                ? (info.can_install?'Автообновления включены':'Автопроверка включена'):'Проверка вручную'}</p>
            <p className="muted">{info.can_install
                ? 'При включении OpenLife раз в сутки проверяет GitHub и скачивает подписанные обновления. Установка начнётся после выхода из приложения'
                : 'Можно проверять новые версии на GitHub раз в сутки. В этой сборке обновления устанавливаются вручную'}</p>
            <div className="line-actions">
                <button disabled={pending} onClick={()=>void act(info.automatic?'disable':'enable')}>
                    {info.automatic?'Отключить':'Включить'} {info.can_install?'автообновления':'автопроверку'}
                </button>
                {!running && info.state !== 'ready' &&
                    <button disabled={pending} onClick={()=>void act('check')}>Проверить сейчас</button>}
            </div>
            {info.state !== 'idle' && <p role="status">{info.latest && `${info.latest} · `}{messages[info.state]}</p>}
            {info.state === 'downloading' && <progress aria-label="Загрузка обновления" value={info.received} max={info.size}/>}
            {(info.latest || running) && <div className="line-actions">
                {info.state === 'available' && info.can_install &&
                    <button disabled={pending} onClick={()=>void act('download')}>Скачать и установить при выходе · {fmtBytes(info.size)}</button>}
                {info.latest && !running && <button disabled={pending} onClick={()=>void act('release')}>Открыть на GitHub</button>}
                {(running || info.state === 'ready') && <button disabled={pending} onClick={()=>void act('cancel')}>Отменить</button>}
            </div>}
        </>}
        {error && <p role="alert">Не удалось получить состояние обновлений</p>}
    </section>
}
