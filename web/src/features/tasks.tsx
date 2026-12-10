import {useEffect, useState, type FormEvent} from 'react'
import {fmtClock, json, request, type Task} from '../api'
import {ErrorState} from '../motion/components'

const STATES: Record<string, string> = {
    suggested: 'Предложено',
    accepted: 'Принято',
    in_progress: 'В работе',
    done: 'Готово',
    dismissed: 'Отклонено',
    cancelled: 'Отменено'
}

export function TasksPage({token}: { token: string }) {
    const [rows, setRows] = useState<Task[]>([])
    const [loaded, setLoaded] = useState(false)
    const [err, setErr] = useState('')
    const [busyId, setBusyId] = useState('')
    const [ver, refresh] = useState(0)
    const [creating, setCreating] = useState(false)
    const [description, setDescription] = useState('')
    const [deadline, setDeadline] = useState('')
    const [assignee, setAssignee] = useState('')
    const [priority, setPriority] = useState('normal')
    const [filter, setFilter] = useState('')

    useEffect(() => {
        const c = new AbortController()
        setErr('');
        setLoaded(false)
        void request<Task[]>('/tasks?limit=100&offset=0', token, {signal: c.signal})
            .then(d => {
                if (!c.signal.aborted) {
                    setRows(d);
                    setLoaded(true)
                }
            })
            .catch(() => {
                if (!c.signal.aborted) {
                    setRows([]);
                    setLoaded(true);
                    setErr('Не удалось открыть задачи. Проверьте соединение.')
                }
            })
        return () => c.abort()
    }, [token, ver])

    async function setStatus(id: string, status: string) {
        setBusyId(id);
        setErr('')
        try {
            await request<Task>(`/tasks/${id}`, token, json('PATCH', {status}));
            refresh(n => n + 1)
        } catch {
            setErr('Не удалось изменить статус.')
        } finally {
            setBusyId('')
        }
    }

    async function create(e: FormEvent) {
        e.preventDefault()
        if (!description.trim()) return
        setErr('')
        try {
            await request<Task>('/tasks', token, json('POST', {
                description: description.trim(),
                deadline: deadline || null,
                assignee: assignee.trim() || null,
                priority,
            }))
            setDescription('');
            setDeadline('');
            setAssignee('');
            setPriority('normal');
            setCreating(false)
            refresh(n => n + 1)
        } catch {
            setErr('Задача не создана. Попробуйте ещё раз.')
        }
    }

    const shown = rows.filter(t => !filter || t.status === filter)
    const active = rows.filter(t => !['done', 'dismissed', 'cancelled'].includes(t.status)).length

    return (
        <section aria-label="Раздел «Задачи»">
            <div className="page-intro">
                <span className="kicker">ЗАДАЧИ</span>
                <h1>Задачи<span className="dot">.</span></h1>
                <p className="muted">Поручения из ваших записей и
                    собственные. {active ? `В работе и предложенных: ${active}.` : ''}</p>
                <div className="line-actions">
                    <select aria-label="Показать статус" value={filter} onChange={e => setFilter(e.target.value)}
                            style={{borderRadius: 100}}>
                        <option value="">Все статусы</option>
                        {Object.entries(STATES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <button className="solid"
                            onClick={() => setCreating(v => !v)}>{creating ? 'Скрыть форму' : '+ Новая задача'}</button>
                </div>
            </div>

            {creating && (
                <form className="card" onSubmit={create}>
                    <label>Что сделать<input required value={description} onChange={e => setDescription(e.target.value)}
                                             maxLength={600} autoFocus/></label>
                    <div className="line-actions start" style={{display: 'grid', gap: '.5rem'}}>
                        <label style={{flex: 1}}>Дедлайн<input type="date" value={deadline}
                                                               onChange={e => setDeadline(e.target.value)}/></label>
                        <label style={{flex: 1}}>Исполнитель<input value={assignee}
                                                                   onChange={e => setAssignee(e.target.value)}
                                                                   maxLength={80}/></label>
                        <label>Приоритет<select value={priority} onChange={e => setPriority(e.target.value)}>
                            <option value="low">Низкий</option>
                            <option value="normal">Обычный</option>
                            <option value="high">Высокий</option>
                        </select></label>
                        <div className="line-actions start">
                            <button type="submit" className="solid">Создать</button>
                        </div>
                    </div>
                </form>
            )}

            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}
            {loaded && !err && (shown.length ? shown.map(t => (
                    <article key={t.id} className="task-row">
                        <div className="task-main">
                            <p className={'task-text ' + t.status}>{t.description}</p>
                            <div className="task-fields">
                                {t.origin === 'manual' ? <span>своя</span> : t.origin === 'agent' ?
                                    <span>от агента</span> : null}
                                {t.deadline && <span>до {t.deadline}</span>}
                                {t.assignee && <span>{t.assignee}</span>}
                                {t.priority && t.priority !== 'normal' &&
                                    <span>{t.priority === 'high' ? 'важная' : 'низкий приоритет'}</span>}
                                {t.source && <span>{fmtClock(t.source.start)}–{fmtClock(t.source.end)}</span>}
                            </div>
                            {t.source && <details>
                                <summary>Источник</summary>
                                <blockquote>{t.source.quote}</blockquote>
                            </details>}
                        </div>
                        <select aria-label="Статус задачи" value={t.status} disabled={busyId !== ''}
                                onChange={e => void setStatus(t.id, e.target.value)}>
                            {Object.entries(STATES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </article>
                )) :
                <p className="muted">{rows.length ? 'Под выбранный статус задач нет.' : 'Поручений пока нет. Они появятся после обработки записи, где их обсуждали.'}</p>)}
        </section>
    )
}
