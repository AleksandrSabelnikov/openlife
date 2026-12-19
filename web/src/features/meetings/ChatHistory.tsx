import {useEffect, useRef, useState} from 'react'
import {History, X} from 'lucide-react'
import {fmtClock, v2, type Source} from '../../api'

export type Entry = {
    id:string; thread_id?:string; question:string; created_at:string; kind:'grounded'|'general'|'unavailable'|'insufficient'
    context?:{model?:string; since?:string; until?:string; connection?:string; recording_id?:string; answer?:string}
    claims:{text:string; source:Source; title?:string; recorded_at?:string}[]
}

export function ChatHistory({token, busy, onSelect,onResume,mini}: {token:string; busy:boolean; mini:boolean; onSelect:(text:string)=>void; onResume:(history:Entry[])=>void}) {
    const dialog = useRef<HTMLDialogElement>(null)
    const request = useRef<AbortController | null>(null)
    const [entries, setEntries] = useState<Entry[]>()
    const [error, setError] = useState('')
    const [removing, setRemoving] = useState(false)
    useEffect(() => () => request.current?.abort(), [])

    async function show() {
        request.current?.abort()
        const c = new AbortController()
        request.current = c
        setEntries(undefined)
        setError('')
        dialog.current?.showModal()
        try {
            const data = await v2<Entry[]>(token,'/chat/history?limit=200',{signal:c.signal})
            if (!c.signal.aborted) setEntries(data)
        } catch {
            if (!c.signal.aborted) setError('Не удалось загрузить историю')
        }
    }
    async function clear() {
        if (!confirm('Удалить всю историю поиска по памяти? Записи и подтверждённые реплики сохранятся')) return
        setRemoving(true)
        setError('')
        try {
            await v2(token,'/chat/history',{method:'DELETE'})
            setEntries([])
            onResume([])
        } catch {setError('Не удалось очистить историю')}
        finally {setRemoving(false)}
    }
    const groups=new Map<string,Entry[]>()
    for (const entry of entries ?? []) {
        const key=entry.thread_id || entry.id
        if (!groups.has(key)) groups.set(key,[])
        groups.get(key)!.unshift(entry)
    }
    return <>
        <button className="ask-history-open" disabled={busy || removing} onClick={show} aria-haspopup="dialog" aria-label="История" title="История">
            <History size={16}/>{!mini && 'История'}
        </button>
        <dialog ref={dialog} className="ask-history" aria-label="История поиска по памяти"
            onClose={() => {request.current?.abort(); setEntries(undefined)}}>
            <header><h2>История поиска по памяти</h2>
                <button aria-label="Закрыть историю" onClick={() => dialog.current?.close()}><X size={18}/></button>
            </header>
            {!entries && !error && <p role="status">Загружаем вопросы…</p>}
            {error && <p role="alert">{error}</p>}
            {entries?.length === 0 && <p>Здесь появятся вопросы по памяти и найденные цитаты</p>}
            {Array.from(groups,([id,group]) => <details key={id}>
                <summary>{group[0].question}<small>{new Date(group.at(-1)!.created_at).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'})} · Вопросов: {group.length}</small></summary>
                <button disabled={removing} onClick={()=>{dialog.current?.close();onResume(group)}}>Продолжить диалог</button>
                {group.map(entry=><div key={entry.id}>
                {group.length>1 && <p>{entry.question}</p>}
                {entry.context?.answer && <p>{entry.context.answer}</p>}
                {entry.claims.map(({text,source,title,recorded_at},i) => <a key={i}
                    href={`/app/conversations/${source.recording_id}?tab=transcript&t=${source.start}`}>
                    {recorded_at && <small>{new Date(recorded_at).toLocaleDateString('ru-RU')} · {title || 'Разговор'}</small>}
                    {fmtClock(source.start)} · {text}
                </a>)}
                {!entry.claims.length && entry.kind!=='general' && <small>{entry.kind === 'insufficient' ? 'Цитат не найдено' : 'Ответ был недоступен'}</small>}
                <button disabled={removing} onClick={() => {dialog.current?.close(); onSelect(entry.question)}}>Вставить вопрос</button>
                </div>)}
            </details>)}
            {!mini && !!entries?.length && <button disabled={removing} onClick={clear}>Очистить историю</button>}
        </dialog>
    </>
}
