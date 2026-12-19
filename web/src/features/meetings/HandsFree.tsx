import {useEffect,useRef,useState} from 'react'
import {AudioLines,Square} from 'lucide-react'
import {v2} from '../../api'
import {QuestionWave} from './QuestionWave'

export function HandsFree({token,disabled,model,ask,onActive,cancel,mini}:{
    mini:boolean
    token:string;disabled:boolean;model:string;ask:(text:string)=>Promise<string|undefined>
    onActive:(value:boolean)=>void;cancel:()=>void
}){
    const [active,setActive]=useState(false)
    const [status,setStatus]=useState('')
    const session=useRef<AbortController|null>(null)
    const level=useRef(0)
    const latest=useRef(ask)
    latest.current=ask
    function stop(note=''){
        session.current?.abort()
        session.current=null
        level.current=0
        setActive(false)
        onActive(false)
        setStatus(note)
    }
    useEffect(()=>{
        const hide=()=>{if(document.hidden && session.current)stop()}
        document.addEventListener('visibilitychange',hide)
        return ()=>{document.removeEventListener('visibilitychange',hide);session.current?.abort()}
    },[token])

    async function start(){
        const c=new AbortController()
        const signal=c.signal
        session.current=c
        setActive(true)
        onActive(true)
        setStatus('Подготовка…')
        try{
            const cfg=await v2<{enabled:boolean;scope:string;host:string}>(token,'/asr/config',{signal})
            if(signal.aborted)return
            if(!cfg.enabled)return stop('Разрешите расшифровку в настройках')
            const voices=window.speechSynthesis?.getVoices().filter(v=>v.localService && /^ru\b/i.test(v.lang))??[]
            const voice=voices.find(v=>/premium|enhanced|natural|улучш/i.test(v.name))??voices[0]
            if(!confirm(`До остановки режима фрагменты речи до 29 секунд будут автоматически отправляться в ${cfg.host} для расшифровки, а вопросы — в чат без проверки. ${model?`Выбрана модель ${model}`:'Без AI'}${voice?'':' · На устройстве нет русского голоса, ответы будут текстом'}. Включить микрофон?`))return stop()
            const ctx=new AudioContext()
            signal.addEventListener('abort',()=>{void ctx.close()},{once:true})
            await ctx.resume()
            if(signal.aborted)return
            const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
            const release=()=>stream.getTracks().forEach(t=>t.stop())
            if(signal.aborted){release();return}
            signal.addEventListener('abort',release,{once:true})
            const meter=ctx.createAnalyser()
            meter.fftSize=2048
            const input=ctx.createMediaStreamSource(stream)
            input.connect(meter)
            // Detect speech immediately, but record a delayed copy so the first syllable survives startup.
            const delay=ctx.createDelay()
            delay.delayTime.value=.3
            const buffered=ctx.createMediaStreamDestination()
            input.connect(delay).connect(buffered)
            signal.addEventListener('abort',()=>buffered.stream.getTracks().forEach(t=>t.stop()),{once:true})
            const samples=new Float32Array(meter.fftSize)
            let mic:MediaRecorder|undefined
            let since=0,last=0,waiting=false,speaking=false,utterance:SpeechSynthesisUtterance|undefined
            const listen=()=>setStatus(voice?'Слушаю':'Слушаю · Ответы текстом')
            const interrupt=()=>{
                if(speaking){speaking=false;utterance=undefined;speechSynthesis.cancel()}
            }
            async function process(blob:Blob){
                if(signal.aborted)return
                try{
                    setStatus('Распознаю…')
                    const {text}=await v2<{text:string}>(token,'/chat/dictation',{method:'POST',signal,
                        headers:{'X-Dictation-Scope':cfg.scope},body:blob})
                    if(signal.aborted)return
                    if(!text.trim()){listen();return}
                    setStatus('Ищу ответ…')
                    const reply=await latest.current(text.trim().slice(0,500))
                    if(signal.aborted)return
                    if(!reply || !voice){listen();return}
                    const msg=new SpeechSynthesisUtterance(reply)
                    msg.voice=voice
                    msg.lang=voice.lang
                    utterance=msg
                    speaking=true
                    msg.onend=msg.onerror=()=>{if(!signal.aborted && utterance===msg){speaking=false;listen()}}
                    setStatus('Говорю · Можно перебить')
                    speechSynthesis.speak(msg)
                } catch {if(!signal.aborted)stop('Голосовой режим остановлен · Проверьте соединение')}
                finally{waiting=false}
            }
            function tick(){
                if(waiting || signal.aborted)return
                meter.getFloatTimeDomainData(samples)
                const rms=Math.sqrt(samples.reduce((sum,n)=>sum+n*n,0)/samples.length)
                // Leave headroom for louder syllables instead of clipping the wave.
                level.current=Math.max(0,rms-.008)/(rms+.16)
                const loud=rms>(speaking ? .055 : .023)
                const now=performance.now()
                if(loud)last=now
                if(loud && !mic){
                    interrupt()
                    const chunks:Blob[]=[]
                    const recorder=new MediaRecorder(buffered.stream)
                    mic=recorder
                    recorder.ondataavailable=e=>chunks.push(e.data)
                    recorder.onerror=()=>{if(!signal.aborted)stop('Ошибка микрофона')}
                    recorder.onstop=()=>{
                        if(signal.aborted)return
                        if(last-since<220){waiting=false;listen();return}
                        void process(new Blob(chunks,{type:recorder.mimeType}))
                    }
                    since=now
                    recorder.start()
                    setStatus('Записываю вопрос…')
                }
                if(mic && (now-last>950 || now-since>28500)){
                    level.current=0
                    waiting=true
                    mic.stop()
                    mic=undefined
                }
            }
            const timer=window.setInterval(()=>{try{tick()}catch{stop('Не удалось записать вопрос')}},35)
            const timeout=window.setTimeout(()=>stop('Сеанс завершён · 10 минут'),600000)
            signal.addEventListener('abort',()=>{
                clearInterval(timer);clearTimeout(timeout)
                interrupt();cancel()
            },{once:true})
            stream.getAudioTracks()[0].onended=()=>{if(!signal.aborted)stop()}
            listen()
        }catch{if(!signal.aborted)stop('Проверьте доступ к микрофону и настройки расшифровки')}
    }
    return <>{mini && active && <QuestionWave level={level}/>}
    <button className="hands-free" disabled={!active && disabled} aria-pressed={active}
        aria-label={active?'Остановить голосовой режим':'Голосовой режим'}
        onClick={()=>active?stop():void start()}>
        {active?<Square size={13}/>:<AudioLines size={16}/>}
        <span role="status">{status||'Голосовой режим'}</span>
        {active && <span>Стоп</span>}
    </button></>
}
