import {useEffect, useRef, useState} from 'react'
import {fmtClock, v2} from '../../api'
import {AudioSignalController} from '../../motion/audio-signal'
import {createVoiceWave} from '../../motion/voice-wave'
import {recorder} from '../../recorder'

type VoiceStatus = {available:boolean; enrolled:boolean}
type Take = {rec:MediaRecorder; started:number}
const duration = 10
const sampleErrors: Record<string,string> = {
    multiple_voices:'Слышно несколько голосов — запишите образец без других участников',
    insufficient_speech:'Слышно меньше пяти секунд речи — прочитайте фразу целиком ближе к микрофону',
    invalid_sample:'Не удалось разобрать запись — попробуйте ещё раз в тихом месте',
}

function LiveSample({take}: {take:Take}) {
    const canvas = useRef<HTMLCanvasElement>(null)
    const [left, setLeft] = useState(duration)
    useEffect(() => {
        const signal = new AudioSignalController()
        signal.attach(take.rec.stream)
        const wave = createVoiceWave(canvas.current!, signal)
        const timer = window.setInterval(() => {
            setLeft(Math.max(0, duration - Math.floor((performance.now() - take.started) / 1000)))
        }, 200)
        return () => {clearInterval(timer); wave.destroy(); signal.detach()}
    }, [take])
    return <div className="voice-live">
        <canvas aria-hidden="true" ref={canvas}/>
        <span role="timer" aria-label="Осталось времени">{fmtClock(left)}</span>
    </div>
}

function Preview({sample}: {sample:Blob}) {
    const [url, setUrl] = useState<string>()
    useEffect(() => {
        const src = URL.createObjectURL(sample)
        setUrl(src)
        return () => URL.revokeObjectURL(src)
    }, [sample])
    return <audio aria-label="Образец моего голоса" controls src={url}/>
}

export function VoiceProfile({token, enabled}: {token:string; enabled:boolean}) {
    const [status, setStatus] = useState<VoiceStatus>()
    const [take, setTake] = useState<Take>()
    const [sample, setSample] = useState<Blob>()
    const [phase, setPhase] = useState<'idle'|'waiting'|'recording'|'saving'>('idle')
    const [error, setError] = useState('')
    const panel = useRef<HTMLDivElement>(null)
    const capture = useRef<MediaRecorder | null>(null)
    const abort = useRef<AbortController | null>(null)
    const timer = useRef(0)
    function cancel() {
        abort.current?.abort()
        clearTimeout(timer.current)
        const rec = capture.current
        if (rec) {
            rec.onstop = rec.onerror = rec.ondataavailable = null
            rec.stream.getTracks().forEach(track => track.stop())
            capture.current = null
        }
    }
    useEffect(() => {
        const c = new AbortController()
        void v2<VoiceStatus>(token, '/voice', {signal:c.signal}).then(setStatus).catch(() => {
            if (!c.signal.aborted) setError('Не удалось проверить голосовой профиль')
        })
        return () => {c.abort(); cancel()}
    }, [token])
    const visible = Boolean(status?.available || status?.enrolled)
    useEffect(() => {
        if (visible && (take || sample || new URLSearchParams(location.search).get('section') === 'voice')) {
            panel.current?.scrollIntoView({block:'nearest'})
        }
    }, [visible, take, sample])

    function discard() {
        cancel()
        setSample(undefined)
        setTake(undefined)
        setPhase('idle')
        setError('')
    }

    async function record() {
        discard()
        if (['recording','paused'].includes(recorder.snapshot.state)) {
            setError('Сначала завершите запись разговора в диктофоне')
            return
        }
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
            rec.onerror = () => {discard(); setError('Запись прервалась — проверьте микрофон')}
            rec.onstop = () => {
                clearTimeout(timer.current)
                rec.stream.getTracks().forEach(track => track.stop())
                capture.current = null
                if (c.signal.aborted) return
                setTake(undefined)
                setPhase('idle')
                const blob = new Blob(chunks, {type:rec.mimeType})
                if (blob.size) setSample(blob)
                else setError('Не удалось записать звук — проверьте микрофон')
            }
            rec.start()
            setTake({rec, started:performance.now()})
            setPhase('recording')
            timer.current = window.setTimeout(() => {if (rec.state === 'recording') rec.stop()}, duration * 1000)
        } catch {
            stream?.getTracks().forEach(track => track.stop())
            if (!c.signal.aborted) {
                discard()
                setError('Не удалось открыть микрофон')
            }
        }
    }

    async function update(method:'PUT'|'DELETE') {
        const c = new AbortController()
        abort.current = c
        setPhase('saving')
        setError('')
        try {
            const result = await v2<VoiceStatus>(token, '/voice', {
                method, signal:c.signal,
                ...(method === 'PUT' ? {headers:{'X-Voice-Consent':'enroll-v1'}, body:sample} : {}),
            })
            setStatus(result)
            setSample(undefined)
        } catch (e) {
            if (c.signal.aborted) return
            const message = e instanceof Error ? sampleErrors[e.message] : undefined
            if (message) setSample(undefined)
            setError(message || (method === 'DELETE' ? 'Не удалось удалить профиль' : 'Не удалось сохранить образец — повторите отправку'))
        } finally {
            if (!c.signal.aborted) setPhase('idle')
        }
    }

    if (!visible && !error) return null
    const saving = phase === 'saving'
    return <div ref={panel} className="setting voice-profile">
        <h3>Мой голос</h3>
        {status?.enrolled ? <>
            <p>Профиль сохранён. В новых разговорах ищите метку «Возможно, вы» — реплики попадут в память только после вашего подтверждения</p>
            <div className="line-actions">
                <button disabled={saving} onClick={() => update('DELETE')}>Удалить голосовой профиль и подсказки</button>
            </div>
        </> : !enabled ? <p>Сначала разрешите обработку записей</p> : status?.available && <>
            {sample ? <>
                <p>Прослушайте образец — должно быть слышно только вас</p>
                <Preview sample={sample}/>
                <p className="muted">При сохранении сервер OpenLife создаст голосовой отпечаток и удалит аудио. Образец не передаётся Groq</p>
                <div className="line-actions">
                    <button className="solid" disabled={saving} onClick={() => update('PUT')}>Сохранить голосовой профиль</button>
                    <button disabled={saving} onClick={record}>Перезаписать</button>
                    <button disabled={saving} onClick={discard}>Удалить образец</button>
                </div>
            </> : <>
                <p className="muted">Прочитайте фразу вслух за 10 секунд. До сохранения запись остаётся в браузере</p>
                <blockquote>Сегодня я хочу рассказать о своих планах на неделю, обсудить новые идеи и договориться о следующей встрече с командой</blockquote>
                {take && <LiveSample take={take}/>}
                {phase === 'waiting' && <p role="status">Ждём доступа к микрофону</p>}
                <div className="line-actions">
                    {phase === 'idle' ? <button className="solid" onClick={record}>Записать мой голос</button>
                        : !saving && <button onClick={discard}>Отменить запись</button>}
                </div>
            </>}
        </>}
        {saving && <p role="status">Сохраняем изменения…</p>}
        {error && <p role="alert">{error}</p>}
    </div>
}
