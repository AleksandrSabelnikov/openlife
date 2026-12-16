import {useEffect, useState} from 'react'
import {Selection} from '../../motion/Selection'
import {AudioLines, ChevronLeft, ChevronRight, ListChecks, Speech} from 'lucide-react'
import {fmtClock, v2, type Conversation} from '../../api'
import {SectionSkeleton} from '../../motion/components'
import {navigate} from '../../router'
import {fmtDurH} from './ConversationCard'
import {TASK_STATUS} from './taskStatus'
import {DayDigest} from './DayDigest'
import {Agenda} from './Agenda'
import type {Commitments} from './commitments'
import {DayPromises} from './DayPromises'
import {ThemeThreads, type Threads} from './ThemeThreads'
import './day.css'

export type Point = {
    id: string; recording_id: string; kind: 'decision' | 'task' | 'question'; status: string
    label: string; quote: string; start: number
    deadline?: string | null; assignee?: string | null
}
type Day = {
    plan?: Commitments
    conversations: Conversation[]
    highlights?: Point[]
    digest?: Point[]; truncated?: boolean; ai_allowed?: boolean
    themes?: {word:string; count:number}[]
    threads?: Threads
    themes_truncated?: boolean
    stats: {audio_seconds: number; tasks_confirmed: number; tasks_suggested: number}
}
const localDate = (d: Date) => d.toLocaleDateString('sv-SE')
const filters = {all:'Все', decision:'Решения', task:'Поручения'}
const states: Record<string,string> = {
    failed:'Ошибка обработки', upload_failed:'Ошибка загрузки', cancelled:'Остановлено',
}

export default function DayPage({token,onDraft}: {token: string; onDraft:(text:string)=>void}) {
    const today = localDate(new Date())
    const search = new URLSearchParams(location.search)
    const raw = search.get('date') ?? ''
    const digest = search.get('view') === 'digest'
    const requested = search.get('period')
    const period = digest && (requested === 'week' || requested === 'month') ? requested : 'day'
    const heading = {day:'Итоги дня', week:'Итоги недели', month:'Итоги месяца'}[period]
    const date = /^\d{4}-\d\d-\d\d$/.test(raw) && raw >= '0001-01-01' && raw <= today &&
        localDate(new Date(`${raw}T12:00`)) === raw ? raw : today
    const selected = new Date(`${date}T12:00`)
    const first = new Date(selected)
    if (period === 'week') first.setDate(first.getDate() - (first.getDay()+6)%7)
    if (period === 'month') first.setDate(1)
    const span = period === 'day' ? '' : `${first.toLocaleDateString('ru-RU')} — ${selected.toLocaleDateString('ru-RU')}`
    const view = digest ? period : 'feed'

    function show(value: string) {
        if (value >= '0001-01-01' && value <= today) navigate(`/app/day?date=${value}${digest ? `&view=digest&period=${period}` : ''}`)
    }
    function step(delta: number) {
        const next = new Date(selected)
        next.setDate(next.getDate() + delta)
        show(localDate(next))
    }
    return <section className="day-feed">
        <div className="day-heading">
            <div className="page-intro">
                <span className="kicker">{selected.toLocaleDateString('ru-RU', {weekday:'long'}).toUpperCase()}</span>
                <h1>{selected.toLocaleDateString('ru-RU', {day:'numeric', month:'long',
                    year:date.slice(0,4) === today.slice(0,4) ? undefined : 'numeric'})}</h1>
            </div>
            <div className="day-tools">
                <button aria-label="Предыдущий день" disabled={date === '0001-01-01'} onClick={() => step(-1)}><ChevronLeft size={17}/></button>
                <input aria-label="Дата разговоров" type="date" min="0001-01-01" max={today} value={date}
                    onChange={e => show(e.target.value)}/>
                <button aria-label="Следующий день" disabled={date === today} onClick={() => step(1)}><ChevronRight size={17}/></button>
                {date !== today && <button onClick={() => show(today)}>Сегодня</button>}
            </div>
        </div>
        <div className="day-switch">
            {Object.entries({feed:'Лента', day:'Итоги дня', week:'Неделя', month:'Месяц'}).map(([key,label]) =>
                <button key={key} aria-pressed={view === key} onClick={() => {
                    const suffix = key === 'feed' ? '' : key === 'day' ? '&view=digest' : `&view=digest&period=${key}`
                    navigate(`/app/day?date=${date}${suffix}`)
                }}>
                    <Selection group="day-view" active={view === key} line>{label}</Selection>
                </button>)}
            <a href={`/app/ask?date=${date}&period=${period}`}>Спросить</a>
        </div>
        <DayEntries key={location.search} {...{token,onDraft,date,today,digest,period,heading,span}}/>
    </section>
}

