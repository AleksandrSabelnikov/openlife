import {useEffect, useState} from 'react'
import {Schedule,type Appointment} from './Agenda'
import {ArrowRight, Clock3} from 'lucide-react'
import {fmtClock, v2} from '../../api'
import {details,sourceLink,type Commitments} from './commitments'

export type Reminder = {
    id:string; recording_id:string; title:string|null; start:number; description:string
    assignee:string|null; deadline:string|null; priority:string
}
type Briefing = {
    today:string; tomorrow:string; hour:number; day:string; conversations:number; decisions:number
    reminders:Reminder[]; more:boolean
    pending?:Commitments['items']
    weekly?:{end:string;count:number}
    appointments?:Appointment[]
    goals?:string[]
}

export function useBriefing(token:string, version:number) {
    const [data, setData] = useState<Briefing|null>()
    useEffect(() => {
        let current:AbortController|undefined
        let timer = 0
        function refresh() {
            window.clearTimeout(timer)
            current?.abort()
            if (document.hidden) return
            current = new AbortController()
            const {signal} = current
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
            void v2<Briefing>(token,`/briefing?${new URLSearchParams({tz})}`,{signal})
                .then(value => {
                    if (!signal.aborted) setData(Array.isArray(value?.reminders) ? value : null)
                })
                .catch(() => {if (!signal.aborted) setData(null)})
            const next = new Date()
            next.setHours(next.getHours()+1,0,0,0)
            timer = window.setTimeout(refresh, Math.max(1000,next.getTime()-Date.now()))
        }
        refresh()
        document.addEventListener('visibilitychange',refresh)
        return () => {
            window.clearTimeout(timer)
            current?.abort()
            document.removeEventListener('visibilitychange',refresh)
        }
    }, [token,version])
    return data
}

export function greeting(hour:number, name?:string|null) {
    const first = name?.trim().split(/\s+/)[0]
    const hello = hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер'
    return first ? `${hello}, ${first}` : hello
}

function plural(n:number, one:string, few:string, many:string) {
    const last = n%10
    return `${n} ${n%100 >= 11 && n%100 <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many}`
}

export function Recap({data}:{data:Briefing}) {
    return <a className="home-recap" href={`/app/day?date=${data.day}&view=digest`}>
        <span>{data.day === data.today ? 'Сегодня' : 'Вчера'} · {plural(data.conversations,'разговор','разговора','разговоров')}
            {data.decisions > 0 && ` · ${plural(data.decisions,'решение','решения','решений')}`}</span>
        <span>{data.hour>=18?'Вечерний отчёт':'Итоги дня'} <ArrowRight size={15}/></span>
    </a>
}

function deadline(item:Reminder, data:Briefing) {
    const due = item.deadline
    if (!due) return 'Высокий приоритет'
    if (due === data.today) return 'Сегодня'
    if (due === data.tomorrow) return 'Завтра'
    const label = new Date(`${due}T12:00`).toLocaleDateString('ru-RU',{day:'numeric',month:'short',
        year:due.slice(0,4) === data.today.slice(0,4) ? undefined : 'numeric'})
    return due < data.today ? `Просрочено · ${label}` : `До ${label}`
}

export function Review({data}:{data:Briefing}) {
    return <>
        {!!data.appointments?.length && <section className="home-plan">
            <div className="recent-heading"><h2>{data.hour<12?'Утренний план':'Ближайшие встречи'}</h2>
                <a href="/app/day?calendar=1">Календарь <ArrowRight size={16}/></a></div>
            <Schedule items={data.appointments}/>
        </section>}
        {!!data.goals?.length && <section className="home-plan">
            <div className="recent-heading"><h2>Мои цели</h2>
                <a href="/app/settings/memory">Память <ArrowRight size={16}/></a></div>
            {data.goals.map((goal,i)=><div className="personal-goal" key={i}>{goal}</div>)}
        </section>}
        {!!data.pending?.length && <section className="home-plan">
            <div className="recent-heading"><h2>Проверить обещания</h2><a href="/app/tasks?view=promises">Все обещания <ArrowRight size={16}/></a></div>
            <small>Прошло больше трёх дней с разговора</small>
            {data.pending.map(item=><a key={item.segment_id} className="connection-source" href={sourceLink(item)}>
                {item.text}<small className="muted">{details(item)}</small>
            </a>)}
        </section>}
        {!!data.weekly?.count && <a className="home-recap home-plan" href={`/app/day?date=${data.weekly.end}&view=digest&period=week`}>
            <span>Прошлая неделя · Разговоров: {data.weekly.count}</span><span>Открыть отчёт <ArrowRight size={15}/></span>
        </a>}
    </>
}

export function Reminders({data}:{data:Briefing}) {
    return <section className="home-plan" aria-labelledby="home-plan-title">
        <div className="recent-heading">
            <h2 id="home-plan-title">В приоритете</h2>
            <a href="/app/tasks">{data.more ? 'Показать все задачи' : 'Все задачи'} <ArrowRight size={16}/></a>
        </div>
        {data.reminders.map(item => <a key={item.id} className="home-reminder"
            href={`/app/conversations/${item.recording_id}?tab=transcript&t=${item.start}`}>
            <span className="reminder-date"><Clock3 size={15}/>{deadline(item,data)}</span>
            <span className="reminder-body">
                <strong>{item.description}</strong>
                <small>{[item.priority === 'high' && item.deadline && 'Высокий приоритет', item.assignee,
                    item.title || 'Разговор', fmtClock(item.start)].filter(Boolean).join(' · ')}</small>
            </span>
        </a>)}
    </section>
}
