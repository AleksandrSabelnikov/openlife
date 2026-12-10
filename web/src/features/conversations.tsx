import {useEffect, useState} from 'react'
import {v2, type Conversation} from '../api'
import {Icon} from '../icons'
import {DateBox} from '../date-box'
import {SectionSkeleton, ErrorState} from '../motion/components'
import {ConversationCard} from './conversation-card'

export function ConversationsPage({token, favorites = false}: { token: string; favorites?: boolean }) {
    const [rows, setRows] = useState<Conversation[]>()
    const [name, setName] = useState('')
    const [date, setDate] = useState('')
    const [err, setErr] = useState('')
    const [ver, refresh] = useState(0)

    useEffect(() => {
        const c = new AbortController()
        setErr('')
        const params = new URLSearchParams({limit: '100'})
        if (name.trim()) params.set('title', name.trim())
        if (favorites) params.set('bookmarked_only', 'true')
        if (date) {
            const start = new Date(`${date}T00:00:00`)
            const end = new Date(start)
            end.setDate(end.getDate() + 1)
            params.set('created_since', start.toISOString())
            params.set('created_until', end.toISOString())
        }
        const timer = setTimeout(() => void v2<Conversation[]>(token, `/conversations?${params}`, {signal: c.signal})
            .then(data => {if (!c.signal.aborted) setRows(data)}).catch(() => {
                if (!c.signal.aborted) setErr('Не удалось открыть разговоры.')
            }), 180)
        return () => {clearTimeout(timer); c.abort()}
    }, [token, ver, name, date, favorites])

    const shown = rows
    return (
        <div className="conversation-ui">
            <div className="page-intro">
                <span className="kicker">АРХИВ</span>
                <h1>{favorites ? 'Избранное' : 'Разговоры'}<span className="dot">.</span></h1>
                <p className="muted">{favorites ? 'Разговоры, которые вы сохранили в избранное.' : 'Все ваши записи с протоколами, расшифровками и задачами.'}</p>
                <div className="conv-tools archive-filters">
                    <label>Название<input type="search" maxLength={120} value={name} placeholder="Найти разговор"
                        onChange={e => setName(e.target.value)}/></label>
                    <div className="archive-date"><span>Дата формирования</span><DateBox label="Дата формирования" dateOnly value={date} onChange={setDate}/></div>
                    {(name || date) && <button onClick={() => {setName(''); setDate('')}}>Сбросить фильтры</button>}
                </div>
            </div>
            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}
            <div className="timeline">
                {!shown && !err && <SectionSkeleton/>}
                {shown?.length === 0 && (
                    <div className="empty">
                        <Icon name="chat" size={28}/>
                        <h3>{name || date ? 'Разговоры не найдены' : favorites ? 'В избранном пока пусто' : 'Разговоров пока нет'}</h3>
                        <p>{name || date ? 'Измените название или дату формирования.' : favorites ? 'Откройте разговор и нажмите «В избранное» — он появится здесь.' : 'Прикрепите первую запись на главной. Здесь появятся текст и протокол встречи.'}</p>
                    </div>
                )}
                {shown?.map(c => <ConversationCard key={c.id} c={c}/>)}
            </div>
        </div>
    )
}
