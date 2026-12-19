import {useEffect,useRef,useState} from 'react'
import {Fingerprint,LockKeyhole,Square} from 'lucide-react'
import {fmtClock,json,v2} from '../../api'
import {recorder} from '../../recorder'
import {desktop} from './bridge'
import './lock.css'

const endpoint='/desktop/lock'
const eventName='openlife:lock'
type Status={locked:boolean;minutes:number;available:boolean;biometric:boolean}
const message=(error:unknown)=> {
    switch(error instanceof Error && error.message){
        case 'invalid_credentials':return 'Неверный пароль'
        case 'unlock_rate_limited':return 'Повторите попытку через 30 секунд'
        case 'touch_unavailable':return 'Touch ID не подтвердил доступ · Используйте пароль'
        default:return 'Не удалось проверить доступ · Повторите попытку'
    }
}

export function LockButton(){
    return <button className="icon-btn" title="Заблокировать OpenLife" aria-label="Заблокировать OpenLife"
        onClick={()=>window.dispatchEvent(new Event(eventName))}><LockKeyhole size={17}/></button>
}

export function useDesktopLock(token:string){
    const [access,setAccess]=useState<{token:string;status?:Status;failed?:boolean}>()
    const [retry,setRetry]=useState(0)
    const pending=useRef(false)
    const current=access?.token===token?access:undefined
    const blocked=!!(desktop && token && current?.status?.locked!==false)
    useEffect(()=>{
        if(!desktop || !token){pending.current=false;setAccess(undefined);return}
        let changed=false
        let disposed=false
        let check:AbortController|undefined
        async function sync(lock=false){
            if(pending.current && !lock)return
            check?.abort()
            const c=new AbortController()
            check=c
            if(lock){
                pending.current=true
                setAccess({token})
            }
            const active=changed&&!lock
            changed=false
            try{
                const status=await v2<Status>(token,active?endpoint+'/activity':endpoint,{method:lock||active?'POST':'GET',signal:c.signal})
                if(c.signal.aborted || disposed)return
                if(typeof status.locked!=='boolean'||(lock&&!status.locked))throw Error()
                pending.current=false
                setAccess(prev=>prev?.token===token && prev.status?.locked===status.locked &&
                    prev.status.biometric===status.biometric && prev.status.minutes===status.minutes ? prev : {token,status})
            }catch{
                if(!c.signal.aborted&&!disposed)setAccess({token,failed:true})
            }finally{if(check===c)check=undefined}
        }
        const lock=()=>void sync(true)
        const refresh=()=>void sync()
        const activity=()=>{changed=true}
        const keys=['keydown','pointerdown','wheel','pointermove']
        for(const key of keys)window.addEventListener(key,activity,{passive:true})
        window.addEventListener(eventName,lock)
        window.addEventListener('focus',refresh)
        window.addEventListener('openlife:access-denied',refresh)
        const timer=window.setInterval(()=>{if(!check)refresh()},3000)
        void sync(pending.current)
        return ()=>{
            disposed=true
            check?.abort()
            clearInterval(timer)
            for(const key of keys)window.removeEventListener(key,activity)
            window.removeEventListener(eventName,lock)
            window.removeEventListener('focus',refresh)
            window.removeEventListener('openlife:access-denied',refresh)
        }
    },[token,retry])
    return {blocked,screen:blocked?<LockScreen key={token} token={token} status={current?.status} failed={current?.failed}
        refresh={()=>setRetry(n=>n+1)}/>:null}
}

function LockScreen({token,status,failed,refresh}:{token:string;status?:Status;failed?:boolean;refresh:()=>void}){
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const [snap,setSnap]=useState(recorder.snapshot)
    const field=useRef<HTMLInputElement>(null)
    useEffect(()=>recorder.subscribe(setSnap),[])
    const live=snap.state==='recording'||snap.state==='paused'
    async function unlock(password?:string){
        if(busy)return
        setBusy(true)
        setError('')
        if(field.current)field.current.value=''
        try{
            await v2(token,endpoint+'/unlock',json('POST',{password}))
            refresh()
        }catch(e){setError(message(e))}
        finally{setBusy(false)}
    }
    return <main className="desktop-lock" aria-label="Защита OpenLife">
        <form onSubmit={e=>{e.preventDefault();if(field.current?.value)void unlock(field.current.value)}}>
            <LockKeyhole size={28} strokeWidth={1.6}/>
            <h1>OpenLife</h1>
            {live && <div className="locked-recording">
                <span>{snap.state==='paused'?'На паузе':'Идёт запись'} · {fmtClock(snap.seconds)}</span>
                <button type="button" onClick={()=>recorder.stop()}><Square size={12} fill="currentColor"/>Завершить</button>
            </div>}
            {snap.state==='review'&&<small>Запись остановлена · Разблокируйте для просмотра</small>}
            {failed?<><p>Нет связи с локальным сервисом</p><button type="button" onClick={refresh}>Повторить</button></>:
                status?.locked && <>
                    <label>Пароль аккаунта<input ref={field} autoFocus autoComplete="off" type="password" maxLength={256} disabled={busy} required/></label>
                    <button className="solid" disabled={busy}>Разблокировать</button>
                    {status.biometric && status.available && <button type="button" disabled={busy} onClick={()=>void unlock()}>
                        <Fingerprint size={19}/>Touch ID</button>}
                    {error && <small role="alert">{error}</small>}
                </>}
        </form>
    </main>
}

export function LockSettings({token}:{token:string}){
    const [info,setInfo]=useState<Status>()
    const [busy,setBusy]=useState(false)
    const [note,setNote]=useState('')
    useEffect(()=>{
        const c=new AbortController()
        void v2<Status>(token,endpoint,{signal:c.signal}).then(setInfo).catch(()=>setNote('Не удалось загрузить настройки'))
        return ()=>c.abort()
    },[token])
    async function save(form:HTMLFormElement){
        const data=new FormData(form)
        const password=data.get('password')
        form.querySelector<HTMLInputElement>('input[type=password]')!.value=''
        setBusy(true)
        setNote('')
        try{
            const updated=await v2<Status>(token,endpoint+'/options',json('PUT',{
                minutes:Number(data.get('minutes')),biometric:data.has('biometric'),password,
            }))
            setInfo(updated)
            setNote('Настройки сохранены')
        }catch(e){setNote(message(e))}
        finally{setBusy(false)}
    }
    return <section className="setting lock-settings">
        <h3>Блокировка OpenLife</h3>
        <p className="muted">Блокировка скрывает кабинет и Mini, но не прерывает запись встречи</p>
        {info && <form onSubmit={e=>{e.preventDefault();void save(e.currentTarget)}}>
            <label>Без активности в приложении
                <select name="minutes" defaultValue={info.minutes}>
                    <option value="0">Без таймера</option>
                    {[1,5,15,30].map(n=><option key={n} value={n}>{n} мин</option>)}
                </select>
            </label>
            {(info.available||info.biometric)&&<label><input type="checkbox" name="biometric" defaultChecked={info.biometric}/>Разблокировать через Touch ID</label>}
            <p className="muted">С таймером или Touch ID вход потребуется и после перезапуска. Настройки действуют до выхода из аккаунта</p>
            <input aria-label="Пароль для настройки блокировки" name="password" type="password" maxLength={256} autoComplete="off" placeholder="Пароль аккаунта" required/>
            <button disabled={busy}>Сохранить блокировку</button>
        </form>}
        {note&&<p role="status">{note}</p>}
    </section>
}
