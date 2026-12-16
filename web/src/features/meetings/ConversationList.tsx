import {useEffect, useState, type ReactNode} from 'react'
import {ChevronDown} from 'lucide-react'
import {v2, type Conversation} from '../../api'
import {SectionSkeleton, ErrorState} from '../../motion/components'
import {ConversationCard} from './ConversationCard'

type Props = {
    token: string
    title?: string
    date?: string
    favorites?: boolean
    preview?: boolean
    empty: ReactNode
}

export function ConversationList(props: Props) {
    const {title, date, favorites} = props
    // A changed filter starts a new result set and cancels any in-flight page.
    return <Results key={JSON.stringify([title, date, favorites])} {...props}/>
}

function Results({token, title, date, favorites, preview, empty}: Props) {
    const [rows, setRows] = useState<Conversation[]>()
    const [cursor, setCursor] = useState<Conversation>()
    const [more, setMore] = useState(false)
    const [loading, setLoading] = useState(true)
    const [failed, setFailed] = useState(false)
    const [attempt, retry] = useState(0)
    useEffect(() => {
        const c = new AbortController()
        const size = preview ? 4 : 20
        const params = new URLSearchParams({limit: String(preview ? size : size + 1)})
        if (title) params.set('title', title)
        if (favorites) params.set('bookmarked_only', 'true')
        if (date) {
            const start = new Date(`${date}T00:00:00`)
            const end = new Date(start)
            end.setDate(end.getDate() + 1)
            params.set('created_since', start.toISOString())
            params.set('created_until', end.toISOString())
        }
        if (cursor) {
            params.set('after_id', cursor.id)
            params.set('after_time', cursor.recorded_at)
        }
        setFailed(false)
        setLoading(true)
        const timer = setTimeout(async () => {
            try {
                const page = await v2<Conversation[]>(token, `/conversations?${params}`, {signal: c.signal})
                if (c.signal.aborted) return
                const next = page.slice(0, size)
                setRows(old => cursor ? [...(old ?? []), ...next] : next)
                setMore(!preview && page.length > size)
            } catch {
                if (!c.signal.aborted) setFailed(true)
            } finally {
                if (!c.signal.aborted) setLoading(false)
            }
        }, title && !cursor ? 220 : 0)
        return () => {clearTimeout(timer); c.abort()}
    }, [token, title, date, favorites, preview, cursor, attempt])

    return <div className="conversation-list" aria-busy={loading}>
        {rows?.map(c => <ConversationCard key={c.id} c={c} token={token}
            onBookmark={bookmarked => setRows(old => old?.flatMap(row => {
                if (row.id !== c.id) return [row]
                return favorites && !bookmarked ? [] : [{...row, bookmarked}]
            }))}/>)}
        {loading && <SectionSkeleton layout="conversations" count={cursor ? 2 : preview ? 4 : 6}/>}
        {failed && <ErrorState title="Не удалось открыть разговоры" onRetry={() => retry(n => n + 1)}/>}
        {!failed && !loading && rows && (more
            ? <button className="conversation-next" onClick={() => {
                if (rows.length) setCursor(rows[rows.length - 1])
                else {setCursor(undefined); retry(n => n + 1)}
            }}>Показать ещё <ChevronDown size={16}/></button>
            : rows.length === 0 && empty)}
    </div>
}
