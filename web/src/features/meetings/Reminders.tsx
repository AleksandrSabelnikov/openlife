import {useEffect, useRef, useState} from 'react'
import {motion} from 'motion/react'
import {fmtClock, json, v2} from '../../api'
import {navigate} from '../../router'
import {toast} from '../../toast-store'

type Source = {recording_id:string; start:number; days:number}
type Reminder = {id:string; text:string} & (
    {kind:'goal'} | ({kind:'promise'|'task'} & Source)
)

function days(n:number) {
    const last=n%10
    const unit=n%100>=11 && n%100<=14?'дней':last===1?'день':last>=2 && last<=4?'дня':'дней'
    return `${n} ${unit}`
}

function label(row:Reminder) {
    if(row.kind==='goal')return 'Пора пересмотреть цель'
    if(row.kind==='promise')return `Обещание · ${days(row.days)} назад`
    if(row.days<0)return `Просрочено на ${days(-row.days)}`
    return row.days===0?'Срок сегодня':'Срок завтра'
}

function zone() {
    return new URLSearchParams({tz:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'})
}

export function useReminders(token:string,open:boolean) {
    const [rows,setRows]=useState<Reminder[]>([])
    const [busy,setBusy]=useState(false)
    const current=useRef<AbortController|null>(null)
    const saving=useRef(false)
    const initialized=useRef(false)
    useEffect(()=>{
        async function load(){
            if(document.hidden || saving.current)return
            current.current?.abort()
            const c=current.current=new AbortController()
            try{
                const items=await v2<Reminder[]>(token,`/reminders?${zone()}`,{signal:c.signal})
                if(!c.signal.aborted){
                    initialized.current=true
                    setRows(Array.isArray(items)?items:[])
                }
            }catch{if(!c.signal.aborted)setRows([])}
        }
        if(open || !initialized.current)void load()
        const timer=window.setInterval(load,300000)
        document.addEventListener('visibilitychange',load)
        return ()=>{
            current.current?.abort()
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange',load)
        }
    },[token,open])

    async function snooze({id,kind}:Reminder,days:1|7){
        if(saving.current)return
        saving.current=true
        current.current?.abort()
        setBusy(true)
        try{
            const items=await v2<Reminder[]>(token,`/reminders/snooze?${zone()}`,json('POST',{id,kind,days}))
            setRows(items)
            toast(days===1?'Напомним завтра':'Напомним через неделю')
        }catch(e){
            toast(e instanceof Error && e.message==='reminder_changed'
                ?'Напоминание уже изменилось':'Не удалось отложить напоминание',{kind:'error'})
            if(e instanceof Error && e.message==='reminder_changed')setRows(old=>old.filter(row=>row.kind!==kind || row.id!==id))
        }finally{saving.current=false;setBusy(false)}
    }
    return {rows,busy,snooze}
}

export function ReminderList({state,close}:{state:ReturnType<typeof useReminders>;close:()=>void}) {
    if(!state.rows.length)return null
    return <>
        <header>НАПОМИНАНИЯ</header>
        {state.rows.map(row=><motion.div key={`${row.kind}:${row.id}`} className="bell-reminder"
            layout="position" layoutDependency={state.rows.length} transition={{duration:.2,ease:'easeOut'}}>
            <button role="menuitem" className="pop-item" onClick={()=>{
                close()
                navigate(row.kind==='goal'?`/app/settings/memory?goal=${row.id}`:
                    `/app/conversations/${row.recording_id}?tab=transcript&t=${row.start}`)
            }}>
                <span><small>{label(row)}{row.kind!=='goal' && ` · ${fmtClock(row.start)}`}</small>
                    <span>{row.text}</span></span>
            </button>
            <div role="group" aria-label="Отложить напоминание">
                <button role="menuitem" disabled={state.busy} onClick={()=>void state.snooze(row,1)}>До завтра</button>
                <button role="menuitem" disabled={state.busy} onClick={()=>void state.snooze(row,7)}>На неделю</button>
            </div>
        </motion.div>)}
    </>
}
