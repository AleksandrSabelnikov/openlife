import {SectionSkeleton} from '../motion/components'
import {FreeAdmin} from './settings/Usage'
import {useEffect, useState} from 'react'
import {
    fmtStamp,
    v2,
    type AdminJob,
    type AdminModels,
    type AdminOverview,
    type AdminUsage,
    type AdminUser
} from '../api'
import {Icon} from '../icons'
import {ErrorState} from '../motion/components'

const STATE_LABEL: Record<string, string> = {
    ready: 'готово', queued: 'в очереди', uploading: 'передача',
    failed: 'ошибка', cancelled: 'остановлено', upload_failed: 'не загружен',
}

export function AdminPage({token}: { token: string }) {
    const [overview, setOverview] = useState<AdminOverview>()
    const [users, setUsers] = useState<AdminUser[]>([])
    const [query, setQuery] = useState('')
    const [jobs, setJobs] = useState<AdminJob[]>([])
    const [models, setModels] = useState<AdminModels>()
    const [usage, setUsage] = useState<AdminUsage>()
    const [health, setHealth] = useState<Record<string, string>>()
    const [forbidden, setForbidden] = useState(false)
    const [err, setErr] = useState('')
    const [ver, refresh] = useState(0)

    useEffect(() => {
        const c = new AbortController()
        setErr('');
        setForbidden(false)
        const load = <T, >(p: Promise<T>): Promise<T> => p.catch(e => {
            if (e instanceof Error && e.message === 'admin_required') setForbidden(true);
            throw e
        })
        void load(v2<AdminOverview>(token, '/admin/overview', {signal: c.signal})).then(setOverview).catch(() => {
            if (!c.signal.aborted) setErr('Не удалось открыть админку.')
        })
        void load(v2<AdminUser[]>(token, '/admin/users', {signal: c.signal})).then(setUsers).catch(() => {
        })
        void load(v2<AdminJob[]>(token, '/admin/jobs?limit=50', {signal: c.signal})).then(setJobs).catch(() => {
        })
        void load(v2<AdminModels>(token, '/admin/models', {signal: c.signal})).then(setModels).catch(() => {
        })
        void load(v2<AdminUsage>(token, '/admin/usage', {signal: c.signal})).then(setUsage).catch(() => {
        })
        void load(v2<Record<string, string>>(token, '/admin/health', {signal: c.signal})).then(setHealth).catch(() => {
        })
        return () => c.abort()
    }, [token, ver])

    if (forbidden) {
        return (
            <div className="empty" style={{maxWidth: 680}}>
                <Icon name="admin" size={28}/>
                <h3>Нужны права оператора</h3>
                <p>Эта страница доступна только учётным записям с флагом оператора (is_admin).</p>
            </div>
        )
    }

    const recTotal = overview ? Object.values(overview.recordings).reduce((a, b) => a + b, 0) : 0
    return (
        <>
            <div className="page-intro">
                <span className="kicker">ОПЕРАТОР</span>
                <h1>Админ<span className="dot">.</span></h1>
                <p className="muted">Состояние контура: пользователи, работы, модели и учёт использования.</p>
                <div className="line-actions">
                    <button className="ghost" onClick={() => refresh(n => n + 1)}>Обновить</button>
                </div>
            </div>
            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}

            <div className="stat-row">
                <div className="stat"><span className="stat-num">{overview?.users ?? '…'}</span><span
                    className="stat-label">пользователей</span></div>
                <div className="stat"><span className="stat-num">{recTotal}</span><span
                    className="stat-label">записей</span></div>
                <div className="stat"><span
                    className="stat-num">{usage ? `${(usage.audio_seconds / 3600).toFixed(1)} ч` : '…'}</span><span
                    className="stat-label">аудио обработано</span></div>
                <div className="stat"><span className="stat-num">{usage?.chat_calls ?? '…'}</span><span
                    className="stat-label">диалогов</span></div>
            </div>

            <div className="admin-grid">
                <FreeAdmin token={token} users={users}/>
                <div className="card">
                    <h3 style={{fontSize: '1.02rem'}}>Записи по статусам</h3>
                    <ul style={{listStyle: 'none', padding: 0, margin: '0.6rem 0 0'}}>
                        {overview && Object.entries(overview.recordings).map(([k, n]) => (
                            <li key={k} style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: '.9rem',
                                padding: '.25rem 0'
                            }}>
                                <span className="muted">{STATE_LABEL[k] ?? k}</span><span className="num">{n}</span>
                            </li>
                        ))}
                        {!overview && <li><SectionSkeleton count={1}/></li>}
                    </ul>
                </div>

                <div className="card">
                    <h3 style={{fontSize: '1.02rem'}}>Здоровость</h3>
                    <ul style={{listStyle: 'none', padding: 0, margin: '0.6rem 0 0'}}>
                        {health && Object.entries(health).map(([k, v]) => (
                            <li key={k} style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: '.9rem',
                                padding: '.25rem 0'
                            }}>
                                <span className="muted">{k}</span>
                                <span className={v === 'ok' ? 'success' : v === 'fail' ? 'error' : 'muted'}>{v}</span>
                            </li>
                        ))}
                        {!health && <li className="muted">Проверяем…</li>}
                    </ul>
                </div>

                <div className="card">
                    <h3 style={{fontSize: '1.02rem'}}>Модели</h3>
                    <ul style={{listStyle: 'none', padding: 0, margin: '0.6rem 0 0', fontSize: '.88rem'}}>
                        {models ? (
                            <>
                                {Object.entries(models.models).map(([k, v]) => (
                                    <li key={k} style={{padding: '.3rem 0', borderBottom: '1px solid var(--border)'}}>
                                        <b style={{textTransform: 'capitalize'}}>{k}</b>
                                        <div className="muted"
                                             style={{fontSize: '.8rem', overflow: 'hidden', textOverflow: 'ellipsis'}}>
                                            {typeof v.model === 'string' ? v.model : typeof v.mode === 'string' ? v.mode : typeof v.provider === 'string' ? String(v.provider) : ''}
                                        </div>
                                    </li>
                                ))}
                                {Object.entries(models.probe).map(([k, v]) => (
                                    <li key={k} style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        fontSize: '.85rem',
                                        padding: '.25rem 0'
                                    }}>
                                        <span className="muted">проверка {k}</span>
                                        <span
                                            className={v.available ? 'success' : 'error'}>{v.available ? 'доступна' : 'недоступна'}</span>
                                    </li>
                                ))}
                            </>
                        ) : <li><SectionSkeleton count={1}/></li>}
                    </ul>
                </div>

                <div className="card">
                    <h3 style={{fontSize: '1.02rem'}}>Учёт</h3>
                    <ul style={{listStyle: 'none', padding: 0, margin: '0.6rem 0 0', fontSize: '.9rem'}}>
                        <li style={{display: 'flex', justifyContent: 'space-between', padding: '.25rem 0'}}><span
                            className="muted">LLM-токены (prompt)</span><span
                            className="num">{usage?.llm_tokens.prompt ?? '…'}</span></li>
                        <li style={{display: 'flex', justifyContent: 'space-between', padding: '.25rem 0'}}><span
                            className="muted">LLM-токены (ответ)</span><span
                            className="num">{usage?.llm_tokens.completion ?? '…'}</span></li>
                        <li style={{display: 'flex', justifyContent: 'space-between', padding: '.25rem 0'}}><span
                            className="muted">наблюдений в памяти</span><span
                            className="num">{usage?.memories ?? '…'}</span></li>
                        <li style={{display: 'flex', justifyContent: 'space-between', padding: '.25rem 0'}}><span
                            className="muted">хранилище</span><span
                            className="num">{usage ? `${(usage.storage_bytes / 1048576).toFixed(0)} МиБ` : '…'}</span>
                        </li>
                    </ul>
                </div>
            </div>

            <div className="card" style={{marginTop: '1rem'}}>
                <h3 style={{fontSize: '1.02rem'}}>Пользователи · {users.length}</h3>
                <div style={{overflowX: 'auto'}}>
                    <label>Найти пользователя <input type="search" value={query}
                                                     onChange={e => setQuery(e.target.value)}
                                                     placeholder="Имя или почта"/></label>
                    <table className="table">
                        <thead>
                        <tr>
                            <th>Почта</th>
                            <th>Имя</th>
                            <th>Роль</th>
                            <th>Записей</th>
                            <th>Создан</th>
                        </tr>
                        </thead>
                        <tbody>
                        {users.filter(u => (u.email + ' ' + (u.name ?? '')).toLowerCase().includes(query.toLowerCase())).map(u => (
                            <tr key={u.id}>
                                <td>{u.email}</td>
                                <td>{u.name || '—'}{u.blocked ? ' · заблокирован' : ''}</td>
                                <td>{u.is_admin ? 'оператор' : '—'}</td>
                                <td className="num">{u.recordings}</td>
                                <td>{fmtStamp(u.created_at)}</td>
                            </tr>
                        ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="card" style={{marginTop: '1rem'}}>
                <h3 style={{fontSize: '1.02rem'}}>Последние работы · {jobs.length}</h3>
                <div style={{overflowX: 'auto'}}>
                    <table className="table">
                        <thead>
                        <tr>
                            <th>ID</th>
                            <th>Пользователь</th>
                            <th>Статус</th>
                            <th>Попыток</th>
                            <th>Обработка</th>
                            <th>Создана</th>
                        </tr>
                        </thead>
                        <tbody>
                        {jobs.map(j => (
                            <tr key={j.id}>
                                <td style={{
                                    maxWidth: '10rem',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                }}>{j.id}</td>
                                <td style={{
                                    maxWidth: '14rem',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                }}>{j.user}</td>
                                <td><span
                                    className={`status-badge ${j.status === 'ready' ? 'ready' : j.status === 'failed' || j.status === 'upload_failed' ? 'failed' : 'processing'}`}>{STATE_LABEL[j.status] ?? j.status}</span>
                                </td>
                                <td className="num">{j.attempts}</td>
                                <td>{j.processing_seconds != null ? `${Math.round(j.processing_seconds)} с` : '—'}</td>
                                <td>{fmtStamp(j.created_at)}</td>
                            </tr>
                        ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </>
    )
}
