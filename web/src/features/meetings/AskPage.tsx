import {memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import {ArrowUp, AudioLines, CalendarDays, Check, ChevronDown, ListChecks, Square} from 'lucide-react'
import {greeting} from './Briefing'
import {chatEvents, fmtClock, v2, type Conversation, type Source} from '../../api'
import {promisesOverview} from './commitments'
import {asksForPlan,todayPlan} from './todayPlan'
import {ChatHistory,type Entry} from './ChatHistory'
import {Listen,VoiceQuestion} from './VoiceQuestion'
import {HandsFree} from './HandsFree'
import './ask.css'

const stages = {decision:'Договорённость', move:'Перенос', confirmation:'Подтверждение',
    proposal:'Предложение', question:'Вопрос', mention:'Упоминание', cancel:'Отмена'}
type Claim = {text: string; source: Source; title?: string; recorded_at?: string; stage?:keyof typeof stages}
type Result = {kind:'grounded'|'general'|'insufficient'|'unavailable'; claims:Claim[]; reason?:string; answer?:string}
type Overview = {message:string; links?:{href:string; label:string}[]; speech?:string}
type Turn = {question:string; period:string; model?:string; result?:Result; overview?:Overview; error?:string}
type ChatConfig = {allowed:boolean; models:string[]; local_ai?:boolean}
const examples = ['Что мне сегодня нужно сделать?', 'Что я обещал сделать на этой неделе?', 'Как менялся срок запуска за последние три встречи?']

function suggestions(claims:Claim[]){
    const text=claims.map(c=>c.text).join(' ')
    return [
        /отправ|переда|достав|пришл/iu.test(text)?'А куда именно?':'А кто отвечает?',
        /перенес|решили|договорил/iu.test(text)?'А что изменилось?':'А к какому сроку?',
    ]
}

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

function StreamedReply({claims = [], message, links}: {claims?:Claim[]; message?:string; links?:Overview['links']}) {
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
        {links?.map(({href,label},i) => <a className="ask-link" key={`${href}-${i}`} href={href}><Words text={label}/></a>)}
        {claims.map(({text,source,title,recorded_at,stage},i) =>
        <a className={stage?'ask-quote ask-step':'ask-quote'} key={`${source.segment_id}-${i}`}
            href={`/app/conversations/${source.recording_id}?tab=transcript&t=${source.start}`}>
            {stage && <strong><Words text={stages[stage]}/></strong>}
            <span><Words text={`«${text}»`}/></span>
            <small><AudioLines size={15}/>{fmtClock(source.start)} · {title || 'Разговор'}
                {recorded_at && ` · ${new Date(recorded_at).toLocaleDateString('ru-RU')}`}</small>
        </a>
        )}</div>
}

const Reply = memo(function Reply({turn,mini}: {turn:Turn; mini:boolean}) {
    const [expanded,setExpanded]=useState(false)
    const {result,error} = turn
    if (turn.overview) return <StreamedReply {...turn.overview}/>
    if (error) return <StreamedReply key="error" message={error}/>
    if (!result) return <div role="status" aria-label="Подбираем ответ"><Wave playing/></div>
    if (result.kind === 'unavailable') return <StreamedReply message={result.reason === 'processing_consent_required'
        ? 'Проверьте разрешения на обработку в настройках' : 'Модель недоступна — попробуйте поиск без AI'}/>
    if (result.kind === 'insufficient') return <StreamedReply message="Не нашёл ответа в вашей памяти. Попробуйте назвать тему или подтвердите свои реплики в расшифровке" links={[{href:'/app/conversations', label:'Открыть разговоры'}]}/>
    const collapsible=mini && result.claims?.length>1
    return <>
        <StreamedReply message={result.answer} claims={collapsible && !expanded?result.claims.slice(0,1):result.claims}/>
        {collapsible && <button className="mini-citations" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
            {expanded?'Свернуть цитаты':`Все цитаты · ${result.claims.length}`}<ChevronDown size={14}/>
        </button>}
    </>
})

function range(period:string) {
    if (period === 'all') return {}
    const [day, unit] = period.split(':')
    const start = day.includes('-') ? new Date(`${day}T00:00`) : new Date()
    start.setHours(0,0,0,0)
    const end = new Date(start)
    end.setDate(end.getDate()+1)
    if (unit === 'week') start.setDate(start.getDate() - (start.getDay()+6)%7)
    if (unit === 'month') start.setDate(1)
    if (!period.includes('-')) start.setDate(start.getDate()-Number(period)+1)
    return {since:start.toISOString(), until:end.toISOString()}
}

const weekdays = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу']

function smallTalk(question:string):Overview | undefined {
    const text = question.toLowerCase().replace(/ё/g,'е').replace(/[?!.,…]+/g,' ').trim().replace(/\s+/g,' ')
    if (/^(?:(?:привет|приветствую|здравствуй(?:те)?|openlife) )?как (?:у (?:тебя|вас) )?(?:дела|ты|вы|настроение|жизнь)(?: сегодня)?$/.test(text)) {
        return {message:'Всё хорошо, спасибо! А у вас как дела?'}
    }
    if (/^(?:привет|приветствую|здравствуй(?:те)?|доброе утро|добрый (?:день|вечер))(?: openlife)?$/.test(text)) {
        return {message:'Привет! Чем могу помочь?'}
    }
    if (/^(?:спасибо(?: большое)?|большое спасибо|благодарю)(?: тебя| вас)?$/.test(text)) return {message:'Пожалуйста!'}
    if (/^(?:пока|до встречи|до свидания)$/.test(text)) return {message:'До встречи!'}
    if (/^(?:кто ты|что ты умеешь|как тебя зовут)$/.test(text)) {
        return {message:'Я OpenLife. Помогу вспомнить договорённости, найти обещания и сравнить решения на разных встречах'}
    }
}

// Only route whole overview requests here. Topic questions still require verified quotes.
async function overview(token:string, question:string, period:string, signal:AbortSignal): Promise<Overview | undefined> {
    const text = question.toLowerCase().replace(/ё/g,'е').replace(/[?!.,…]+/g,' ').trim().replace(/\s+/g,' ')
    if (asksForPlan(text)) {
        const {since,until} = range(period)
        const now = new Date().toISOString()
        if ((since && since > now) || (until && until <= now)) return {message:'Сегодня не входит в выбранный период'}
        const plan = await todayPlan(token,signal)
        return {...plan,speech:[plan.message,...(plan.links || []).map(link=>link.label)].join('. ')}
    }
    const promises = await promisesOverview(token,text,range(period),signal)
    if (promises) return promises
    const recent = /^(?:(?:так|привет) )?(?:(?:друже|друг|openlife) )?что (?:у нас |у меня )?нового$/.test(text)
    const match = /^(?:что было|что обсуждали|что мы обсуждали|какие были встречи|что нового) (?:в |во )?(?:прошлую |прошлый |прошлое )?([а-я]+)$/.exec(text)
    const when = match?.[1] ?? ''
    const weekday = weekdays.indexOf(when)
    if (!recent && weekday < 0 && !['сегодня','вчера','позавчера'].includes(when)) return

    const bounds = range(period)
    const date = new Date()
    if (weekday >= 0) {
        const days = (date.getDay() - weekday + 7) % 7
        date.setDate(date.getDate() - (days || (text.includes(' прошл') ? 7 : 0)))
    } else if (when === 'вчера' || when === 'позавчера') {
        date.setDate(date.getDate() - (when === 'вчера' ? 1 : 2))
    }
    const day = date.toLocaleDateString('sv-SE')
    const label = date.toLocaleDateString('ru-RU',{day:'numeric', month:'long'})
    if (!recent && bounds.since && (date < new Date(bounds.since) || date >= new Date(bounds.until))) {
        return {message:`${label} не входит в выбранный период — расширьте его и повторите вопрос`}
    }
    let rows: Conversation[]
    let summary = 'Последние записи за выбранный период'
    if (recent) {
        const params = new URLSearchParams({limit:'3'})
        if (bounds.since) {
            params.set('since',bounds.since)
            params.set('until',bounds.until)
        }
        rows = await v2<Conversation[]>(token,`/conversations?${params}`,{signal})
    } else {
        const params = new URLSearchParams({date:day,tz:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'})
        const feed = await v2<{conversations:Conversation[]; stats:{tasks_confirmed:number}}>(token,`/day?${params}`,{signal})
        rows = feed.conversations
        summary = `${label} · Записей: ${rows.length}`
        if (feed.stats.tasks_confirmed) summary += ` · Подтверждённых задач: ${feed.stats.tasks_confirmed}`
    }
    if (!rows.length) return {
        message:recent ? (period === 'all' ? 'Пока нет записей. Запишите разговор или загрузите аудио, и я смогу показать, что нового' : 'За выбранный период записей нет')
            : `За ${label} нет записей. Если у вас сохранилось аудио, его можно загрузить`,
        links:[{href:'/app/upload',label:'Загрузить аудио'}],
    }
    const links = rows.slice(0,3).map(row => ({
        href:`/app/conversations/${row.id}`,
        label:`${new Date(row.recorded_at).toLocaleString('ru-RU',recent ? {day:'numeric',month:'short'} : {hour:'2-digit',minute:'2-digit'})} · ${row.title || 'Разговор'}`,
    }))
    if (!recent) links.push({href:`/app/day?date=${day}&view=digest`,label:'Открыть итоги дня'})
    return {message:summary,links}
}

export default function AskPage({token,draft,name,miniBack,voiceEnabled}: {
    token:string; draft:string; name?:string|null; miniBack?:ReactNode; voiceEnabled:boolean
}) {
    const params = new URLSearchParams(miniBack ? '' : location.search)
    const raw = params.get('date') ?? ''
    const day = /^\d{4}-\d\d-\d\d$/.test(raw) && new Date(`${raw}T12:00`).toLocaleDateString('sv-SE') === raw ? raw : ''
    const periods:Record<string,string> = {all:'Всё время', '1':'Сегодня', '7':'За 7 дней', '30':'За 30 дней'}
    if (day) periods[day] = new Date(`${day}T12:00`).toLocaleDateString('ru-RU')
    const unit = params.get('period')
    const initial = day && (unit === 'week' || unit === 'month') ? `${day}:${unit}` : day
    if (initial !== day) periods[initial] = `${unit === 'week' ? 'С начала недели' : 'С начала месяца'} по ${periods[day]}`
    const [period, setPeriod] = useState(initial || 'all')
    const [saved,setSaved]=useState<Entry['context']>()
    const [connection,setConnection]=useState(params.get('connection')||'')
    const [chatId,setChatId]=useState<string>(()=>crypto.randomUUID())
    const [manual,setDictating]=useState(false)
    const [handsFree,setHandsFree]=useState(false)
    const [visible,setVisible]=useState(!document.hidden)
    const voice=voiceEnabled && visible
    useEffect(()=>{
        const sync=()=>setVisible(!document.hidden)
        const hide=()=>setVisible(false)
        document.addEventListener('visibilitychange',sync)
        window.addEventListener('openlife:hide',hide)
        window.addEventListener('focus',sync)
        return ()=>{
            document.removeEventListener('visibilitychange',sync)
            window.removeEventListener('openlife:hide',hide)
            window.removeEventListener('focus',sync)
        }
    },[])
    useEffect(()=>{
        if (!voice) {setHandsFree(false);setDictating(false)}
    },[voice])
    const dictating=manual||handsFree
    if(saved?.since || saved?.until) periods.saved='Период диалога'
    const [query, setQuery] = useState(draft)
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
    }, [turns.length,chatId])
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
                e.preventDefault()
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

    function resume(history:Entry[]) {
        const last=history.at(-1)
        const scope=last?.context
        setSaved(scope)
        setConnection(scope?.connection || '')
        setChatId(last?.thread_id || crypto.randomUUID())
        setPeriod(scope?.since || scope?.until ? 'saved':'all')
        setModel('')
        setQuery('')
        setTurns(history.map(e=>({question:e.question,period:e.context?.since===scope?.since && e.context?.until===scope?.until
            ? (scope?.since || scope?.until ? 'Период диалога':periods.all) : 'Другой период',
            model:e.context?.model || '',result:{kind:e.kind,claims:e.claims,answer:e.context?.answer}})))
        field.current?.focus()
    }
    async function ask(spoken?:string) {
        const question = spoken || query.trim()
        if (!question || busy || (dictating && !spoken)) return
        const c = new AbortController()
        request.current = c
        setBusy(true)
        const turn = {question, period:periods[period], model}
        setTurns(prev => [...prev, turn])
        setQuery('')
        field.current?.focus({preventScroll:true})
        const update = (data:Partial<Turn>) => setTurns(prev => [...prev.slice(0,-1), {...turn,...data}])
        try {
            const local = smallTalk(question) ?? (connection || saved?.recording_id || period==='saved' ? undefined : await overview(token, question, period, c.signal))
            if (local) {
                update({overview:local})
                return local.speech || local.message
            }
            const previous = turns.at(-1)
            const followUp = /^(а |и |тогда |когда именно|кто именно|что ещё|подробнее|уточни)|(?:^|\s)(?:это|этого)(?:$|[\s?,.!])/iu.test(question)
            const context:string[]=[]
            if(followUp && previous){
                for(const t of [...turns].reverse()){
                    if(t.period!==turn.period || t.model!==model || t.result?.kind!=='grounded') break
                    if(!context.length) context.push(t.question)
                    else if(!/^(а |и |тогда |подробнее|уточни)/iu.test(t.question)){
                        context.unshift(t.question)
                        break
                    }
                }
            }
            const bounds = period==='saved' ? {since:saved?.since,until:saved?.until} : range(period)
            const relative = question.toLowerCase().match(/(?:^|\s)(позавчера|вчера|сегодня)(?=$|[\s?,.!])/u)
            if (relative) {
                const d = new Date()
                d.setDate(d.getDate() - ['сегодня','вчера','позавчера'].indexOf(relative[1]))
                const requested = range(d.toLocaleDateString('sv-SE'))
                if (bounds.since && (requested.since! < bounds.since || requested.until! > bounds.until!)) {
                    update({overview:{message:'Эта дата вне выбранного периода',links:[]}})
                    return
                }
                Object.assign(bounds, requested)
            }
            const body = {query:question, thread_id:chatId,connection:connection||undefined,recording_id:saved?.recording_id,
                mode:model ? 'llm' : 'extractive', model:model || undefined, limit:8,
                ...(context.length ? {previous_questions:context} : {}), ...bounds}
            const claims: Claim[] = []
            let answered = false
            let speech=''
            for await (const {event,data} of chatEvents(token,body,c.signal)) {
                if (event === 'error') throw new Error('chat_error')
                if (event === 'citation') {
                    claims.push(data as Claim)
                    if (!model && !claims[0].stage) update({result:{kind:'grounded',claims:[...claims]}})
                }
                if (event === 'answer') {
                    const result=data as Result
                    update({result})
                    speech=result.answer || result.claims?.map(c=>c.text).join(' ') || 'Нет подтверждённого ответа'
                    answered = true
                }
            }
            if (!answered) throw new Error('incomplete_stream')
            return speech
        } catch {
            update({error:c.signal.aborted ? 'Поиск остановлен' : 'Не удалось выполнить поиск — попробуйте ещё раз'})
            if(!spoken)setQuery(question)
        } finally { setBusy(false) }
    }

    const mini=!!miniBack
    const welcome=mini && name?.trim() ? greeting(new Date().getHours(),name) : 'Что хотите вспомнить?'
    return <section className="ask-page" aria-label="Спросить OpenLife" data-speaking={mini && handsFree}>
        <div className="ask-head">
            {miniBack}
            <button disabled={busy||dictating} onClick={()=>resume([])}>Новый чат</button>
            {voice && <HandsFree mini={mini} token={token} disabled={busy||manual||!!query.trim()} model={model} ask={ask}
                onActive={value=>{setHandsFree(value);setOpen(false)}} cancel={()=>request.current?.abort()}/>}
            {(connection || saved?.recording_id) && <small>Выбранные разговоры</small>}
            <ChatHistory mini={mini} token={token} busy={busy||dictating} onResume={resume} onSelect={text => {setQuery(text); field.current?.focus()}}/>
        </div>
        <div className="ask-thread" ref={thread} role="log" aria-label="Диалог">
            {!turns.length && <div className="ask-start">
                <Wave playing={handsFree}/>
                <h1>{mini && handsFree?'Задайте вопрос вслух':welcome}</h1>
                <p>{mini && handsFree?'Сделайте паузу в конце вопроса, чтобы я мог ответить':'Поиск по репликам, которые вы подтвердили для памяти'}</p>
                {mini ? <div className="ask-examples mini-shortcuts">
                    <button disabled={dictating||!!query.trim()} onClick={()=>void ask('Что у меня сегодня?')}><CalendarDays size={16}/>План на сегодня</button>
                    <button disabled={dictating||!!query.trim()} onClick={()=>void ask('Мои обещания')}><ListChecks size={16}/>Мои обещания</button>
                </div> : <div className="ask-examples">{(connection ? ['О чём договорились?', 'Что перенесли?', 'Какие сроки обсуждали?'] : examples).map(text =>
                    <button key={text} disabled={dictating} onClick={() => {setQuery(text); field.current?.focus()}}>{text}</button>)}</div>}
            </div>}
            {turns.map((turn,i) => <div key={`${chatId}-${i}`} className="ask-turn">
                <div className="ask-user" title={turn.period}>{turn.question}</div>
                <Reply turn={turn} mini={mini}/>
                {!busy && i===turns.length-1 && (turn.overview || turn.result?.kind==='grounded' || turn.result?.kind==='general') && <>
                    {voice && !dictating && <Listen text={turn.overview?.speech || turn.overview?.message || turn.result?.answer || turn.result!.claims.map(c=>c.text).join(' ')}/>}
                    {!!turn.result?.claims.length && <div className="ask-examples follow-ups">
                        {suggestions(turn.result.claims).map(text=><button key={text} disabled={dictating}
                            onClick={()=>{setQuery(text);field.current?.focus()}}>{text}</button>)}
                    </div>}
                </>}
            </div>)}
        </div>
        <form onSubmit={e => { e.preventDefault(); void ask() }}>
            <textarea aria-label="Вопрос по разговорам" placeholder="Спросите OpenLife" ref={field}
                maxLength={500} rows={1} value={query} readOnly={busy||dictating} onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        void ask()
                    }
                }}/>
            <div className="ask-tools">
                <select aria-label="Период поиска" title={periods[period]} value={period} disabled={busy||handsFree} onChange={e => setPeriod(e.target.value)}>
                    {Object.entries(periods).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <div className="ask-picker" ref={picker}>
                    <button type="button" aria-expanded={open} aria-label={model ? `Модель: ${model}` : 'Выбрать модель'}
                        disabled={busy||handsFree} onClick={() => setOpen(!open)}>
                        <span className={model ? undefined : 'ask-model-placeholder'}>{model || 'Выбрать модель'}</span><ChevronDown size={14}/>
                    </button>
                    {open && <div className="ask-options" role="group" aria-label="Выбор модели">
                        {['', ...config?.models ?? []].map(id =>
                            <button key={id} type="button" disabled={!!id && !config?.allowed}
                                aria-pressed={model === id} onClick={() => {setModel(id); setOpen(false)}}>
                                <span>{id || 'Без AI'}{!id ? <small>Поиск в OpenLife</small>
                                    : config?.local_ai && <small>На этом компьютере</small>}</span>
                                {model === id && <Check size={16}/>}
                            </button>)}
                        {!config ? <small>Не удалось загрузить список моделей</small>
                            : !config.models?.length ? <small>AI-модели не подключены</small>
                            : !config.allowed && <small>Разрешите передачу данных в настройках моделей</small>}
                        <a href="/app/settings?section=models">Настроить модели и ключ</a>
                    </div>}
                </div>
                {voice && <VoiceQuestion mini={mini} token={token} locked={busy||handsFree} onBusy={setDictating} onText={text=>{
                    setQuery(old=>`${old} ${text}`.trim().slice(0,500));field.current?.focus()
                }}/>}
                <button className="ask-send" aria-label={busy ? 'Остановить поиск' : 'Задать вопрос'}
                    disabled={dictating || (!busy && !query.trim())} type={busy ? 'button' : 'submit'}
                    onClick={() => { if (busy) request.current?.abort() }}>
                    {busy ? <Square size={15}/> : <ArrowUp size={21}/>}
                </button>
            </div>
        </form>
        {model && <small>{config?.local_ai ? `${model} работает на этом компьютере` : `Вопрос и фрагменты получит модель ${model}`}</small>}
        {!miniBack && !model && !turns.length && <small className="ask-memory"><a href="/app/conversations">В расшифровке нажмите «Подтвердить для памяти»</a></small>}
    </section>
}
