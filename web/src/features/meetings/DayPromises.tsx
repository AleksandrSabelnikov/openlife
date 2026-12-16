import {useState} from 'react'
import {json, v2} from '../../api'
import {details, sourceLink, type Commitments} from './commitments'

export function DayPromises({plan, token, today, refresh}: {
    plan:Commitments; token:string; today:string; refresh:()=>void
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

    return <section className="day-promises">
        <h2>Открытые обещания</h2>
        {plan.items.map(item => <div key={item.segment_id}>
            <a href={sourceLink(item)}>
                <span>{item.text}</span>
                <small>{item.deadline && item.deadline < today && item.status !== 'suggested' ? 'Просрочено · ' : ''}{details(item)}</small>
            </a>
            {!!item.task_id && item.version != null && <div className="line-actions">
                {item.status === 'suggested' ? <>
                    <button disabled={saving} onClick={() => change(item,'accepted')}>Принять</button>
                    <button disabled={saving} onClick={() => change(item,'dismissed')}>Отклонить</button>
                </> : <button disabled={saving} onClick={() => change(item,'done')}>Выполнено</button>}
            </div>}
        </div>)}
        {error && <p role="alert">{error} <button onClick={refresh}>Обновить</button></p>}
        <a href="/app/tasks">{plan.truncated ? 'Показаны первые 5 · Все задачи' : 'Все задачи'}</a>
    </section>
}
