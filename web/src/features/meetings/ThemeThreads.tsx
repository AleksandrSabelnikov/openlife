import {useState} from 'react'
import {ArrowRight} from 'lucide-react'
import {fmtClock, type Conversation, type Source} from '../../api'

const labels = {mention:'', decision:'Решение', agreement:'Договорённость', open_question:'Вопрос'}
export type Threads = Record<string, (Omit<Source,'end'> & {kind:keyof typeof labels})[]>

export function ThemeThreads({themes,threads,conversations,truncated,ask}: {
    themes:{word:string; count:number}[]; threads:Threads; conversations:Conversation[]
    truncated?:boolean; ask:(word:string)=>void
}) {
    const [selected,select] = useState('')
    const active = themes.find(t => t.word === selected)
    const records = new Map(conversations.map(c => [c.id,c]))
    return <section className="day-topics" aria-label="Общие темы">
        <h2>Общие темы</h2>
        <div className="topic-options">
            {themes.map(({word,count}) => <button key={word} aria-pressed={selected === word}
                onClick={() => select(selected === word ? '' : word)}>{word} <span>{count}</span></button>)}
        </div>
        {truncated && <small>Учтены 3 000 реплик из последних разговоров</small>}
        {active && <div key={selected} className="topic-thread">
            <div className="topic-head">
                <small>Разговоров: {active.count} · По одной реплике из каждого{active.count > threads[selected].length && ` из последних ${threads[selected].length}`}</small>
                <button onClick={() => ask(selected)}>Спросить по теме <ArrowRight size={15}/></button>
            </div>
            {threads[selected].map(point => {
                const record = records.get(point.recording_id)
                if (!record) return null
                const date = new Date(record.recorded_at).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
                return <a key={point.segment_id} href={`/app/conversations/${record.id}?tab=transcript&t=${point.start}`}>
                    <small>{[date,record.title || 'Разговор',fmtClock(point.start)].join(' · ')}</small>
                    <span>{labels[point.kind] && <strong>{labels[point.kind]} · </strong>}{point.quote}</span>
                </a>
            })}
        </div>}
    </section>
}
