import {useEffect, useRef, useState} from 'react'
import {AudioLines, Check, Copy, Sparkles} from 'lucide-react'
import {fmtClock, v2, type Conversation} from '../../api'
import type {Point} from './DayPage'
import {TASK_STATUS} from './taskStatus'

function details(p: Point) {
    if (p.kind !== 'task') return ''
    const due = p.deadline && new Date(`${p.deadline}T12:00`).toLocaleDateString('ru-RU')
    return [TASK_STATUS[p.status], p.assignee, due && `до ${due}`].filter(Boolean).join(' · ')
}

export function DayDigest({items, conversations, date, tz, token, truncated, aiAllowed, period, heading, span}: {
    period:string; heading:string; span:string
    items: Point[]; conversations: Conversation[]; date: string; tz: string; token: string
    truncated?: boolean; aiAllowed?: boolean
}) {
    const [focus, setFocus] = useState<string[]>()
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const [copied, setCopied] = useState(false)
    const controller = useRef<AbortController | null>(null)
    useEffect(() => () => controller.current?.abort(), [])
    const titles = new Map(conversations.map(c => [c.id, c.title]))
    const groups: [string, Point[]][] = [
        ['Решения и договорённости', items.filter(p => p.kind === 'decision')],
        ['Что предстоит сделать', items.filter(p => ['accepted','in_progress'].includes(p.status))],
        ['На рассмотрении', items.filter(p => p.status === 'suggested')],
        ['Открытые вопросы', items.filter(p => p.kind === 'question')],
        ['Выполнено', items.filter(p => p.status === 'done')],
    ]
    const selected = focus?.flatMap(id => items.filter(p => p.id === id)) ?? []
    const visible = groups.map(([name,points]): [string,Point[]] => [
        name, points.filter(p => !focus?.includes(p.id))
    ]).filter(([,points]) => points.length)
    if (selected.length) visible.unshift(['Главное по версии AI', selected])
    const source = (p: Point) => `${titles.get(p.recording_id) || 'Разговор'} · ${fmtClock(p.start)}`
    async function copy() {
        const title = `${heading} · ${span || new Date(`${date}T12:00`).toLocaleDateString('ru-RU')}`
        const sections = visible.map(([name, points]) => [name, ...points.map(p =>
            `— ${[p.label, details(p), source(p)].filter(Boolean).join(' · ')}`)].join('\n'))
        try {
            await navigator.clipboard.writeText([title, truncated && 'Неполная сводка', ...sections].filter(Boolean).join('\n\n'))
            setCopied(true)
            setNotice('')
        } catch { setNotice('Браузер не разрешил копирование') }
    }
    async function highlight() {
        const c = new AbortController()
        controller.current = c
        setBusy(true)
        setNotice('')
        try {
            const params = new URLSearchParams({date, tz})
            if (period !== 'day') params.set('period',period)
            const {ids} = await v2<{ids:string[]}>(token, `/day/focus?${params}`, {method:'POST', signal:c.signal})
            if (!ids.length) setNotice('AI не выделил главные пункты')
            else if (ids.some(id => !items.some(p => p.id === id))) setNotice('Данные изменились — обновите страницу')
            else { setFocus(ids); setCopied(false) }
        } catch {
            if (!c.signal.aborted) setNotice('AI недоступен — сводка по разговорам сохранена на экране')
        } finally { setBusy(false) }
    }
    if (!items.length) return <p className="muted">В записях пока нет решений, поручений и вопросов</p>
    return <div className="day-digest">
        <div className="digest-actions">
            {aiAllowed && !focus && <button className="solid" disabled={busy} onClick={highlight}>
                <Sparkles size={16}/>{busy ? 'Выбираем главное…' : 'Выделить главное с AI'}
            </button>}
            <button onClick={copy}>{copied ? <Check size={16}/> : <Copy size={16}/>}{copied ? 'Скопировано' : 'Скопировать итоги'}</button>
        </div>
        {aiAllowed && !focus && <small>По кнопке AI получит формулировки и статусы поручений и пунктов из подтверждённой памяти</small>}
        {notice && <p role="status">{notice}</p>}
        {truncated && <p>Сводка неполная · Все реплики доступны в расшифровках встреч</p>}
        {visible.map(([name, points]) => <section key={name}>
            <h2>{name}&nbsp;<span>{points.length}</span></h2>
            {points.map(p => <div key={`${p.kind}-${p.id}`}>
                <p>{p.label}</p>
                {points === selected && p.kind !== 'task' && <small>{p.kind === 'question' ? 'Открытый вопрос' : 'Решение'}</small>}
                {p.kind === 'task' && <small>{details(p)}</small>}
                {p.quote && p.quote !== p.label && <details>
                    <summary>Реплика</summary>
                    <blockquote>{p.quote}</blockquote>
                </details>}
                <a href={`/app/conversations/${p.recording_id}?tab=transcript&t=${p.start}`} title={p.quote}>
                    <AudioLines size={15}/>{source(p)}
                </a>
            </div>)}
        </section>)}
    </div>
}
