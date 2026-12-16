import {useEffect, useState} from 'react'
import {Selection} from '../../motion/Selection'
import {AudioLines, CalendarDays, ChevronLeft, ChevronRight, ListChecks, UserRound} from 'lucide-react'
import {fmtClock, json, v2} from '../../api'
import {SectionSkeleton} from '../../motion/components'
import {TASK_STATUS} from './taskStatus'
import './tasks.css'

type Task = {
    id: string; version: number; meeting: string; title: string | null; start: number
    text: string; status: string; assignee: string | null; deadline: string | null; priority: string
}
const scopes = {open:'Открытые', overdue:'Просроченные', done:'Готовые', all:'Все'}
const size = 20

export default function TasksPage({token}: {token: string}) {
    const [scope, setScope] = useState('open')
    const [query, setQuery] = useState('')
    const [page, setPage] = useState(0)
    const [rows, setRows] = useState<Task[]>()
    const [failed, setFailed] = useState(false)
    const [saving, setSaving] = useState(false)
    const [notice, setNotice] = useState('')
    const [version, refresh] = useState(0)
    const today = new Date().toLocaleDateString('sv-SE')

    useEffect(() => {
        const c = new AbortController()
        const params = new URLSearchParams({scope, today, offset:String(page * size), limit:String(size + 1), q:query.trim()})
        setRows(undefined)
        setFailed(false)
        const timer = window.setTimeout(() => {
            void v2<Task[]>(token, `/meetings/tasks?${params}`, {signal:c.signal}).then(items => {
                if (c.signal.aborted) return
                if (!items.length && page) setPage(page - 1)
                else setRows(items)
            }).catch(() => { if (!c.signal.aborted) setFailed(true) })
        }, query ? 250 : 0)
        return () => { c.abort(); window.clearTimeout(timer) }
    }, [token, scope, query, page, version, today])

    async function change(task: Task, status: string) {
        setSaving(true)
        setNotice('')
        try {
            await v2(token, `/meetings/${task.meeting}/changes`, json('POST', {
                version:task.version, op:'task', data:{id:task.id, patch:{status}},
            }))
            setNotice(`Статус изменён: ${TASK_STATUS[status]}`)
        } catch (e) {
            setNotice(e instanceof Error && e.message === 'stale_workspace'
                ? 'Встреча уже изменена — проверьте актуальную задачу и повторите действие'
                : 'Не удалось сохранить статус — проверьте соединение и попробуйте снова')
        } finally {
            setSaving(false)
            refresh(n => n + 1)
        }
    }

    return <section className="task-board">
        <div className="page-intro"><span className="kicker">ПОРУЧЕНИЯ</span>
            <h1>Задачи</h1>
            <p className="muted">Поручения со всех встреч, начиная с ближайшего срока</p>
        </div>
        <div className="board-tools">
            <div className="pill-group" role="group" aria-label="Отбор задач">
                {Object.entries(scopes).map(([key, title]) => <button key={key} aria-pressed={scope === key}
                    onClick={() => {setScope(key); setPage(0); setNotice('')}}>
                    <Selection group="task-scope" active={scope === key}>{title}</Selection>
                </button>)}
            </div>
            <input type="search" aria-label="Поиск задач" placeholder="Задача, встреча или ответственный" maxLength={120}
                   value={query} onChange={e => {setQuery(e.target.value); setPage(0); setNotice('')}}/>
        </div>
        {notice && <p role="status">{notice}</p>}
        {failed ? <p role="alert">Не удалось загрузить задачи <button onClick={() => refresh(n => n+1)}>Повторить</button></p>
            : !rows ? <SectionSkeleton layout="tasks" count={4}/> : !rows.length ? <div className="empty"><ListChecks size={32}/>
                <h3>{query ? 'Совпадений нет' : scope === 'overdue' ? 'Нет просроченных задач' : 'Здесь пока нет задач'}</h3>
                <p>{query ? 'Попробуйте другое слово' : 'Поручения из обработанных встреч появятся здесь'}</p>
            </div> : <>
                {rows.slice(0,size).map(task => {
                    const late = task.deadline && task.deadline < today && ['accepted','in_progress'].includes(task.status)
                    const url = `/app/conversations/${task.meeting}`
                    return <article key={task.id} className="board-item">
                        <div>
                            <a className="board-origin" href={`${url}?tab=tasks`}>{task.title || 'Разговор'}</a>
                            <h2>{task.text}</h2>
                            <div className="board-meta">
                                <span><UserRound size={15}/>{task.assignee || 'Не назначен'}</span>
                                {task.deadline && <time className={late ? 'late' : ''} dateTime={task.deadline}>
                                    <CalendarDays size={15}/>{late && 'Просрочено · '}
                                    {new Date(task.deadline+'T12:00:00').toLocaleDateString('ru-RU',{dateStyle:'medium'})}
                                </time>}
                                {task.priority === 'high' && <strong>Высокий приоритет</strong>}
                                <a href={`${url}?tab=transcript&t=${task.start}`}><AudioLines size={16}/>Источник · {fmtClock(task.start)}</a>
                            </div>
                        </div>
                        <select aria-label={`Статус: ${task.text}`} value={task.status} disabled={saving}
                            onChange={e => void change(task, e.target.value)}>
                            {Object.entries(TASK_STATUS).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
                        </select>
                    </article>
                })}
                {(page > 0 || rows.length > size) && <div className="board-pages">
                    <button disabled={!page} onClick={() => setPage(page-1)}><ChevronLeft size={16}/>Назад</button>
                    <span>{page+1}</span>
                    <button disabled={rows.length <= size} onClick={() => setPage(page+1)}>Далее<ChevronRight size={16}/></button>
                </div>}
            </>}
    </section>
}
