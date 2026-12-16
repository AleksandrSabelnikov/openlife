import {useEffect, useRef, useState} from 'react'
import {ArrowRight, AudioLines, Check, Download, FileText, MessagesSquare, Pencil, Users} from 'lucide-react'
import {AudioNotebook} from './AudioNotebook'
import './landing.css'

export const moments = [
    {time: '00:12', speaker: 'Аня', quote: 'Давайте откроем выставку в субботу, 18 мая, в полдень', label: 'Решение', text: 'Открытие выставки — 18 мая в 12:00'},
    {time: '01:24', speaker: 'Миша', quote: 'Я подготовлю афишу и отправлю её в печать до среды', label: 'Поручение', text: 'Миша отправит афишу в печать до среды'},
    {time: '02:36', speaker: 'Аня', quote: 'А кто встретит гостей у входа? Давайте решим завтра', label: 'Открытый вопрос', text: 'Кто встретит гостей у входа?'},
]

export function MeetingExample({jump}: {jump?: {index:number}}) {
    const [transcript, setTranscript] = useState(false)
    const [active, setActive] = useState<number>()
    const [notes, setNotes] = useState(() => moments.map(m => m.text))
    const [draft, setDraft] = useState<string[]>()
    const sheet = useRef<HTMLElement>(null)

    useEffect(() => {
        if (!jump) return
        setActive(jump.index)
        setTranscript(true)
        const row = sheet.current?.querySelectorAll<HTMLButtonElement>('.sample-row button')[jump.index]
        row?.focus({preventScroll:true})
        row?.scrollIntoView({block:'center'})
    }, [jump])

    function download() {
        const content = moments.map((m, i) => `${m.label} · ${m.time}\n${notes[i]}\n${m.speaker}: «${m.quote}»`)
        const file = new Blob(['\uFEFFОткрытие выставки — пример OpenLife\n\n', content.join('\n\n')], {type:'text/plain;charset=utf-8'})
        const link = document.createElement('a')
        link.download = 'OpenLife — Открытие выставки.txt'
        link.href = URL.createObjectURL(file)
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }

    return <section ref={sheet} className="sample-sheet" id="example" aria-label="Пример встречи">
        <div className="sample-top">
            <div>
                <span className="sample-tag"><span/> Пример встречи</span>
                <h2>Открытие выставки</h2>
            </div>
            <span className="sample-meta"><Users size={16}/> Аня и Миша</span>
        </div>
        <div className="sample-switch" role="group" aria-label="Вид встречи">
            <button aria-pressed={!transcript} onClick={() => setTranscript(false)}><FileText size={17}/>Протокол</button>
            <button aria-pressed={transcript} onClick={() => setTranscript(true)}><MessagesSquare size={17}/>Расшифровка</button>
        </div>
        <div aria-live="polite">
            {moments.map((moment, index) => <div key={moment.time}
                className={'sample-row' + (active === index ? ' selected' : '')}>
                <button aria-label={`${transcript ? 'Пункт протокола' : 'Исходная реплика'} ${moment.time}`}
                    onClick={() => {setActive(index); setTranscript(!transcript)}}>{moment.time}</button>
                <div>
                    <strong>{transcript ? moment.speaker : moment.label}</strong>
                    {draft && !transcript
                        ? <textarea aria-label={moment.label} rows={2} maxLength={500} value={draft[index]}
                            onChange={e => setDraft(draft.map((text, i) => i === index ? e.target.value : text))}/>
                        : <p key={String(transcript)}>{transcript ? moment.quote : notes[index]}</p>}
                </div>
            </div>)}
        </div>
        <div className="sample-controls">
            {draft ? <>
                <button className="sample-primary" disabled={draft.some(text => !text.trim())}
                    onClick={() => {setNotes(draft.map(text => text.trim())); setDraft(undefined); setTranscript(false)}}>
                    <Check size={16}/>Применить
                </button>
                <button onClick={() => {setDraft(undefined); setTranscript(false)}}>Отменить</button>
            </> : <>
                <button className="sample-primary" onClick={() => {setTranscript(false); setDraft(notes)}}>
                    <Pencil size={15}/>Изменить протокол
                </button>
                <button onClick={download}><Download size={16}/>Скачать TXT</button>
            </>}
        </div>
        <p className="sample-hint">{draft ? 'Правки останутся в этой вкладке до перезагрузки — скачайте текст, чтобы сохранить их'
            : `Нажмите на время, чтобы ${transcript ? 'вернуться к пункту протокола' : 'увидеть исходную реплику'}`}</p>
    </section>
}

export function ExamplePage({signedIn}: {signedIn: boolean}) {
    useInitialSection()
    return <main className="public-site standalone-example">
        <header className="site-header">
            <a className="site-logo" href="/"><AudioLines size={30}/>OpenLife</a>
            <a href={signedIn ? '/app' : '/'}>{signedIn ? 'В кабинет' : 'На главную'} <ArrowRight size={17}/></a>
        </header>
        <MeetingExample/>
        <AudioNotebook/>
    </main>
}

export function useInitialSection() {
    useEffect(() => {
        const id = location.hash.slice(1)
        if (!id) return
        const section = document.getElementById(id)
        if (!section?.closest('.public-site')) return
        let cancelled = false
        void document.fonts.ready.then(() => {
            if (!cancelled && location.hash === `#${id}`) section.scrollIntoView({behavior:'instant'})
        })
        return () => { cancelled = true }
    }, [])
}