function DayEntries({token,onDraft,date,today,digest,period,heading,span}: {
    token:string; onDraft:(text:string)=>void; date:string; today:string; digest:boolean
    period:'day'|'week'|'month'; heading:string; span:string
}) {
    const [feed, setFeed] = useState<Day>()
    const [failed, setFailed] = useState(false)
    const [attempt, retry] = useState(0)
    const [filter, setFilter] = useState<keyof typeof filters>('all')
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    useEffect(() => {
        const c = new AbortController()
        const params = new URLSearchParams({date, tz, [digest ? 'digest' : 'highlights']:'true'})
        if (period !== 'day') params.set('period',period)
        if (date === today && !digest) params.set('plan','true')
        setFailed(false)
        setFeed(undefined)
        void v2<Day>(token, `/day?${params}`, {signal:c.signal}).then(data => {
            if (!c.signal.aborted) setFeed(data)
        }).catch(() => { if (!c.signal.aborted) setFailed(true) })
        return () => c.abort()
    }, [token, date, tz, attempt, digest, period, today])

    const groups = new Map<string, Point[]>()
    for (const point of feed?.highlights ?? []) {
        if (filter !== 'all' && point.kind !== filter) continue
        const list = groups.get(point.recording_id) ?? []
        list.push(point)
        groups.set(point.recording_id, list)
    }
    const rows = feed?.conversations.filter(c => filter === 'all' || groups.has(c.id)) ?? []
    return <>
        {!digest && date===today && <Agenda token={token}/>}
        {span && <h2>{heading} · {span}</h2>}
        {!digest && date === today && !!feed?.plan?.items.length &&
            <DayPromises plan={feed.plan} today={today} token={token} refresh={() => retry(n => n+1)}/>}
        {failed ? <div role="alert">Не удалось загрузить разговоры <button onClick={() => retry(n => n+1)}>Повторить</button></div>
            : !feed ? <SectionSkeleton layout={digest ? 'digest' : 'day'}/> : !feed.conversations.length ? <div className="empty">
                <AudioLines size={30}/><h2>{span ? 'За этот период нет записей' : 'За этот день нет записей'}</h2>
                <button className="solid" onClick={() => navigate('/app/record')}>Начать запись</button>
            </div> : <>
                <div className="day-summary">
                    <span>Разговоров: {feed.conversations.length}</span>
                    <span>{fmtDurH(feed.stats.audio_seconds)} аудио</span>
                    <span>Принято поручений: {feed.stats.tasks_confirmed}</span>
                    {feed.stats.tasks_suggested > 0 && <span>Предложено: {feed.stats.tasks_suggested}</span>}
                </div>
                {!!feed.themes?.length && feed.threads && <ThemeThreads themes={feed.themes}
                    threads={feed.threads} conversations={feed.conversations} truncated={feed.themes_truncated}
                    ask={word => {
                        onDraft(`Что обсуждали по теме «${word}»?`)
                        navigate(`/app/ask?date=${date}&period=${period}`)
                    }}/>}
                {digest ? <DayDigest key={`${date}-${period}`} token={token} date={date} tz={tz} items={feed.digest ?? []}
                    period={period} heading={heading} span={span}
                    conversations={feed.conversations} truncated={feed.truncated} aiAllowed={feed.ai_allowed}/> : <>
                <div className="day-filters pill-group">
                    {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
                        <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                            <Selection group="day-filter" active={filter === key}>{filters[key]}</Selection>
                        </button>)}
                </div>
                {!rows.length && <p className="muted">{filter === 'task' ? 'Поручений за этот день нет' : 'Решений за этот день нет'}</p>}
                {rows.map(c => {
                    const url = `/app/conversations/${c.id}`
                    const points = (groups.get(c.id) ?? []).sort((a,b) => a.start-b.start)
                    return <article key={c.id}>
                        <time dateTime={c.recorded_at}>{new Date(c.recorded_at).toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'})}</time>
                        <div className="day-entry">
                            <h2><a href={url}>{c.title}</a></h2>
                            <small>{[c.duration_seconds ? fmtDurH(c.duration_seconds) : '',
                                c.speakers ? `Спикеров: ${c.speakers}` : '',
                                c.status !== 'ready' ? states[c.status] ?? 'Обработка' : ''].filter(Boolean).join(' · ')}</small>
                            {points.map(p => <div className="day-point" key={`${p.kind}-${p.id}`}>
                                <small>{p.kind === 'task' ? <><ListChecks size={15}/>Поручение · {TASK_STATUS[p.status]}</>
                                    : <><Speech size={15}/>{p.status === 'agreement' ? 'Договорённость' : 'Решение'}</>}</small>
                                <p>{p.label}</p>
                                <a href={`${url}?tab=transcript&t=${p.start}`}>
                                    <span><AudioLines size={14}/>{fmtClock(p.start)}</span>
                                    <span>«{p.quote}»</span>
                                </a>
                            </div>)}
                            {points.length > 0 && <a className="day-more" href={url}>Весь разговор →</a>}
                        </div>
                    </article>
                })}
                </>}
            </>}
    </>
}
