import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,AudioLines,ChevronDown,AppWindow,Mic,Minus,Pause,Play,Settings2,Square} from 'lucide-react'
import AskPage from '../meetings/AskPage'
import {fmtClock,v2,type Conversation} from '../../api'
import {recorder} from '../../recorder'
import {navigate} from '../../router'
import {createVoiceWave,type VoiceWave} from '../../motion/voice-wave'
import {ProcessingPrefs} from '../meetings/ProcessingPrefs'
import {desktopMode} from './bridge'
import {SystemAudio} from './SystemAudio'
import {LockButton} from './Lock'
import './mini.css'

export default function Mini({token,name,expand}:{token:string;name?:string|null;expand:()=>Promise<boolean>}) {
    const [snap,setSnap] = useState(recorder.snapshot)
    const [permitted,setPermitted] = useState(false)
    const [starting,setStarting] = useState(false)
    const [devices,setDevices] = useState<MediaDeviceInfo[]>([])
    const [device,setDevice] = useState('')
    const [recent,setRecent] = useState<Conversation[]>()
    const [failed,setFailed] = useState(false)
    const [chat,setChat] = useState<'unopened'|'open'|'hidden'>('unopened')
    const assistant = useRef<HTMLElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const wave = useRef<VoiceWave|null>(null)
    const {state} = snap
    const live = state==='recording' || state==='paused'
    const idle = state==='idle'
    const time = idle ? 0 : Math.floor(snap.seconds)
    const clock = [Math.floor(time/3600),Math.floor(time/60)%60,time%60].map(n=>String(n).padStart(2,'0')).join(':')

    useEffect(()=>{
        recorder.restorePending()
        const unsubscribe=recorder.subscribe(setSnap)
        const signal=createVoiceWave(canvas.current!)
        wave.current=signal
        return ()=>{unsubscribe();signal.destroy()}
    },[])
    useEffect(()=>{
        if (state==='review') setChat(current=>current==='open'?'hidden':current)
    },[state])
    useEffect(()=>{
        if (chat==='open') assistant.current?.querySelector('textarea')?.focus()
        if (chat==='hidden') {
            assistant.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close()
            trigger.current?.focus({preventScroll:true})
        }
        const escape=(event:KeyboardEvent)=>{
            if (event.key!=='Escape' || event.defaultPrevented || event.isComposing || assistant.current?.querySelector('dialog[open]')) return
            if (chat==='open') setChat('hidden')
            else void desktopMode('hide')
        }
        window.addEventListener('keydown',escape)
        return ()=>window.removeEventListener('keydown',escape)
    },[chat])
    useEffect(()=>{
        wave.current?.setMode(state==='review'?'completed':state)
        if (idle) void recorder.devices().then(rows=>setDevices(rows.filter(row=>row.kind==='audioinput' && row.deviceId)))
    },[state,idle])
    useEffect(()=>{
        const controller=new AbortController()
        const signal=controller.signal
        function refresh(){
            void v2<Conversation[]>(token,'/conversations?limit=2',{signal}).then(rows=>{
                if (!signal.aborted) {setRecent(rows);setFailed(false)}
            }).catch(()=>{if(!signal.aborted)setFailed(true)})
        }
        refresh()
        window.addEventListener('focus',refresh)
        return ()=>{controller.abort();window.removeEventListener('focus',refresh)}
    },[token,idle])

    async function open(path?:string) {
        if(await expand() && path) navigate(path)
    }
    async function start() {
        if(starting) return
        setStarting(true)
        try { await recorder.start(device||undefined,permitted) }
        finally {setStarting(false)}
    }
    const buttons = live ? <>
        <button onClick={()=>state==='recording'?recorder.pause():recorder.resume()}>
            {state==='recording'?<><Pause size={15}/>Пауза</>:<><Play size={15}/>Продолжить</>}
        </button>
        <button className="solid" onClick={()=>recorder.stop()}><Square size={13} fill="currentColor"/>Завершить</button>
    </> : idle ?
        <button className="solid" disabled={starting} onClick={()=>void start()}><Mic size={17}/>{starting?'Подключение…':'Начать запись'}</button>
        : <button className="solid" disabled={state==='uploading'} onClick={()=>void open('/app/record')}>
            {state==='uploading'?'Сохранение…':'Открыть запись и сохранить'}<ArrowRight size={16}/>
        </button>

    return <><main className="ol-mini" hidden={chat==='open'} data-state={state} aria-label="Mini OpenLife">
        <header><svg width="26" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
            {[3,11,18,7,13,3].map((h,i)=><line key={i} x1={2+i*4} x2={2+i*4} y1={12-h/2} y2={12+h/2}/>)}
        </svg><strong>OpenLife</strong>
            <LockButton/>
            <button aria-label="Настройки" onClick={()=>void open('/app/settings')}><Settings2 size={17}/></button>
            <button aria-label="Скрыть Mini" onClick={()=>void desktopMode('hide')}><Minus size={18}/></button>
        </header>
        <div className="mini-signal">
            <output aria-label="Длительность записи">{clock}</output>
            <canvas ref={canvas} aria-hidden="true"/>
            {idle ? <label><Mic size={14}/><select aria-label="Микрофон" value={device} onChange={e=>setDevice(e.target.value)}>
                <option value="">Основной микрофон</option>
                {devices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`Микрофон ${i+1}`}</option>)}
            </select><ChevronDown size={14}/></label>
            : <span>{state==='paused'?'На паузе':live?snap.systemAudio?'Микрофон + системный звук':'Запись идёт':state==='review'?(snap.interrupted?'Запись прервалась':'Запись готова'):'Сохранение'}</span>}
        </div>
        {idle && <SystemAudio enabled={snap.systemAudio} disabled={starting}/>}
        <div className="mini-controls">{buttons}</div>
        {snap.error && <p role="alert">{snap.error}</p>}
        <div hidden={!idle}><ProcessingPrefs token={token} onReady={setPermitted}/></div>
        <section>
            <h2>Последние разговоры</h2>
            {failed ? <p>Не удалось загрузить разговоры</p> : recent?.length===0 ? <p>Здесь появятся ваши записи</p> :
                recent?.map(row=><button key={row.id} onClick={()=>void open(`/app/conversations/${row.id}`)}>
                    <AudioLines size={16}/><span>{row.title || 'Разговор'}</span>
                    <small>{row.duration_seconds!=null?fmtClock(row.duration_seconds):'…'}</small>
                </button>)}
        </section>
        <button ref={trigger} className="mini-question" onClick={()=>setChat('open')}>Спросить OpenLife<ArrowRight size={16}/></button>
        <button className="mini-expand" onClick={()=>void open()}><AppWindow size={15}/>Открыть приложение</button>
    </main>
    {chat!=='unopened' && <main ref={assistant} className="mini-assistant" hidden={chat==='hidden'}
        onClickCapture={event=>{
            const href=(event.target as Element).closest('a')?.getAttribute('href')
            if (!href?.startsWith('/app/')) return
            event.preventDefault()
            event.stopPropagation()
            void open(href)
        }}>
        <AskPage token={token} draft="" name={name} voiceEnabled={chat==='open' && idle && !starting} miniBack={
            <button className="mini-back" onClick={()=>setChat('hidden')} aria-label="К диктофону">
                <ArrowLeft size={16}/>{live ? <>{state==='paused'?<Pause size={14}/>:<AudioLines size={16}/>}{clock}</> : 'Диктофон'}
            </button>
        }/>
    </main>}</>
}
