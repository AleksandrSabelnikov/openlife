import {useEffect, useState} from 'react'
import {AudioLines, Power, X} from 'lucide-react'
import {recorder} from '../../recorder'
import {toast} from '../../toast-store'
import {openMini} from './bridge'
import './background.css'

const command = (action:'status'|'enable'|'disable'|'activity'|'notify') =>
    window.__TAURI_INTERNALS__!.invoke('background',{action})
const key = (owner:string) => `openlife.callHints.${owner}`
const changed = 'openlife:call-hints'

export function BackgroundSettings({owner}:{owner:string}) {
    const [launch,setLaunch] = useState<boolean>()
    const [busy,setBusy] = useState(false)
    const [failed,setFailed] = useState(false)
    const [hints,setHints] = useState(()=>localStorage.getItem(key(owner))==='1')
    useEffect(()=>{
        void command('status').then(setLaunch,()=>setFailed(true))
    },[])
    async function toggleLaunch() {
        setBusy(true)
        try {
            const value = await command(launch?'disable':'enable')
            setLaunch(value)
            if (value===launch) throw Error()
        } catch { toast('Не удалось изменить автозапуск',{kind:'error'}) }
        finally { setBusy(false) }
    }
    async function toggleHints() {
        setBusy(true)
        try {
            if (!hints) await command('activity')
            if (hints) localStorage.removeItem(key(owner))
            else localStorage.setItem(key(owner),'1')
            setHints(!hints)
            window.dispatchEvent(new Event(changed))
        } catch { toast('Не удалось проверить активность микрофона на этом компьютере',{kind:'error'}) }
        finally { setBusy(false) }
    }
    return <section className="setting background-settings">
        <h3><Power size={17}/>Фоновая работа</h3>
        <button role="switch" aria-checked={!!launch} disabled={busy || launch===undefined}
            onClick={()=>void toggleLaunch()}>Автозапуск</button>
        <p className="muted">{failed?'Не удалось проверить автозапуск':
            'Запускать OpenLife при входе в систему, не открывая окно'}</p>
        <button role="switch" aria-checked={hints} disabled={busy}
            onClick={()=>void toggleHints()}>Напоминать о записи</button>
        <p className="muted">Предлагать открыть Mini при активности микрофона. Запись начнётся только по нажатию</p>
    </section>
}

export function CallHint({owner}:{owner:string}) {
    const [enabled,setEnabled] = useState(()=>localStorage.getItem(key(owner))==='1')
    const [visible,setVisible] = useState(false)
    useEffect(()=>{
        const sync = ()=>setEnabled(localStorage.getItem(key(owner))==='1')
        window.addEventListener(changed,sync)
        return ()=>window.removeEventListener(changed,sync)
    },[owner])
    useEffect(()=>{
        if (!enabled) return
        let disposed = false
        let timer = 0
        let expiry = 0
        let consecutive = 0
        let notified = false
        const hide = ()=>setVisible(false)
        window.addEventListener('openlife:desktop',hide)
        const unsubscribe = recorder.subscribe(({state})=>{
            if (state!=='idle') {
                notified = true
                consecutive = 0
                setVisible(false)
            }
        })
        async function check() {
            try {
                if (recorder.snapshot.state!=='idle') return
                const active = await command('activity')
                if (disposed || recorder.snapshot.state!=='idle') return
                // Require two consistent samples on both edges to avoid short device probes.
                consecutive = active ? Math.max(0,consecutive)+1 : Math.min(0,consecutive)-1
                if (consecutive<=-2) {
                    notified = false
                    setVisible(false)
                }
                if (consecutive>=2 && !notified) {
                    notified = true
                    setVisible(true)
                    clearTimeout(expiry)
                    expiry = window.setTimeout(()=>setVisible(false),30000)
                    await command('notify')
                }
            } catch { consecutive = 0 }
            finally { if (!disposed) timer = window.setTimeout(check,4000) }
        }
        void check()
        return ()=>{
            disposed=true
            clearTimeout(timer)
            clearTimeout(expiry)
            unsubscribe()
            window.removeEventListener('openlife:desktop',hide)
            setVisible(false)
        }
    },[enabled])
    if (!enabled || !visible) return null
    return <aside className="call-hint" role="status">
        <AudioLines size={18}/>Началась встреча?
        <button onClick={()=>{setVisible(false);openMini()}}>Открыть Mini</button>
        <button aria-label="Скрыть напоминание" onClick={()=>setVisible(false)}><X size={16}/></button>
    </aside>
}
