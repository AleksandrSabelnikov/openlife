import {createPortal} from 'react-dom'
import {useEffect, useRef, useState} from 'react'
import {v2} from '../../api'
import {Icon} from '../../icons'
import {navigate} from '../../router'
import './home.css'

export function HomePage({token, onFiles}: {
    token: string; onFiles: (files: File[]) => void
}) {
    const picker = useRef<HTMLInputElement>(null)
    const [drag, setDrag] = useState(false)
    const [count, setCount] = useState<number>()

    useEffect(() => {
        let depth = 0
        const reset = () => { depth = 0; setDrag(false) }
        const enter = (e: DragEvent) => {
            if (!e.dataTransfer?.types.includes('Files')) return
            e.preventDefault()
            depth++
            setDrag(true)
        }
        const over = (e: DragEvent) => {
            if (!e.dataTransfer?.types.includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
        }
        const leave = () => { if (--depth <= 0) reset() }
        const drop = (e: DragEvent) => {
            reset()
            if (!e.dataTransfer?.types.includes('Files')) return
            e.preventDefault()
            if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files))
        }
        const controller = new AbortController()
        const options = {signal: controller.signal}
        window.addEventListener('dragenter', enter, options)
        window.addEventListener('dragover', over, options)
        window.addEventListener('dragleave', leave, options)
        window.addEventListener('drop', drop, options)
        window.addEventListener('dragend', reset, options)
        window.addEventListener('blur', reset, options)
        return () => controller.abort()
    }, [onFiles])

    useEffect(() => {
        let controller: AbortController
        const refresh = () => {
            controller?.abort()
            controller = new AbortController()
            const {signal} = controller
            const now = new Date(), since = new Date(now)
            since.setDate(since.getDate() - 30)
            const query = new URLSearchParams({since: since.toISOString(), until: now.toISOString()})
            void v2<{count: number}>(token, `/stats/conversations?${query}`, {signal})
                .then(data => { if (!signal.aborted) setCount(data.count) })
                .catch(() => { if (!signal.aborted) setCount(undefined) })
        }
        refresh()
        window.addEventListener('openlife:recorded', refresh)
        return () => { controller.abort(); window.removeEventListener('openlife:recorded', refresh) }
    }, [token])

    return <>
        <div className="page-intro dash-intro">
            <h1>Мои разговоры<span className="dot">.</span></h1>
            <p className="muted">{count ? <>Записей за последние 30 дней: {count}. <a href="/app/conversations">Открыть разговоры</a></>
                : 'Сохраняйте расшифровки и возвращайтесь к решениям по таймкодам.'}</p>
        </div>
        {drag && createPortal(<div className="home-file-overlay" role="status">
            <Icon name="upload" size={54}/>
            <strong>Добавьте аудио или видео</strong>
            <span>Отпустите файл в любом месте окна, чтобы прикрепить его к встрече.</span>
        </div>, document.body)}
        <section className="home-capture" aria-labelledby="home-capture-title">
            <input ref={picker} hidden multiple type="file" accept="audio/*,video/*,.mkv,.3gp" onChange={e => {
                if (e.target.files?.length) onFiles(Array.from(e.target.files))
            }}/>
            <div className="home-capture-copy">
                <span className="home-eyebrow"><Icon name="mic" size={14}/> Новая встреча</span>
                <h2 id="home-capture-title">Добавьте запись встречи</h2>
                <p>Выберите аудио или видео. <span className="home-drop-hint">Можно просто перетащить файл в это окно.</span></p>
                <div className="home-actions">
                    <button className="solid" onClick={() => picker.current?.click()}><Icon name="upload" size={18}/> Прикрепить файл</button>
                    <button onClick={() => navigate('/app/record')}><Icon name="mic" size={18}/> Записать с микрофона</button>
                </div>
            </div>
            <div className="home-wave" aria-hidden="true">
                {[22, 38, 62, 32, 74, 100, 54, 80, 46, 26, 42, 18].map((height, i) =>
                    <i key={i} style={{height: `${height}%`, animationDelay: `${i * 24}ms`}}/>)}
            </div>
            <ol className="home-flow" aria-label="Как создаётся протокол">
                <li><Icon name="mic" size={16}/>Запись</li>
                <li><Icon name="transcript" size={16}/>Расшифровка</li>
                <li><Icon name="tasks" size={16}/>Протокол</li>
            </ol>
        </section>
    </>
}
