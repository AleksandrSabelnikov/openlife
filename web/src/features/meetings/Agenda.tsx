import {useEffect,useState} from 'react'
import {CalendarDays, X} from 'lucide-react'
import {fmtClock,v2} from '../../api'

type Draft={title:string;starts:string;connection?:string}
const labels={goal:'Цель',habit:'Привычка',preference:'Предпочтение',task:'Задача',decision:'Решение',change:'Возможное изменение',question:'Вопрос',promise:'Обещание',related:'По теме'}
type Point={kind:keyof typeof labels;text:string;recording_id?:string;start?:number;assignee?:string}
export type Appointment=Draft & {id:string;link?:{id:string;kind:string;name:string};brief?:Point[]}
const format=(stamp:string)=>new Date(stamp).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})

export function Schedule({items,remove}:{items:Appointment[];remove?:(id:string)=>void}){
    const selected=new URLSearchParams(location.search).get('event')
    useEffect(()=>{
        if(selected && items.some(e=>e.id===selected))
            document.getElementById(`meeting-${selected}`)?.scrollIntoView({block:'center'})
    },[items,selected])
    return <>{items.map((e,index)=><div key={e.id} id={`meeting-${e.id}`} className={selected===e.id?'meeting-selected':undefined}><div className="agenda-row">
        <time dateTime={e.starts}>{format(e.starts)}</time>
        <div>{e.title}{e.link && <a href={`/app/${e.link.kind}?key=${e.link.id}`}>Подготовиться · {e.link.name}</a>}</div>
        {remove && <button aria-label={`Удалить встречу ${e.title}`} onClick={()=>remove(e.id)}><X size={15}/></button>}
    </div>
        {!!e.brief?.length && <details className="meeting-brief" open={selected?selected===e.id:index===0}>
            <summary>К встрече · {e.brief.length}</summary>
            {e.brief.map((p,i)=><a key={i} href={p.recording_id
                ? `/app/conversations/${p.recording_id}?tab=transcript&t=${p.start}`:'/app/settings/memory'}>
                <small>{labels[p.kind]}{p.assignee && ` · ${p.assignee}`}{p.start!=null && ` · ${fmtClock(p.start)}`}</small>
                {p.text}
            </a>)}
        </details>}
    </div>)}</>
}

export function Agenda({token,connection}:{token:string;connection?:string}){
    const [items,setItems]=useState<Appointment[]>([])
    const [preview,setPreview]=useState<Draft[]>([])
    const [note,setNote]=useState('')
    const [busy,setBusy]=useState(false)
    const [open,setOpen]=useState(location.search.includes('calendar=1'))
    useEffect(()=>{
        if(!open || connection) return
        const c=new AbortController()
        void v2<Appointment[]>(token,'/calendar',{signal:c.signal}).then(setItems).catch(()=>{if(!c.signal.aborted)setNote('Не удалось открыть календарь')})
        return ()=>c.abort()
    },[token,open,connection])
    async function importFile(file:File){
        setPreview([])
        if(file.size>2_000_000){setNote('Выберите файл до 2 МБ');return}
        try{
            const {readCalendar}=await import('./calendar')
            const {events,skipped}=readCalendar(await file.text())
            setPreview(events)
            setNote(events.length?`Проверьте встречи перед добавлением · Пропущено: ${skipped}`:'Нет разовых встреч со временем на ближайший год')
        }catch{setNote('Не удалось прочитать файл календаря')}
    }
    async function save(events:Draft[]){
        setBusy(true)
        try{
            setItems(await v2<Appointment[]>(token,'/calendar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({events})}))
            setPreview([])
            setNote('Сохранено в «Мой день»')
        } catch {setNote('Проверьте дату в пределах ближайшего года и разрешение на обработку данных')}
        finally{setBusy(false)}
    }
    async function remove(id:string){
        try{
            await v2(token,`/calendar/${id}`,{method:'DELETE'})
            setItems(rows=>rows.filter(r=>r.id!==id))
        }catch{setNote('Не удалось удалить встречу')}
    }
    return <details className="agenda" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
        <summary><CalendarDays size={16}/>{connection?'Назначить встречу':'Календарь встреч'}</summary>
        {open && <>
            <p>OpenLife напомнит за 10 минут в кабинете</p>
            <form onSubmit={e=>{
                e.preventDefault()
                const form=e.currentTarget, data=new FormData(form)
                void save([{title:String(data.get('title')),starts:new Date(String(data.get('starts'))).toISOString(),connection}])
            }}>
                <input required name="title" placeholder="Название встречи" aria-label="Название встречи" maxLength={200}/>
                <input required name="starts" type="datetime-local" aria-label="Начало встречи"/>
                <button disabled={busy} className="solid">Добавить</button>
            </form>
            {!connection && <>
                <label className="agenda-import">Импорт .ics · Разовые встречи на год
                    <input aria-label="Импорт .ics" type="file" accept=".ics,text/calendar" onChange={e=>{const f=e.target.files?.[0];if(f)void importFile(f);e.target.value=''}}/>
                </label>
                {!!preview.length && <div>
                    <p>В OpenLife попадут только названия и время</p>
                    {preview.map((e,i)=><div key={i}>{format(e.starts)} · {e.title}</div>)}
                    <button disabled={busy} onClick={()=>void save(preview)}>Добавить встречи ({preview.length})</button>
                    <button onClick={()=>{setPreview([]);setNote('')}}>Отмена</button>
                </div>}
                <Schedule items={items} remove={remove}/>
            </>}
            {note && <p role="status">{note}</p>}
        </>}
    </details>
}
