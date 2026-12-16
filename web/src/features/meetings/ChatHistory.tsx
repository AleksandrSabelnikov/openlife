import {useEffect, useRef, useState} from 'react'
import {History, X} from 'lucide-react'
import {fmtClock, v2, type Source} from '../../api'

type Entry = {
    id:string; question:string; created_at:string; kind:string
    claims:{text:string; source:Source}[]
}

export function ChatHistory({token, busy, onSelect}: {token:string; busy:boolean; onSelect:(text:string)=>void}) {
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
            const data = await v2<Entry[]>(token,'/chat/history?limit=50',{signal:c.signal})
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
        } catch {setError('Не удалось очистить историю')}
        finally {setRemoving(false)}
    }
    return <>
        <button className="ask-history-open" disabled={busy || removing} onClick={show} aria-haspopup="dialog">
            <History size={16}/>История
        </button>
        <dialog ref={dialog} className="ask-history" aria-label="История поиска по памяти"
            onClose={() => {request.current?.abort(); setEntries(undefined)}}>
            <header><h2>История поиска по памяти</h2>
                <button aria-label="Закрыть историю" onClick={() => dialog.current?.close()}><X size={18}/></button>
            </header>
            {!entries && !error && <p role="status">Загружаем вопросы…</p>}
            {error && <p role="alert">{error}</p>}
            {entries?.length === 0 && <p>Здесь появятся вопросы по памяти и найденные цитаты</p>}
            {entries?.map(entry => <details key={entry.id}>
                <summary>{entry.question}<small>{new Date(entry.created_at).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'})}</small></summary>
                {entry.claims.map(({text,source},i) => <a key={i}
                    href={`/app/conversations/${source.recording_id}?tab=transcript&t=${source.start}`}>
                    {fmtClock(source.start)} · {text}
                </a>)}
                {!entry.claims.length && <small>{entry.kind === 'insufficient' ? 'Цитат не найдено' : 'Ответ был недоступен'}</small>}
                <button disabled={removing} onClick={() => {dialog.current?.close(); onSelect(entry.question)}}>Вставить вопрос</button>
            </details>)}
            {!!entries?.length && <button disabled={removing} onClick={clear}>Очистить историю</button>}
        </dialog>
    </>
}
