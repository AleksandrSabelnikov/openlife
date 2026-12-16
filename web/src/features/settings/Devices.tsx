import {SectionSkeleton} from '../../motion/components'
import {useEffect, useState} from 'react'
import {fmtStamp, json, v2} from '../../api'

type Device = { id: string; label: string; platform: string; current: boolean; created_at: string }

export function DevicesPage({token, onLogout}: { token: string; onLogout: () => void }) {
    const [rows, setRows] = useState<Device[] | null>(null)
    const [label, setLabel] = useState('')
    const [version, setVersion] = useState(0)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    useEffect(() => {
        const abort = new AbortController()
        void v2<Device[]>(token, '/devices', {signal: abort.signal})
            .then((items) => {
                if (!abort.signal.aborted) {
                    setRows(items)
                    setError('')
                }
            })
            .catch(() => {
                if (!abort.signal.aborted) setError('Не удалось получить устройства')
            })
        return () => abort.abort()
    }, [token, version])

    async function save(device?: Device) {
        if (busy || (device && !confirm(`Завершить сеанс «${device.label}»?`))) return
        setBusy(true)
        try {
            if (device) {
                await v2(token, '/devices/' + device.id, {method: 'DELETE'})
                if (device.current) {
                    onLogout()
                    return
                }
            } else {
                await v2(token, '/devices/current', json('PUT', {label: label.trim(), platform: 'web'}))
                setLabel('')
            }
            setVersion((v) => v + 1)
        } catch {
            setError('Изменение не сохранено')
        } finally {
            setBusy(false)
        }
    }

    return (
        <section className="setting">
            <h3>Устройства</h3>
            <p className="muted">Назовите это устройство, чтобы узнать его в списке и при необходимости завершить сеанс</p>
            <form className="settings-form"
                onSubmit={(e) => {
                    e.preventDefault()
                    if (label.trim()) void save()
                }}
            >
                <label>
                    Это устройство <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80}/>
                </label>
                <button className="solid" disabled={busy || !label.trim()}>
                    Сохранить
                </button>
            </form>
            {error && (
                <button className="btn" onClick={() => setVersion((v) => v + 1)}>
                    {error} Повторить
                </button>
            )}
            {!rows && !error ? <SectionSkeleton layout="device" count={1}/> : rows?.length === 0 ?
                <small className="muted">Устройств с названием пока нет</small> : null}
            {rows?.map((d) => (
                <div className="card" key={d.id}>
                    <h2>{d.label}</h2>
                    <p>
                        {d.platform} · {fmtStamp(d.created_at)}
                        {d.current ? ' · этот сеанс' : ''}
                    </p>
                    <button className="btn" disabled={busy} onClick={() => void save(d)}>
                        Отозвать доступ
                    </button>
                </div>
            ))}
        </section>
    )
}
