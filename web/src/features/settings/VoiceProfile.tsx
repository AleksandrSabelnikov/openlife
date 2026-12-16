import {useEffect, useRef, useState} from 'react'
import {v2} from '../../api'

export type VoiceStatus = {available:boolean; enrolled:boolean}

export function VoiceProfile({token, enabled}: {token:string; enabled:boolean}) {
    const [status, setStatus] = useState<VoiceStatus>()
    const [phase, setPhase] = useState<'idle'|'waiting'|'recording'|'saving'>('idle')
    const [error, setError] = useState('')
    const capture = useRef<MediaRecorder | null>(null)
    const abort = useRef<AbortController | null>(null)
    const timer = useRef(0)
    function cancel() {
        abort.current?.abort()
        clearTimeout(timer.current)
        const recorder = capture.current
        if (recorder) {
            recorder.onstop = null
            recorder.stream.getTracks().forEach(track => track.stop())
            capture.current = null
        }
    }
    useEffect(() => {
        const c = new AbortController()
        void v2<VoiceStatus>(token, '/voice', {signal:c.signal}).then(setStatus).catch(() => {
            if (!c.signal.aborted) setError('Не удалось проверить голосовой профиль')
        })
        return () => { c.abort(); cancel() }
    }, [token, enabled])

    async function record() {
        setError('')
        setPhase('waiting')
        const c = new AbortController()
        abort.current = c
        let stream: MediaStream | undefined
        try {
            stream = await navigator.mediaDevices.getUserMedia({audio:true})
            if (c.signal.aborted) {
                stream.getTracks().forEach(track => track.stop())
                return
            }
            const rec = new MediaRecorder(stream)
            capture.current = rec
            const chunks: Blob[] = []
            rec.ondataavailable = e => chunks.push(e.data)
            rec.onstop = async () => {
                clearTimeout(timer.current)
                rec.stream.getTracks().forEach(track => track.stop())
                capture.current = null
                if (c.signal.aborted) return
                setPhase('saving')
                try {
                    setStatus(await v2<VoiceStatus>(token, '/voice', {
                        method:'PUT', signal:c.signal, headers:{'X-Voice-Consent':'enroll-v1'},
                        body:new Blob(chunks, {type:rec.mimeType}),
                    }))
                } catch {
                    if (!c.signal.aborted) setError('Не удалось сохранить образец — повторите запись в тихом месте')
                } finally {
                    if (!c.signal.aborted) setPhase('idle')
                }
            }
            rec.start()
            setPhase('recording')
            timer.current = window.setTimeout(() => { if (rec.state === 'recording') rec.stop() }, 10000)
        } catch {
            stream?.getTracks().forEach(track => track.stop())
            if (!c.signal.aborted) {
                setPhase('idle')
                setError('Не удалось открыть микрофон')
            }
        }
    }
    async function forget() {
        setPhase('saving')
        setError('')
        try { setStatus(await v2<VoiceStatus>(token, '/voice', {method:'DELETE'})) }
        catch { setError('Не удалось удалить голосовой профиль') }
        finally { setPhase('idle') }
    }
    if (!status?.available && !status?.enrolled && !error) return null
    return <div className="setting">
        <h3>Мой голос</h3>
        <p>В новых разговорах OpenLife предложит метку «Возможно, вы». Подтверждать реплики для памяти будете вы</p>
        {status?.enrolled ? <button disabled={phase !== 'idle'} onClick={forget}>Удалить голосовой профиль и подсказки</button>
            : !enabled ? <p>Сначала разрешите обработку записей</p> : <>
                <p className="muted">Говорите в одиночестве 10 секунд. Сервер OpenLife удалит образец после анализа и сохранит только голосовой отпечаток до удаления профиля. Образец не передаётся Groq</p>
                {phase === 'idle' && <button className="solid" onClick={record}>Записать мой голос и сохранить отпечаток</button>}
                {phase === 'recording' && <p role="status">Идёт запись. Прочитайте: «Сегодня я хочу рассказать о своих планах на неделю, обсудить новые идеи и договориться о следующей встрече с командой»</p>}
                {(phase === 'recording' || phase === 'waiting') && <button onClick={() => {cancel(); setPhase('idle')}}>Отменить запись</button>}
            </>}
        {phase === 'saving' && <p role="status">Сохраняем изменения…</p>}
        {error && <p role="alert">{error}</p>}
    </div>
}
