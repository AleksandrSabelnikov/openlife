import {useEffect,useRef,useState} from 'react'
import {Mic,Square,Volume2} from 'lucide-react'
import {v2} from '../../api'
import {QuestionWave} from './QuestionWave'

export function VoiceQuestion({token,locked,onText,onBusy,mini}:{token:string;locked:boolean;onText:(text:string)=>void;onBusy:(busy:boolean)=>void;mini:boolean}) {
    const [stage,setStage]=useState<'idle'|'recording'|'waiting'>('idle')
    const [note,setNote]=useState('')
    const recorder=useRef<MediaRecorder|null>(null)
    const request=useRef<AbortController|null>(null)
    useEffect(()=>()=>{request.current?.abort(); recorder.current?.stream.getTracks().forEach(t=>t.stop())},[])
    async function start(){
        const c=new AbortController()
        request.current=c
        setNote('')
        setStage('waiting')
        onBusy(true)
        let stream:MediaStream|undefined
        try {
            const config=await v2<{enabled:boolean;host:string;scope:string}>(token,'/asr/config',{signal:c.signal})
            if(c.signal.aborted) return
            if (!config.enabled) {
                setNote('Для диктовки разрешите расшифровку аудио в настройках')
                return
            }
            if (!confirm(`Для расшифровки голос вопроса получит ${config.host}. Запись до 30 секунд. Отправить текст в чат можно после проверки`)) return
            stream=await navigator.mediaDevices.getUserMedia({audio:true})
            if(c.signal.aborted) return
            const mic=new MediaRecorder(stream)
            recorder.current=mic
            const chunks:Blob[]=[]
            mic.ondataavailable=e=>chunks.push(e.data)
            await new Promise<void>((resolve,reject)=>{
                mic.onstop=()=>resolve()
                mic.onerror=reject
                mic.start()
                setStage('recording')
                const timer=setTimeout(()=>{if(mic.state==='recording') mic.stop()},29000)
                mic.addEventListener('stop',()=>clearTimeout(timer),{once:true})
            })
            stream.getTracks().forEach(t=>t.stop())
            if(c.signal.aborted) return
            setStage('waiting')
            const {text}=await v2<{text:string}>(token,'/chat/dictation',{method:'POST',signal:c.signal,
                headers:{'X-Dictation-Scope':config.scope},body:new Blob(chunks,{type:mic.mimeType})})
            if(c.signal.aborted) return
            if(text) onText(text)
            else setNote('Речь не распознана')
        } catch {if(!c.signal.aborted) setNote('Не удалось записать вопрос — проверьте микрофон и соединение')}
        finally {
            stream?.getTracks().forEach(t=>t.stop())
            recorder.current=null
            if (!c.signal.aborted) {setStage('idle');onBusy(false)}
        }
    }
    return <>
        <button type="button" className="dictate" disabled={locked||stage==='waiting'}
            aria-label={stage==='recording'?'Закончить диктовку':'Продиктовать вопрос'}
            onClick={()=>stage==='recording'?recorder.current?.stop():void start()}>
            {stage==='recording'?<Square size={15}/>:<Mic size={17}/>}
        </button>
        {mini && stage==='recording' && recorder.current && <QuestionWave stream={recorder.current.stream}/>}
        {(note || stage!=='idle') && <small className="voice-note" role="status">{note || (stage==='recording'?'Говорите · до 30 секунд':'Подготовка диктовки…')}</small>}
    </>
}

export function Listen({text}:{text:string}) {
    const [playing,setPlaying]=useState(false)
    const [error,setError]=useState(false)
    const own=useRef<SpeechSynthesisUtterance|null>(null)
    useEffect(()=>()=>{if(own.current) speechSynthesis.cancel()},[])
    if(!('speechSynthesis' in window)) return null
    function speak(){
        speechSynthesis.cancel()
        if(playing){setPlaying(false);return}
        const voice=speechSynthesis.getVoices().find(v=>v.localService && v.lang.startsWith('ru'))
        if (!voice){setError(true);return}
        setError(false)
        const message=new SpeechSynthesisUtterance(text)
        message.voice=voice
        message.lang=voice.lang
        own.current=message
        message.onend=message.onerror=()=>{own.current=null;setPlaying(false)}
        setPlaying(true)
        speechSynthesis.speak(message)
    }
    return <><button className="listen" onClick={speak}><Volume2 size={15}/>{playing?'Остановить':'Озвучить'}</button>
        {error && <small>Установите русский голос в системе</small>}</>
}
