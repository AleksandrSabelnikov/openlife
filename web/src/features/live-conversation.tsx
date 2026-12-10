import {useEffect, useRef, useState} from 'react'
import {navigate} from '../router'
import {LiveSpool} from '../live-spool'

type Segment = { id: string; text: string }
type Session = {
    id: string
    at: string
    frames: ArrayBuffer[]
    next: number
    waiting: boolean
    stopped: boolean
    finishSent: boolean
    socket?: WebSocket
    stream?: MediaStream
    ctx?: AudioContext
    node?: AudioWorkletNode
    closed: boolean
    spool?: LiveSpool
    writes?: Promise<void>
}

function releaseMic(s: Session) {
    s.stream?.getTracks().forEach((t) => t.stop())
    s.node?.disconnect()
    if (s.ctx && s.ctx.state !== 'closed') void s.ctx.close().catch(() => {
    })
    s.node = undefined
}

function pump(s: Session) {
    if (s.waiting || s.socket?.readyState !== WebSocket.OPEN || s.finishSent) return
    const data = s.frames[s.next]
    if (data) {
        const frame = new Uint8Array(4 + data.byteLength)
        new DataView(frame.buffer).setUint32(0, s.next, false)
        frame.set(new Uint8Array(data), 4)
        s.waiting = true
        s.socket.send(frame)
    } else if (s.stopped && s.frames.length) {
        s.finishSent = true
        s.socket.send(JSON.stringify({type: 'finish', chunks: s.frames.length}))
    }
}

