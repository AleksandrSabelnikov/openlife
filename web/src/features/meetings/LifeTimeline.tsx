import {useEffect,useRef,useState} from 'react'
import {motion,useReducedMotion} from 'motion/react'
import {AudioLines,Bookmark,CalendarDays,CheckCheck,ChevronLeft,ChevronRight,Clock,Flag,ListChecks,Target} from 'lucide-react'
import {fmtClock,v2} from '../../api'
import {navigate} from '../../router'
import {SectionSkeleton} from '../../motion/components'
import {TASK_STATUS} from './taskStatus'

const tracks={
    conversation:['Разговоры',AudioLines], meeting:['Встречи',CalendarDays], decision:['Решения',CheckCheck],
    task:['Задачи',ListChecks], goal:['Цели',Target], moment:['Отметки',Flag], memory:['Память',Bookmark], event:['События',Clock],
} as const
type Track=keyof typeof tracks
type Item={id:string;track:Track;at:string;label:string;status:string|null;recording_id:string|null;segment_id:string|null;start:number|null}
type Page={items:Item[];next:Record<string,string>|null}
const periods={day:'День',week:'Неделя',month:'Месяц'}
const local=(date:Date)=>date.toLocaleDateString('sv-SE')
const short=(date:Date)=>date.toLocaleDateString('ru-RU',{day:'numeric',month:'short'})
const dateOf=(item:Item)=>local(new Date(item.at))

function source(item:Item){
    if(item.track==='goal')return `/app/settings/memory?goal=${item.id}`
    if(item.track==='meeting')return `/app/day?calendar=1&event=${item.id}`
    return `/app/conversations/${item.recording_id}`+(item.start==null?'':`?tab=transcript&t=${item.start}`)
}

export default function LifeTimeline({token}:{token:string}){
    const reduced=useReducedMotion()
    const params=new URLSearchParams(location.search)
    const requested=params.get('period')
    const period=requested==='day'||requested==='month'?requested:'week'
    const raw=params.get('date')||''
    const today=local(new Date())
    const date=/^[1-9]\d{3}-\d\d-\d\d$/.test(raw) && local(new Date(`${raw}T12:00`))===raw?raw:today
    const first=new Date(`${date}T00:00`)
    if(period==='week')first.setDate(first.getDate()-(first.getDay()+6)%7)
    if(period==='month')first.setDate(1)
    function shift(step:number){
        const d=new Date(first)
        if(period==='month')d.setMonth(d.getMonth()+step)
        else d.setDate(d.getDate()+step*(period==='week'?7:1))
        return d
    }
    const end=shift(1)
    const last=new Date(+end-1)
    const track=params.get('track')||''
    const filter=Object.hasOwn(tracks,track)?track:''
    const range=new URLSearchParams({since:first.toISOString(),until:end.toISOString()})
    if(filter)range.set('track',filter)
    const url='/life/timeline?'+range
    function go(changes:Record<string,string>){
        navigate('/app/timeline?'+new URLSearchParams({period,date,track:filter,...changes}))
    }
    return <section className="life-feed">
        <div className="page-intro"><span className="kicker">СОБЫТИЯ</span><h1>Хронология</h1>
            <p className="muted">От разговоров и решений до встреч и личных целей</p></div>
        <div className="life-controls">
            <div role="group" aria-label="Период">{Object.entries(periods).map(([id,title])=>
                <button key={id} aria-pressed={id===period} onClick={()=>go({period:id})}>
                    {id===period && <motion.span className="life-pill" aria-hidden="true" layoutId="life-period" initial={false}
                        transition={reduced?{duration:0}:{type:'spring',stiffness:480,damping:39}}/>}
                    <span className="life-period-label">{title}</span>
                </button>)}</div>
            <select aria-label="Тип события" value={filter} onChange={e=>go({track:e.target.value})}>
                <option value="">Все события</option>
                {Object.entries(tracks).map(([id,[label]])=><option key={id} value={id}>{label}</option>)}
            </select>
            <button onClick={()=>go({date:today})}>Сегодня</button>
        </div>
        <div className="life-range">
            <button aria-label="Предыдущий период" onClick={()=>go({date:local(shift(-1))})}><ChevronLeft size={17}/></button>
            <label>{period==='month'?first.toLocaleDateString('ru-RU',{month:'long',year:'numeric'}):
                `${short(first)}${period==='week'?' — '+short(last):''} ${last.getFullYear()}`}
                <input type="date" aria-label="Дата хронологии" value={date} onChange={e=>{if(e.target.value)go({date:e.target.value})}}
                    onClick={e=>e.currentTarget.showPicker?.()}/>
            </label>
            <button aria-label="Следующий период" onClick={()=>go({date:local(end)})}><ChevronRight size={17}/></button>
        </div>
        <TimelineEntries key={url} token={token} url={url} today={today}/>
    </section>
}

function TimelineEntries({token,url,today}:{token:string;url:string;today:string}){
    const [page,setPage]=useState<Page>()
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState(false)
    const controller=useRef<AbortController|null>(null)
    async function load(cursor?:Page['next']){
        controller.current?.abort()
        const c=controller.current=new AbortController()
        setBusy(true);setError(false)
        try{
            const next=await v2<Page>(token,url+(cursor?'&'+new URLSearchParams(cursor):''),{signal:c.signal})
            if(!c.signal.aborted)setPage(old=>cursor && old?{...next,items:[...old.items,...next.items]}:next)
        }catch{if(!c.signal.aborted)setError(true)}
        finally{if(!c.signal.aborted)setBusy(false)}
    }
    useEffect(()=>{void load();return ()=>controller.current?.abort()},[token,url])
    const sameSource=(item:Item)=>`${item.segment_id}:${item.label.trim()}`
    const specific=new Set(page?.items.filter(item=>item.segment_id && item.track!=='memory').map(sameSource))
    const entries=page?.items.filter(item=>item.track!=='memory'||!specific.has(sameSource(item))) ?? []
    if(!page && !error)return <SectionSkeleton layout="day" count={5}/>
    return <div className="life-results">
        {page && !page.items.length && <p className="muted">За этот период событий нет · Выберите другую дату или фильтр</p>}
        {entries.map((item,i)=>{
            const [label,Symbol]=tracks[item.track]
            const day=dateOf(item), at=new Date(item.at)
            const state=item.track==='task' && item.status?TASK_STATUS[item.status]:item.track==='decision' && item.status==='negated'?'Отрицание':''
            return <div key={`${item.track}:${item.id}`}>
                {(!i || day!==dateOf(entries[i-1])) && <h2>{day===today?'Сегодня':at.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'})}</h2>}
                <a className="life-entry" href={source(item)}>
                    <time dateTime={item.at}>{at.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</time>
                    <span className="life-icon"><Symbol size={16}/></span>
                    <span><small>{label}{state && ` · ${state}`}{item.start!=null && ` · ${fmtClock(item.start)}`}</small>
                        <span>{item.label}</span></span>
                    <ChevronRight size={16}/>
                </a>
            </div>
        })}
        {error && <p role="alert">Не удалось загрузить события <button onClick={()=>void load(page?.next)}>Повторить</button></p>}
        {page?.next && !error && <button disabled={busy} onClick={()=>void load(page.next)}>{busy?'Загружаем…':'Показать ещё'}</button>}
    </div>
}
