import {useEffect, useRef, useState} from 'react'
import {AudioLines, Check, Download, FileAudio, LockKeyhole, Pause, Pencil, Play, Plus, RotateCcw, RotateCw, X} from 'lucide-react'
import {AudioTimeline} from '../../AudioTimeline'
import {fmtClock as stamp} from '../../api'
import {localMediaUrl} from '../../local-media'

type Note = {id: number; at: number; text: string}

// Decode only short clips. Long meetings keep the streaming player and time ruler.
async function localPeaks(file: File) {
    const decoder = new OfflineAudioContext(1, 1, 8000)
    const buffer = await decoder.decodeAudioData(await file.arrayBuffer())
    const peaks = Array<number>(288).fill(0)
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel)
        for (let i = 0; i < samples.length; i++) {
            const bin = Math.floor(i * peaks.length / samples.length)
            peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]))
        }
    }
    const scale = Math.max(.01, ...peaks)
    return peaks.map(value => Math.sqrt(value / scale))
}

export function AudioNotebook() {
    const picker = useRef<HTMLInputElement>(null)
    const audio = useRef<HTMLAudioElement>(null)
    const serial = useRef(0)
    const [track, setTrack] = useState<{file: File; url: string}>()
    const [duration, setDuration] = useState(0)
    const [playing, setPlaying] = useState(false)
    const [peaks, setPeaks] = useState<number[] | null>(null)
    const [removed, setRemoved] = useState<Note>()
    const [editing, setEditing] = useState<Note>()
    const [notes, setNotes] = useState<Note[]>([])
    const [text, setText] = useState('')
    const [draftAt, setDraftAt] = useState<number>()
    const [position, setPosition] = useState(0)
    const [error, setError] = useState(false)
    const [speed, setSpeed] = useState(1)

    useEffect(() => () => {
        if (track) URL.revokeObjectURL(track.url)
    }, [track])

    useEffect(() => {
        if (!track || !duration || duration > 600 || track.file.size > 20 * 1024 * 1024) return
        let cancelled = false
        void localPeaks(track.file).then(data => {
            if (!cancelled) setPeaks(data)
        }).catch(() => { /* Some formats support playback but not Web Audio decoding. */ })
        return () => { cancelled = true }
    }, [track, duration])

    function choose(file?: File) {
        if ((notes.length || text.trim()) && !window.confirm('Закрыть аудио и удалить заметки? Сначала можно скачать их в TXT')) return
        setTrack(file ? {file, url:localMediaUrl(file)} : undefined)
        setDuration(0)
        setPlaying(false)
        setPeaks(null)
        setRemoved(undefined)
        setEditing(undefined)
        setNotes([])
        setText('')
        setDraftAt(undefined)
        setPosition(0)
        setError(false)
        setSpeed(1)
    }

    function seek(at: number) {
        const el = audio.current
        if (!el) return
        el.currentTime = Math.max(0, Math.min(at, el.duration || at))
        setPosition(el.currentTime)
    }

    function download() {
        const body = notes.map(note => `[${stamp(note.at)}] ${note.text}`).join('\n')
        const link = document.createElement('a')
        link.download = 'OpenLife — заметки.txt'
        link.href = URL.createObjectURL(new Blob([`${track?.file.name}\n\n${body}\n`], {type:'text/plain;charset=utf-8'}))
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }

    return <section className="audio-book" id="notebook" aria-labelledby="book-title">
        <div className="book-tag"><LockKeyhole size={15}/> Только в этой вкладке</div>
        <h2 id="book-title">Заметки к своему аудио</h2>
        <p>Файл остаётся на устройстве — скачайте заметки до перезагрузки страницы</p>
        <input hidden ref={picker} type="file" accept="audio/*" aria-label="Локальный аудиофайл"
               onChange={e => {
                   const file = e.target.files?.[0]
                   if (file) choose(file)
                   e.target.value = ''
               }}/>
        {!track ? <button className="book-pick" onClick={() => picker.current?.click()}>
            <FileAudio size={24}/>Выбрать аудиофайл
        </button> : <>
            <div className="book-track"><AudioLines/><strong>{track.file.name}</strong>
                <button aria-label="Закрыть аудио" onClick={() => choose()}><X size={20}/></button>
            </div>
            {error ? <p role="alert">Браузер не смог открыть запись — закройте её и попробуйте MP3 или WAV</p> : <>
                <audio key={track.url} controls={!duration} hidden={!!duration} ref={audio} src={track.url} aria-label="Моё аудио"
                       onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
                       onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                       onError={() => setError(true)} onTimeUpdate={e => setPosition(e.currentTarget.currentTime)}
                       onRateChange={e => setSpeed(e.currentTarget.playbackRate)}/>
                <AudioTimeline peaks={peaks} duration={duration} current={position} markers={notes.map(n => n.at)} seek={seek}/>
                {duration > 0 && <div className="book-clock"><time>{stamp(position)}</time><time>{stamp(duration)}</time></div>}
                <div className="book-tools">
                    <button onClick={() => seek(position - 10)} aria-label="Назад на 10 секунд"><RotateCcw size={16}/>10</button>
                    {duration > 0 && <button className="book-play" aria-label={playing ? 'Пауза' : 'Слушать'} onClick={() => {
                        const el = audio.current
                        if (!el) return
                        if (el.paused) void el.play().catch(() => { if (el.error) setError(true) })
                        else el.pause()
                    }}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>}
                    <button onClick={() => seek(position + 10)} aria-label="Вперёд на 10 секунд">10<RotateCw size={16}/></button>
                    <button aria-label={`Скорость ${speed}×`} onClick={() => {
                        if (audio.current) audio.current.playbackRate = [1, 1.25, 1.5, 2].find(v => v > speed) ?? 1
                    }}>{speed}×</button>
                </div>
                <form onSubmit={e => {
                    e.preventDefault()
                    if (!audio.current || !text.trim()) return
                    const note = {id:serial.current++, at:draftAt ?? audio.current.currentTime, text:text.trim()}
                    setNotes(prev => [...prev, note].sort((a,b) => a.at - b.at))
                    setText('')
                    setDraftAt(undefined)
                }}>
                    <time>{stamp(draftAt ?? position)}</time>
                    <input aria-label="Заметка" placeholder="Новая заметка" maxLength={500}
                           value={text} onChange={e => {
                               setDraftAt(e.target.value ? draftAt ?? audio.current?.currentTime : undefined)
                               setText(e.target.value)
                           }}/>
                    <button aria-label="Добавить заметку" disabled={!text.trim()}><Plus size={20}/></button>
                </form>
            </>}
            {notes.map(note => editing?.id === note.id ? <form key={note.id} className="book-edit" onSubmit={e => {
                e.preventDefault()
                if (!editing.text.trim()) return
                setNotes(notes.map(n => n.id === editing.id ? {...n, text:editing.text.trim()} : n))
                setEditing(undefined)
            }}>
                <time>{stamp(note.at)}</time>
                <input autoFocus aria-label="Текст заметки" maxLength={500} value={editing.text}
                       onChange={e => setEditing({...editing, text:e.target.value})}
                       onKeyDown={e => { if (e.key === 'Escape') setEditing(undefined) }}/>
                <button aria-label="Сохранить заметку" disabled={!editing.text.trim()}><Check size={16}/></button>
                <button type="button" aria-label="Отменить правку" onClick={() => setEditing(undefined)}><X size={16}/></button>
            </form> : <div className="book-note" key={note.id}>
                <button onClick={() => seek(note.at)} disabled={error}><time>{stamp(note.at)}</time></button>
                <span>{note.text}</span>
                <button aria-label={`Изменить заметку ${stamp(note.at)}`} disabled={!!editing} onClick={() => setEditing(note)}><Pencil size={15}/></button>
                <button aria-label={`Удалить заметку ${stamp(note.at)}`} onClick={() => {
                    setRemoved(note)
                    setNotes(notes.filter(n => n !== note))
                }}><X size={16}/></button>
            </div>)}
            {removed && <p role="status">Заметка {stamp(removed.at)} удалена <button onClick={() => {
                setNotes([...notes, removed].sort((a,b) => a.at - b.at || a.id - b.id))
                setRemoved(undefined)
            }}>Вернуть</button></p>}
            {!!notes.length && <button className="book-save" disabled={!!editing} onClick={download}><Download size={17}/>Скачать заметки TXT</button>}
        </>}
    </section>
}
