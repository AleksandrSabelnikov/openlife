import {memo, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {ArrowUp, AudioLines, Check, ChevronDown, Square} from 'lucide-react'
import {chatEvents, fmtClock, v2, type Source} from '../../api'
import './ask.css'

type Claim = {text: string; source: Source; title?: string; recorded_at?: string}
type Result = {kind:'grounded'|'insufficient'|'unavailable'; claims:Claim[]; reason?:string}
type Turn = {question:string; period:string; result?:Result; error?:string}
type ChatConfig = {allowed:boolean; models:string[]}
const examples = ['О чём договорились?', 'Что нужно отправить?', 'Какие сроки обсуждали?']

function Wave({playing = false}: {playing?:boolean}) {
    return <svg className={playing ? 'ask-wave playing' : 'ask-wave'} viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        {[3,11,18,7,13,3].map((height,i) => <line key={i} x1={2+i*4} x2={2+i*4}
            y1={12-height/2} y2={12+height/2} style={{animationDelay:`${i*95-570}ms`}}/>)}
    </svg>
}

function Words({text}: {text:string}) {
    const words = text.match(/\S+\s*/gu) ?? []
    const stride = Math.max(1, Math.ceil(words.length / 60))
    const pieces = []
    for (let j=0; j<words.length; j+=stride) {
        pieces.push(<span key={j} className="ask-word">{words.slice(j,j+stride).join('')}</span>)
    }
    return <>{pieces}</>
}

function StreamedReply({claims = [], message}: {claims?:Claim[]; message?:string}) {
    const root = useRef<HTMLDivElement>(null)
    const timeline = useRef({count:0, next:0})
    useLayoutEffect(() => {
        const el = root.current
        if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
        // Schedule only newly arrived citations. Network time counts towards the reveal.
        const now = performance.now()
        let delay = Math.max(0, timeline.current.next - now)
        for (const link of Array.from(el.children).slice(timeline.current.count)) {
            const words = link.querySelectorAll('.ask-word')
            const pace = Math.min(1, 25 / words.length)
            for (const word of words) {
                const text = word.textContent?.trim() ?? ''
                word.animate([{opacity:0}, {opacity:1}], {
                    duration:310, delay, easing:'cubic-bezier(.25,.05,.25,1)', fill:'backwards',
                })
                delay += Math.min(125, 23 + text.length * 9 + (/[,:;.!?]$/u.test(text) ? 28 : 0)) * pace
            }
            link.querySelector('small')?.animate([
                {opacity:0, transform:'translateY(3px)'}, {opacity:1, transform:'translateY(0)'},
            ], {duration:300, delay:delay+60, easing:'ease-out', fill:'backwards'})
            delay += 215
        }
        timeline.current = {count:el.children.length, next:now+delay}
    }, [claims.length, message])
    return <div ref={root} className="ask-reply">
        {message && <p><Words text={message}/></p>}
        {claims.map(({text,source,title,recorded_at},i) =>
        <a className="ask-quote" key={`${source.segment_id}-${i}`}
            href={`/app/conversations/${source.recording_id}?tab=transcript&t=${source.start}`}>
            <span><Words text={`«${text}»`}/></span>
            <small><AudioLines size={15}/>{fmtClock(source.start)} · {title || 'Разговор'}
                {recorded_at && ` · ${new Date(recorded_at).toLocaleDateString('ru-RU')}`}</small>
        </a>
        )}</div>
}

const Reply = memo(function Reply({turn}: {turn:Turn}) {
    const {result,error} = turn
    if (error) return <StreamedReply key="error" message={error}/>
    if (!result) return <div role="status" aria-label="Подбираем ответ"><Wave playing/></div>
    if (result.kind === 'unavailable') return <StreamedReply message={result.reason === 'processing_consent_required'
        ? 'Проверьте разрешения на обработку в настройках' : 'Модель недоступна — попробуйте поиск без AI'}/>
    if (result.kind === 'insufficient') return <StreamedReply message="В подтверждённых репликах нет совпадений — попробуйте другие слова или расширьте период"/>
    return <StreamedReply claims={result.claims}/>
})

function range(period:string) {
    if (period === 'all') return {}
    const start = period.includes('-') ? new Date(`${period}T00:00`) : new Date()
    start.setHours(0,0,0,0)
    const end = new Date(start)
    end.setDate(end.getDate()+1)
    if (!period.includes('-')) start.setDate(start.getDate()-Number(period)+1)
    return {since:start.toISOString(), until:end.toISOString()}
}

export default function AskPage({token}: {token:string}) {
    const raw = new URLSearchParams(location.search).get('date') ?? ''
    const day = /^\d{4}-\d\d-\d\d$/.test(raw) && new Date(`${raw}T12:00`).toLocaleDateString('sv-SE') === raw ? raw : ''
    const periods:Record<string,string> = {all:'За всё время', '1':'Сегодня', '7':'За 7 дней', '30':'За 30 дней'}
    if (day) periods[day] = new Date(`${day}T12:00`).toLocaleDateString('ru-RU')
    const [period, setPeriod] = useState(day || 'all')
    const [query, setQuery] = useState('')
    const [config, setConfig] = useState<ChatConfig>()
    const [model, setModel] = useState('')
    const [open, setOpen] = useState(false)
    const picker = useRef<HTMLDivElement>(null)
    const [busy, setBusy] = useState(false)
    const [turns, setTurns] = useState<Turn[]>([])
    const thread = useRef<HTMLDivElement>(null)
    const field = useRef<HTMLTextAreaElement>(null)
    const request = useRef<AbortController | null>(null)
    useLayoutEffect(() => {
        const el = thread.current
        if (el && turns.length) el.scrollTop = (el.lastElementChild as HTMLElement).offsetTop
    }, [turns.length])
    useEffect(() => {
        const c = new AbortController()
        void v2<ChatConfig>(token,'/chat/config',{signal:c.signal})
            .then(setConfig).catch(() => setConfig(undefined))
        return () => { c.abort(); request.current?.abort() }
    }, [token])
    useEffect(() => {
        if (!open) return
        const close = (e:Event) => { if (!picker.current?.contains(e.target as Node)) setOpen(false) }
        const escape = (e:KeyboardEvent) => {
            if (e.key === 'Escape') {
                setOpen(false)
                picker.current?.querySelector('button')?.focus()
            }
        }
        document.addEventListener('pointerdown',close)
        document.addEventListener('focusin',close)
        document.addEventListener('keydown',escape)
        return () => {
            document.removeEventListener('pointerdown',close)
            document.removeEventListener('focusin',close)
            document.removeEventListener('keydown',escape)
        }
    }, [open])

    async function ask() {
        const question = query.trim()
        if (!question || busy) return
        const c = new AbortController()
        request.current = c
        setBusy(true)
        const turn = {question, period:periods[period]}
        setTurns(prev => [...prev, turn])
        setQuery('')
        field.current?.focus({preventScroll:true})
        const update = (data:Partial<Turn>) => setTurns(prev => [...prev.slice(0,-1), {...turn,...data}])
        try {
            const body = {query:question, mode:model ? 'llm' : 'extractive', model:model || undefined, limit:8, ...range(period)}
            const claims: Claim[] = []
            let answered = false
            for await (const {event,data} of chatEvents(token,body,c.signal)) {
                if (event === 'error') throw new Error('chat_error')
                if (event === 'citation') {
                    claims.push(data as Claim)
                    update({result:{kind:'grounded',claims:[...claims]}})
                }
                if (event === 'answer') {
                    update({result:data as Result})
                    answered = true
                }
            }
            if (!answered) throw new Error('incomplete_stream')
        } catch {
            update({error:c.signal.aborted ? 'Поиск остановлен' : 'Не удалось выполнить поиск — попробуйте ещё раз'})
            setQuery(question)
        } finally { setBusy(false) }
    }

    return <section className="ask-page" aria-label="Спросить OpenLife">
        <div className="ask-thread" ref={thread} role="log" aria-label="Диалог">
            {!turns.length && <div className="ask-start">
                <Wave/>
                <h1>Что хотите вспомнить?</h1>
                <p>Поиск по репликам, которые вы подтвердили для памяти</p>
                <div className="ask-examples">{examples.map(text =>
                    <button key={text} onClick={() => {setQuery(text); field.current?.focus()}}>{text}</button>)}</div>
            </div>}
            {turns.map((turn,i) => <div key={i} className="ask-turn">
                <div className="ask-user" title={turn.period}>{turn.question}</div>
                <Reply turn={turn}/>
            </div>)}
        </div>
        <form onSubmit={e => { e.preventDefault(); void ask() }}>
            <textarea aria-label="Вопрос по разговорам" placeholder="Спросите OpenLife" ref={field}
                maxLength={500} rows={1} value={query} readOnly={busy} onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        void ask()
                    }
                }}/>
            <div className="ask-tools">
                <select aria-label="Период поиска" value={period} disabled={busy} onChange={e => setPeriod(e.target.value)}>
                    {Object.entries(periods).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <div className="ask-picker" ref={picker}>
                    <button type="button" aria-expanded={open} aria-label={`Модель: ${model || 'Без AI'}`}
                        disabled={busy} onClick={() => setOpen(!open)}>
                        <span>{model || 'Без AI'}</span><ChevronDown size={14}/>
                    </button>
                    {open && <div className="ask-options" role="group" aria-label="Выбор модели">
                        {['', ...config?.models ?? []].map(id =>
                            <button key={id} type="button" disabled={!!id && !config?.allowed}
                                aria-pressed={model === id} onClick={() => {setModel(id); setOpen(false)}}>
                                <span>{id || 'Без AI'}{!id && <small>Поиск на сервере OpenLife</small>}</span>
                                {model === id && <Check size={16}/>}
                            </button>)}
                        {!config ? <small>Не удалось загрузить список моделей</small>
                            : !config.models?.length ? <small>AI-модели не подключены</small>
                            : !config.allowed && <small>Разрешите передачу данных в <a href="/app/settings">настройках</a> → Использование</small>}
                    </div>}
                </div>
                <button className="ask-send" aria-label={busy ? 'Остановить поиск' : 'Задать вопрос'}
                    disabled={!busy && !query.trim()} type={busy ? 'button' : 'submit'}
                    onClick={() => { if (busy) request.current?.abort() }}>
                    {busy ? <Square size={15}/> : <ArrowUp size={21}/>}
                </button>
            </div>
        </form>
        {model && <small>Вопрос и фрагменты получит модель {model}</small>}
        {!model && !turns.length && <small>В <a href="/app/conversations">расшифровке</a> нажмите «Подтвердить для памяти»</small>}
    </section>
}