function saveWav(frames: ArrayBuffer[]) {
    const size = frames.reduce((n, f) => n + f.byteLength, 0),
        head = new ArrayBuffer(44),
        v = new DataView(head)
    const str = (i: number, s: string) => new Uint8Array(head, i, s.length).set(new TextEncoder().encode(s))
    str(0, 'RIFF')
    v.setUint32(4, size + 36, true)
    str(8, 'WAVEfmt ')
    v.setUint32(16, 16, true)
    v.setUint16(20, 1, true)
    v.setUint16(22, 1, true)
    v.setUint32(24, 16000, true)
    v.setUint32(28, 32000, true)
    v.setUint16(32, 2, true)
    v.setUint16(34, 16, true)
    str(36, 'data')
    v.setUint32(40, size, true)
    const url = URL.createObjectURL(new Blob([head, ...frames], {type: 'audio/wav'}))
    const a = document.createElement('a')
    a.href = url
    a.download = 'openlife-capture.wav'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function LiveConversation({token}: { token: string }) {
    const current = useRef<Session | null>(null)
    const [phase, setPhase] = useState('recovering'),
        [message, setMessage] = useState('')
    const [seconds, setSeconds] = useState(0),
        [segments, setSegments] = useState<Segment[]>([])
    const [proposals, setProposals] = useState<Record<string, string>>({})
    const [priority, setPriority] = useState<string[]>([])
    const [receipt, setReceipt] = useState('')
    useEffect(() => {
        let active = true
        let unlock: (() => void) | undefined
        const lifetime = new Promise<void>((ok) => {
            unlock = ok
        })
        const recover = async () => {
            const recovered = await LiveSpool.recover(token)
            if (!active) {
                recovered?.spool.close()
                return
            }
            if (!recovered) {
                setPhase('idle')
                return
            }
            const {spool, frames} = recovered
            current.current = {
                id: spool.meta.id,
                at: spool.meta.at,
                frames,
                next: 0,
                waiting: false,
                stopped: true,
                finishSent: false,
                closed: false,
                spool,
            }
            setPhase('retry')
            setMessage(
                frames.length ? 'Найдены сохранённые кадры этого сеанса.' : 'Найдена пустая локальная запись.',
            )
        }
        const controller = new AbortController()
        void (async () => {
            await navigator.locks.request('openlife.live.microphone', {signal: controller.signal}, async () => {
                if (!active) return
                await recover()
                await lifetime
                const s = current.current
                await s?.writes
                s?.spool?.close()
            })
        })().catch(() => {
            if (active) {
                setPhase('storage-error')
                setMessage('Локальное хранилище недоступно. Запись не начата.')
            }
        })
        return () => {
            active = false
            controller.abort()
            const s = current.current
            if (s) {
                s.closed = true
                s.socket?.close()
                releaseMic(s)
            }
            unlock?.()
        }
    }, [token])

    function stop(s: Session) {
        if (s.node) {
            setPhase('saving')
            s.node.port.postMessage('stop')
        }
    }

    function connect(replay = false) {
        const s: Session =
            replay && current.current
                ? current.current
                : {
                    id: crypto.randomUUID(),
                    at: new Date().toISOString(),
                    frames: [],
                    next: 0,
                    waiting: true,
                    stopped: false,
                    finishSent: false,
                    closed: false,
                }
        current.current = s
        s.next = 0
        s.waiting = true
        s.finishSent = false
        setPhase('connecting')
        setMessage('')
        const ws = new WebSocket(
            `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/v2/realtime`,
        )
        s.socket = ws
        ws.onopen = () =>
            ws.send(
                JSON.stringify({v: 1, token, session_id: s.id, recorded_at: s.at, sample_rate: 16000, channels: 1}),
            )
        ws.onmessage = async (e) => {
            if (s.closed) return
            const m = JSON.parse(e.data)
            if (m.type === 'ready') {
                s.waiting = false
                if (replay) {
                    setPhase('saving')
                    pump(s)
                    return
                }
                try {
                    s.spool = await LiveSpool.create(token, s.id, s.at)
                    if (s.closed || ws.readyState !== WebSocket.OPEN) {
                        await s.spool.remove()
                        return
                    }
                    s.stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1}, video: false})
                    if (s.closed || ws.readyState !== WebSocket.OPEN) {
                        releaseMic(s)
                        return
                    }
                    const ctx = new AudioContext({sampleRate: 16000})
                    s.ctx = ctx
                    if (ctx.sampleRate !== 16000) throw Error('sample-rate')
                    await ctx.audioWorklet.addModule('/live-pcm.js')
                    if (s.closed || ws.readyState !== WebSocket.OPEN) {
                        releaseMic(s)
                        return
                    }
                    const node = new AudioWorkletNode(ctx, 'openlife-pcm', {numberOfOutputs: 0})
                    s.node = node
                    node.port.onmessage = ({data}) => {
                        if (s.closed) return
                        if (data === null) {
                            s.stopped = true
                            releaseMic(s)
                            if (!s.frames.length) {
                                ws.close()
                                return
                            }
                        } else if (s.frames.length < 240) {
                            const n = s.frames.length
                            s.frames.push(data)
                            s.writes = (s.writes ?? Promise.resolve())
                                .then(() => s.spool!.append(n, data))
                                .catch(() => {
                                    if (!s.closed) {
                                        setMessage('Не все кадры сохранены на устройстве. Скачайте WAV перед выходом.')
                                        stop(s)
                                    }
                                })
                            setSeconds(Math.floor(s.frames.reduce((t, f) => t + f.byteLength, 0) / 32000))
                            if (s.frames.length === 240) stop(s)
                        }
                        pump(s)
                    }
                    ctx.createMediaStreamSource(s.stream).connect(node)
                    await ctx.resume()
                    setPhase('recording')
                    setMessage(m.asr ? 'Оконная расшифровка включена.' : 'Доступна запись; оконный ASR не разрешён.')
                } catch {
                    releaseMic(s)
                    ws.close()
                    setMessage('Не удалось начать запись микрофона.')
                }
            } else if (m.type === 'ack' || m.type === 'resend') {
                s.waiting = false
                s.next = m.next_seq
                pump(s)
            } else if (m.type === 'interim') setSegments(m.segments)
            else if (m.type === 'proposals')
                setProposals((p) => ({
                    ...p,
                    ...Object.fromEntries(m.items.map((it: { id: string; text: string }) => [it.id, it.text])),
                }))
            else if (m.type === 'priority') setPriority(m.ids)
            else if (m.type === 'review_expired') setMessage('Окно изменилось — подтвердите актуальный текст.')
            else if (m.type === 'interim_unavailable')
                setMessage('Оконная расшифровка недоступна. Аудио продолжает записываться.')
            else if (m.type === 'receipt') {
                s.closed = true
                setReceipt(m.recording_id)
                setPhase('received')
                s.frames = []
                await s.writes
                await s.spool?.remove().catch(() => {
                })
            }
        }
        ws.onclose = () => {
            if (s.closed || s.socket !== ws) return
            releaseMic(s)
            s.stopped = true
            setPhase(s.spool || s.frames.length ? 'retry' : 'idle')
            setMessage(
                s.frames.length
                    ? 'Соединение прервано. Повторите отправку или скачайте доступные кадры.'
                    : 'Захват не начат. Проверьте согласие, доступ к микрофону и доступность сервера.',
            )
        }
    }

    return (
        <section className="page">
            <h1>Живой разговор</h1>
            <p>Перед записью сообщите об этом участникам. Сеанс до четырёх минут.</p>
            <p role="status">
                {phase === 'recording'
                    ? `Идёт запись · ${seconds} с`
                    : phase === 'saving'
                        ? 'Завершаем запись…'
                        : phase === 'received'
                            ? 'Аудио принято сервером.'
                            : message}
            </p>
            {phase === 'recording' && <p>{message}</p>}
            {phase === 'idle' && (
                <button className="solid" onClick={() => connect()}>
                    Начать запись
                </button>
            )}
            {phase === 'connecting' && <p>Подключение…</p>}
            {phase === 'recovering' && (
                <p>Проверяем локальную копию. Если запись открыта в другой вкладке, сначала закройте её.</p>
            )}
            {phase === 'recording' && (
                <button className="solid" onClick={() => current.current && stop(current.current)}>
                    Остановить
                </button>
            )}
            {phase === 'retry' && (
                <>
                    <button disabled={!current.current?.frames.length} onClick={() => connect(true)}>
                        Повторить отправку
                    </button>
                    <button
                        disabled={!current.current?.frames.length}
                        onClick={() => current.current && saveWav(current.current.frames)}
                    >
                        Скачать доступные кадры WAV
                    </button>
                    <button
                        onClick={async () => {
                            if (!confirm('Удалить локальную копию?')) return
                            await current.current?.writes
                            await current.current?.spool?.remove()
                            current.current = null
                            setPhase('idle')
                            setMessage('')
                        }}
                    >
                        Удалить локальную копию
                    </button>
                </>
            )}
            {segments.length > 0 && (
                <div>
                    <h2>Последнее окно · предварительно</h2>
                    {segments.map((s) => (
                        <p key={s.id}>{s.text}</p>
                    ))}
                    {phase === 'recording' && (
                        <button
                            onClick={() => {
                                current.current?.socket?.send(
                                    JSON.stringify({type: 'confirm_segments', ids: segments.map((s) => s.id)}),
                                )
                                setSegments([])
                            }}
                        >
                            Подтвердить текст для подсказок
                        </button>
                    )}
                </div>
            )}
            {Object.entries(proposals).map(([id, text]) => (
                <p key={id}>
                    {priority.includes(id) ? 'В приоритете' : 'Предложение'} · {text}
                </p>
            ))}
            {receipt && (
                <button onClick={() => navigate('/app/conversations/' + receipt)}>Открыть обработку</button>
            )}
        </section>
    )
}
