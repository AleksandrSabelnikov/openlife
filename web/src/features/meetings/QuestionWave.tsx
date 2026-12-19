import {useEffect,useRef,type RefObject} from 'react'
import {AudioSignalController} from '../../motion/audio-signal'
import {createVoiceWave} from '../../motion/voice-wave'

// Hands-free already measures the microphone. Only manual dictation needs an analyser.
export function QuestionWave(source:{level:RefObject<number>} | {stream:MediaStream}) {
    const canvas=useRef<HTMLCanvasElement>(null)
    const stream='stream' in source ? source.stream : null
    const level='level' in source ? source.level : null
    useEffect(()=>{
        if(level){
            const wave=createVoiceWave(canvas.current!,{
                state:{mode:'recording'},
                sample:()=>({raw:level.current,level:level.current}),
            })
            return ()=>wave.destroy()
        }
        if(!stream) return
        const signal=new AudioSignalController()
        signal.attach(stream)
        const wave=createVoiceWave(canvas.current!,signal)
        return ()=>{wave.destroy();signal.detach()}
    },[stream,level])
    return <canvas className="question-wave" ref={canvas} aria-hidden="true"/>
}
