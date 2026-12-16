import {createPortal} from 'react-dom'
import {useEffect, useRef, useState} from 'react'
import {v2} from '../../api'
import {Icon} from '../../icons'
import {navigate} from '../../router'
import {ArrowRight, AudioLines, Timer} from 'lucide-react'
import {ConversationList} from './ConversationList'
import {StatsSkeleton} from '../../motion/Skeleton'
import {fmtDurH} from './ConversationCard'
import './home.css'

// Pack the dot field into three paths rather than creating thousands of DOM nodes.
const signal = <svg className="home-wave" viewBox="0 0 460 210" preserveAspectRatio="none" aria-hidden="true">
    {[.3,.55,.88].map((opacity,layer)=><path key={layer} opacity={opacity}
        d={Array.from({length:760},(_,i)=>{
            const x=(i*173.37+layer*67)%460
            const spread=76*Math.sin(x*.022+.7)*(.78+.23*Math.cos(x*.033))
            const y=105+spread*Math.sin(i*9.163+layer)+4*Math.cos(i*13.4)
            return `M${x.toFixed(1)} ${y.toFixed(1)}h.1`
        }).join('')}/>)}
</svg>

export function HomePage({token, onFiles}: {
    token: string; onFiles: (files: File[]) => void
}) {
    const picker = useRef<HTMLInputElement>(null)
    const [drag, setDrag] = useState(false)
    const [stats, setStats] = useState<{count: number; audio_seconds: number} | null>()
    const [version, refreshList] = useState(0)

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
            void v2<{count: number; audio_seconds: number}>(token, `/stats/conversations?${query}`, {signal})
                .then(data => { if (!signal.aborted) setStats(data) })
                .catch(() => { if (!signal.aborted) setStats(null) })
        }
        refresh()
        const recorded = () => { refresh(); refreshList(n => n + 1) }
        window.addEventListener('openlife:recorded', recorded)
        return () => { controller.abort(); window.removeEventListener('openlife:recorded', recorded) }
    }, [token])

    return <>
        <div className="page-intro dash-intro">
            <h1>Мои разговоры</h1>
            <p className="muted">{stats === undefined ? <StatsSkeleton/> : stats?.count ? <>Записей за последние 30 дней: {stats.count}
                {stats.audio_seconds > 0 && <span className="home-duration"><Timer size={15}/>{fmtDurH(stats.audio_seconds)} аудио</span>}</>
                : 'Сохраняйте расшифровки и возвращайтесь к решениям по таймкодам'}</p>
        </div>
        {drag && createPortal(<div className="home-file-overlay" role="status">
            <Icon name="upload" size={54}/>
            <strong>Добавьте аудио или видео</strong>
            <span>Отпустите файл в любом месте окна, чтобы прикрепить его к встрече</span>
        </div>, document.body)}
        <section className="home-capture" aria-labelledby="home-capture-title">
            <input ref={picker} hidden multiple type="file" accept="audio/*,video/*,.mkv,.3gp" onChange={e => {
                if (e.target.files?.length) onFiles(Array.from(e.target.files))
            }}/>
            <div className="home-capture-copy">
                <h2 id="home-capture-title">Новая встреча</h2>
                <p>Подойдут аудио и видео<span className="home-drop-hint"> — перетащите файл сюда</span></p>
                <div className="home-actions">
                    <button className="solid" onClick={() => picker.current?.click()}><Icon name="upload" size={18}/> Прикрепить файл</button>
                    <button onClick={() => navigate('/app/record')}><Icon name="mic" size={18}/> Записать с микрофона</button>
                </div>
            </div>
            {signal}
        </section>
        <section className="home-recent" aria-labelledby="recent-heading">
            <div className="recent-heading">
                <h2 id="recent-heading">Недавние разговоры</h2>
                <a href="/app/conversations">Все записи <ArrowRight size={16}/></a>
            </div>
            <ConversationList key={version} token={token} preview empty={
                <div className="home-first">
                    <AudioLines size={26}/>
                    <div><strong>Здесь появится первая встреча</strong>
                        <p>Пока можно посмотреть, как связаны протокол и реплики участников</p></div>
                    <a href="/example">Открыть пример <ArrowRight size={16}/></a>
                </div>
            }/>
        </section>
    </>
}
