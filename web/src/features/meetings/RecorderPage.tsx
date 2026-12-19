import {ProcessingPrefs} from './ProcessingPrefs'
import {SystemAudio} from '../desktop/SystemAudio'
import {Selection} from '../../motion/Selection'
import {memo, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {draftWriteError,vaultError} from '../../draft-vault'
import {AnimatePresence, motion} from 'motion/react'
import {fmtClock, fmtBytes} from '../../api'
import {recorder, type RecSnapshot} from '../../recorder'
import {signalNames} from '../../live-captions'
import {navigate} from '../../router'
import {Icon} from '../../icons'
import {createVoiceWave, type VoiceWave} from '../../motion/voice-wave'
import {audioSignal} from '../../motion/audio-signal'
import {ease, motionTokens} from '../../motion/tokens'

function useRecorder(): RecSnapshot {
    const [snap, setSnap] = useState(recorder.snapshot)
    useEffect(() => recorder.subscribe(setSnap), [])
    return snap
}

const LiveTranscript = memo(function LiveTranscript({rows, status, review, state}: {
    rows:RecSnapshot['captions']; status:string; review:RefObject<HTMLAudioElement|null>; state:RecSnapshot['state']
}) {
    const list=useRef<HTMLDivElement>(null)
    const [follow,setFollow]=useState(true)
    const [important,setImportant]=useState(false)
    const highlights=rows.filter(row=>row.tags?.length)
    const replay=state==='review'
    useLayoutEffect(()=>{
        const el=list.current
        if(el && follow) el.scrollTop=el.scrollHeight
    },[rows,follow,important])
    function play(at:number) {
        const audio=review.current
        if(!audio)return
        audio.currentTime=at
        void audio.play().catch(()=>{})
    }
    return <section className="live-transcript" aria-label="Предварительная расшифровка">
        <header><h3>Предварительная расшифровка</h3>
            {!follow && !replay && <button onClick={()=>setFollow(true)}>К последней реплике</button>}
        </header>
        {!!highlights.length && <div className="live-filter pill-group" role="group" aria-label="Отбор реплик">
            <button aria-pressed={!important} onClick={()=>setImportant(false)}>
                <Selection group="live-filter" active={!important}>Все реплики</Selection>
            </button>
            <button aria-pressed={important} onClick={()=>setImportant(true)}>
                <Selection group="live-filter" active={important}>Главное · {highlights.length}</Selection>
            </button>
        </div>}
        <div ref={list} role="log" aria-label="Реплики" onScroll={e=>{
            const el=e.currentTarget
            setFollow(el.scrollHeight-el.scrollTop-el.clientHeight<24)
        }}>
            {(important?highlights:rows).map((row,i)=><div className="live-line" key={`${row.start}-${i}`}>
                {replay ? <button aria-label={`Слушать с ${fmtClock(row.start)}`} onClick={()=>play(row.start)}>
                    {fmtClock(row.start)}</button> : <time>{fmtClock(row.start)}</time>}
                <div>{row.speaker && <small>Спикер {row.speaker}</small>}<p>{row.text}</p>
                    {!!row.tags?.length && <div className="live-signals">
                        {row.tags.map(tag=><span key={tag}>{signalNames[tag]}</span>)}
                    </div>}
                </div>
            </div>)}
        </div>
        <small role="status">{state==='paused'?'Пауза':status || (!rows.length?'Слушаем…':
            replay?'Нажмите на время, чтобы прослушать фразу':'Текст и спикеры уточнятся после обработки')}</small>
    </section>
})

// The recording room: a real microphone indicator and timer on
// top, the brand voice wave in the center (driven by the real input signal),
// and rounded monochrome controls on the bottom. The main stop button
// dominates; every control answers with a small scale-down and an
// interruptible icon transition.
export function RecorderPage({token, onOpenRecorded}: { token: string; onOpenRecorded: (id: string) => void }) {
    const snap = useRecorder()
    const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
    const [device, setDevice] = useState('')
    const [markLabel, setMarkLabel] = useState('')
    const [starting, setStarting] = useState(false)
    const [offline, setOffline] = useState(!navigator.onLine)
    // The silence caption updates at 1 Hz max — never per audio frame.
    const [silent, setSilent] = useState(false)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const waveRef = useRef<VoiceWave | null>(null)
    const [permitted, setPermitted] = useState(false)
    const [localSpeech, setLocalSpeech] = useState(false)
    const [audioUrl, setAudioUrl] = useState('')
    const review = useRef<HTMLAudioElement>(null)
    useEffect(() => {
        if (!snap.preview) {setAudioUrl(''); return}
        const url = URL.createObjectURL(snap.preview)
        setAudioUrl(url)
        return () => URL.revokeObjectURL(url)
    }, [snap.preview])

    useEffect(() => {
        void recorder.devices().then(setDevices)
        recorder.restorePending()
        const onRecorded = (e: Event) => {
            const id = (e as CustomEvent).detail?.id as string | null
            if (id) onOpenRecorded(id)
        }
        window.addEventListener('openlife:recorded', onRecorded)
        return () => window.removeEventListener('openlife:recorded', onRecorded)
    }, [onOpenRecorded])

    // One persistent wave surface for the whole page (survives state flips).
    useEffect(() => {
        const el = canvasRef.current
        if (!el) return
        const wave = createVoiceWave(el)
        waveRef.current = wave
        return () => {
            wave.destroy();
            waveRef.current = null
        }
    }, [])

    const waveMode = starting ? 'requesting'
        : snap.state === 'recording' ? 'recording'
            : snap.state === 'paused' ? 'paused'
                : snap.state === 'uploading' ? 'uploading'
                    : snap.error ? 'error'
                        : offline ? 'disconnected'
                            : 'idle'
    useEffect(() => {
        waveRef.current?.setMode(waveMode)
    }, [waveMode])

    // SILENCE is a visual sub-mode of active recording, not a stop.
    useEffect(() => {
        if (snap.state !== 'recording') {
            setSilent(false);
            return
        }
        const timer = window.setInterval(() => setSilent(audioSignal.state.silenceFor > 2.5), 1000)
        return () => window.clearInterval(timer)
    }, [snap.state])

    useEffect(() => {
        const on = () => setOffline(false)
        const off = () => setOffline(true)
        window.addEventListener('online', on);
        window.addEventListener('offline', off)
        return () => {
            window.removeEventListener('online', on);
            window.removeEventListener('offline', off)
        }
    }, [])

    const busy = snap.state === 'recording' || snap.state === 'paused'
    // Browsers only hand the microphone to secure contexts (localhost or
    // HTTPS). Over plain HTTP (a LAN address) capture is impossible, so the
    // page says so up front instead of failing on the click.
    const insecure = !window.isSecureContext

    async function start() {
        setStarting(true)
        try {
            await recorder.start(device || undefined, permitted)
        } finally {
            setStarting(false)
        }
    }

    const actionName = snap.state === 'idle'
        ? (insecure ? 'Запись недоступна' : starting ? 'Запрашиваем доступ к микрофону' : 'Готово к записи')
        : snap.state === 'review' ? (snap.interrupted ? 'Запись прервалась' : 'Запись готова') : snap.state === 'paused' ? 'Пауза'
            : snap.state === 'recording' ? 'Запись идёт'
                : localSpeech ? 'Сохранение на компьютере' : 'Передача на сервер'
    const actionDesc = snap.state === 'idle'
        ? (insecure ? 'Чтобы включить микрофон, откройте OpenLife по HTTPS'
            : snap.systemAudio ? 'Запишутся микрофон и звук всех приложений, включая уведомления. Используйте наушники, чтобы избежать эха'
            : starting ? 'Разрешите доступ к микрофону' : 'Нажмите «Начать запись», когда участники будут готовы')
        : snap.state === 'review' ? (snap.interrupted ? 'Прослушайте сохранённую часть или скачайте её' : 'Прослушайте запись или скачайте аудиофайл')
            : snap.state === 'paused' ? 'Микрофон на паузе — нажмите «Продолжить», чтобы снова записывать звук'
                : snap.state === 'recording' ? (silent ? 'Речь пока не обнаружена — запись продолжается' : snap.systemAudio ? 'Волна реагирует на микрофон и звук приложений' : 'Волна реагирует на ваш голос')
                : snap.progress != null ? `${localSpeech ? 'Сохранено' : 'Отправлено'} ${snap.progress}%` : 'Собираем файл…'

    const tap = {whileTap: {scale: 0.96}, transition: {duration: motionTokens.instant / 1000, ease: ease.out}}

    return (
        <section className="record-room">
            <div className="page-intro"><span className="kicker">ЗАПИСЬ</span>
                <h1>Записать разговор</h1>
                <p className="muted">Запишите встречу, чтобы получить текст и протокол</p></div>

            <div className="recorder-card" data-state={snap.state}>
                {snap.state === 'idle' && (
                    <div className="rec-top">
            <span className="rec-mic-state" aria-live="polite">
              <Icon name="mic" size={16}/>
                {starting ? 'Запрашиваем доступ…' : 'Источник звука'}
            </span>
                        <div className="rec-device">
                            <select aria-label="Микрофон" value={device} onChange={e => setDevice(e.target.value)}
                                    style={{maxWidth: '20rem'}}>
                                <option value="">Микрофон по умолчанию</option>
                                {devices.filter(d => d.kind === 'audioinput').map(d => (
                                    <option key={d.deviceId}
                                            value={d.deviceId}>{d.label || `Устройство ${d.deviceId.slice(0, 6)}`}</option>
                                ))}
                            </select>
                        </div>
                        <SystemAudio enabled={snap.systemAudio} disabled={starting}/>
                    </div>
                )}

                {busy && (
                    <div className="rec-top">
            <span className="rec-mic-state" aria-live="polite">
              <span className={'rec-dot' + (snap.state === 'paused' ? ' paused' : '')} aria-hidden="true"/>
                {snap.state === 'paused' ? 'На паузе' : snap.systemAudio ? 'Микрофон + системный звук' : 'Микрофон активен'}
            </span>
                        <span className="rec-timer" role="status">{fmtClock(snap.seconds)}</span>
                        <div className="rec-device">
                            <select aria-label="Микрофон" value={device} onChange={e => setDevice(e.target.value)}
                                    disabled style={{maxWidth: '14rem'}}>
                                <option value="">Микрофон по умолчанию</option>
                                {devices.filter(d => d.kind === 'audioinput').map(d => (
                                    <option key={d.deviceId}
                                            value={d.deviceId}>{d.label || `Устройство ${d.deviceId.slice(0, 6)}`}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}

                {/* Center: the voice wave + the current action. */}
                <div className="rec-stage">
                    {snap.state === 'idle' &&
                        <span className="rec-idle-mic" aria-hidden="true"><Icon name="mic" size={30}/></span>}
                    <canvas ref={canvasRef} className="rec-wave-lg" aria-hidden="true"/>
                    <div className="rec-action" aria-live="polite">
                        <strong>{actionName}</strong>
                        <span>{actionDesc}</span>
                    </div>
                    {offline && (busy || snap.state === 'uploading') && (
                        <p className="rec-offline" aria-live="polite">Связь
                            прервалась — {busy ? 'запись продолжается локально' : 'загрузка продолжится, когда появится сеть'}</p>
                    )}
                    {snap.state === 'uploading' && snap.progress != null && (
                        <progress value={snap.progress} max={100} aria-label="Прогресс передачи"/>
                    )}
                </div>

                {snap.state === 'idle' && (
                    <div className="rec-controls">
                        <motion.button className="solid primary-lg" {...tap} onClick={() => void start()}
                                       disabled={starting || insecure}>
                            <Icon name="mic" size={18}/> {starting ? 'Запрашиваем доступ…' : 'Начать запись'}
                        </motion.button>
                    </div>
                )}

                {busy && (
                    <>
                        <div className="rec-controls">
                            <motion.button className="rec-btn" {...tap}
                                           aria-label={snap.state === 'recording' ? 'Пауза' : 'Продолжить'}
                                           onClick={() => (snap.state === 'recording' ? recorder.pause() : recorder.resume())}>
                                <AnimatePresence mode="wait" initial={false}>
                                    <motion.span key={snap.state} className="rec-ico"
                                                 initial={{opacity: 0, scale: 0.7}} animate={{opacity: 1, scale: 1}}
                                                 exit={{opacity: 0, scale: 0.7}}
                                                 transition={{duration: motionTokens.fast / 1000, ease: ease.out}}>
                                        <Icon name={snap.state === 'recording' ? 'pause' : 'play'} size={20}/>
                                    </motion.span>
                                </AnimatePresence>
                            </motion.button>
                            <motion.button className="rec-btn primary" {...tap} aria-label="Остановить запись"
                                           onClick={() => recorder.stop()}>
                                <Icon name="stop" size={22}/>
                            </motion.button>
                            <motion.button className="ghost" {...tap} onClick={() => {
                                recorder.addMark(markLabel.trim());
                                setMarkLabel('')
                            }} disabled={snap.state === 'paused'}>
                                <Icon name="flag" size={16}/> Отметить момент
                            </motion.button>
                            <motion.button className="ghost" {...tap} onClick={() => {
                                if (window.confirm('Остановить и удалить эту запись вместе с отметками?')) recorder.cancel()
                            }}>
                                <Icon name="close" size={16}/> Отменить запись
                            </motion.button>
                        </div>
                        <div className="device-row">
                            <label style={{flex: 1, display: 'grid', gap: '.3rem'}} className="muted">
                                Подпись к отметке (необязательно)
                                <input value={markLabel} onChange={e => setMarkLabel(e.target.value)} maxLength={120}
                                       placeholder="например: договорились о сроках"/>
                            </label>
                        </div>
                        {snap.marks.length > 0 && (
                            <div className="marks-list" aria-label="Отметки">
                                {snap.marks.map((m, i) => (
                                    <p key={i} className="mark-row">
                                        <time>{fmtClock(m.at)}</time>
                                        {m.label || 'Важный момент'}</p>
                                ))}
                            </div>
                        )}
                    </>
                )}

                {snap.state === 'uploading' && (
                    <div className="recorder-state"
                         style={{flexDirection: 'column', alignItems: 'stretch', gap: '1rem'}}>
                        <p role="status"
                           style={{textAlign: 'center'}}>{snap.progress !== null && snap.progress !== undefined ? `Передача · ${snap.progress}%` : 'Собираем файл…'}</p>
                        {snap.uncertain &&
                            <p className="muted" style={{textAlign: 'center'}}>Связь прервалась — файл сохранён
                                локально</p>}
                    </div>
                )}

                {(snap.error===vaultError||snap.error===draftWriteError)&&<p role="alert">{snap.error}</p>}

                {((busy && permitted) || ((busy || snap.state === 'review') && snap.captions.length > 0)) &&
                    <LiveTranscript rows={snap.captions} status={snap.captionStatus} review={review} state={snap.state}/>}
                {snap.state === 'review' && snap.preview && (
                    <div className="recorder-state"
                         style={{flexDirection: 'column', alignItems: 'stretch', gap: '.6rem'}}>
                        <p className="muted" style={{textAlign: 'center'}}>
                            Аудиозапись встречи · {fmtBytes(snap.preview.size)}
                        </p>
                        {audioUrl && <><audio ref={review} controls src={audioUrl} aria-label="Запись встречи"/>
                            {snap.marks.length > 0 && <div className="rec-review-marks">
                                {snap.marks.map((mark, i) => <button key={i} onClick={() => {
                                    if (review.current) review.current.currentTime = mark.at
                                }}><time>{fmtClock(mark.at)}</time>{mark.label || 'Важный момент'}</button>)}
                            </div>}
                            <a href={audioUrl} download={`Встреча.${snap.preview.type.includes('mp4') ? 'm4a' : snap.preview.type.includes('ogg') ? 'ogg' : 'webm'}`}>Скачать аудиофайл</a></>}
                    </div>
                )}

                <div className="rec-footnote muted">
                    <div hidden={busy || snap.state==='uploading'}>
                        <ProcessingPrefs token={token} onReady={setPermitted} onLocal={setLocalSpeech}/>
                    </div>
                    {snap.state==='review' ? <>
                        {permitted && <p>{localSpeech ? 'Whisper расшифрует запись на этом компьютере' :
                            'Для расшифровки запись будет отправлена на сервер'}</p>}
                        <div className="rec-controls">
                            {permitted && <button className="solid" onClick={() => void recorder.retryPending()}>Сформировать протокол</button>}
                            <button onClick={() => {
                                if (window.confirm('Удалить локальную запись и все её отметки?')) void recorder.discardPending()
                            }}>Удалить</button>
                        </div>
                    </> : snap.state!=='uploading' && <p>
                        {permitted ? localSpeech ? 'Whisper расшифровывает речь на этом компьютере без интернета' :
                            'Во время записи фрагменты аудио отправляются на сервер распознавания' :
                            'Можно записать только звук и разрешить расшифровку после остановки'}
                    </p>}
                </div>
            </div>

            <div className="line-actions" style={{justifyContent: 'center', marginTop: '1rem'}}>
                <button className="ghost" onClick={() => navigate('/app/conversations')}>К моим разговорам</button>
            </div>
        </section>
    )
}
