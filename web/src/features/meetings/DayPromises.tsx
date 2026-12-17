import {useState} from 'react'
import {AudioLines} from 'lucide-react'
import {fmtClock, json, v2} from '../../api'
import {details, sourceLink, type Commitments} from './commitments'
import {TASK_STATUS} from './taskStatus'

function PromiseInfo({item,today}:{item:Commitments['items'][number];today:string}) {
    const late = item.deadline && item.deadline < today && item.status !== 'suggested'
    const due = !item.deadline ? 'Без срока' : item.deadline===today ? 'Сегодня' :
        new Date(`${item.deadline}T12:00`).toLocaleDateString('ru-RU',{day:'numeric', month:'long',year:item.deadline.slice(0,4)!==today.slice(0,4)?'numeric':undefined})
    return <>
        <small>{late && <b>Просрочено · </b>}{due}{item.recipient && ` · Кому: ${item.recipient}`}
            {item.status!=='accepted' && ` · ${TASK_STATUS[item.status]}`}</small>
        <span>{item.text}</span>
        <small className="promise-source"><AudioLines size={15}/>{fmtClock(item.start)} · {item.title} · {new Date(item.observed_at).toLocaleDateString('ru-RU')}</small>
    </>
}

export function DayPromises({plan, token, today, refresh, board=false}: {
    plan:Commitments; token:string; today:string; refresh:()=>void; board?:boolean
}) {
    const [saving,setSaving] = useState(false)
    const [error,setError] = useState('')
    async function change(item:Commitments['items'][number], status:'accepted'|'dismissed'|'done') {
        setSaving(true)
        setError('')
        try {
            await v2(token,`/meetings/${item.recording_id}/changes`,json('POST',{
                version:item.version, op:'task', data:{id:item.task_id,patch:{status}},
            }))
            refresh()
        } catch (e) {
            setError(e instanceof Error && e.message === 'stale_workspace' ?
                'Задача уже изменилась — обновите список' : 'Не удалось изменить статус')
        } finally {setSaving(false)}
    }

    return <section className={board?'promise-list':'day-promises'} aria-label="Открытые обещания">
        {!board && <h2>Открытые обещания</h2>}
        {plan.items.map(item => <div key={item.segment_id}>
            <a href={sourceLink(item)}>
                {board ? <PromiseInfo item={item} today={today}/> : <>
                    <span>{item.text}</span>
                    <small>{item.deadline && item.deadline < today && item.status !== 'suggested' ? 'Просрочено · ' : ''}{details(item)}</small>
                </>}
            </a>
            {!!item.task_id && item.version != null && <div className="line-actions">
                {item.status === 'suggested' ? <>
                    <button disabled={saving} onClick={() => change(item,'accepted')}>Принять</button>
                    <button disabled={saving} onClick={() => change(item,'dismissed')}>Отклонить</button>
                </> : <button disabled={saving} onClick={() => change(item,'done')}>Выполнено</button>}
            </div>}
        </div>)}
        {error && <p role="alert">{error} <button onClick={refresh}>Обновить</button></p>}
        {!board && <a href="/app/tasks?view=promises">{plan.truncated ? 'Показаны первые 5 · Все обещания' : 'Все обещания'}</a>}
    </section>
}
