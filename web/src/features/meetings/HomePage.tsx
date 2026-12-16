import {createPortal} from 'react-dom'
import {useEffect, useRef, useState} from 'react'
import {v2} from '../../api'
import {Icon} from '../../icons'
import {navigate} from '../../router'
import {ArrowRight, AudioLines, Timer} from 'lucide-react'
import {ConversationList} from './ConversationList'
import {BriefingSkeleton, StatsSkeleton} from '../../motion/Skeleton'
import {greeting, Recap, Reminders, Review, useBriefing} from './Briefing'
import {fmtDurH} from './ConversationCard'
import './home.css'

function PixelWave() {
    const ref = useRef<HTMLCanvasElement>(null)
    useEffect(() => {
        const canvas = ref.current
        const ctx = canvas?.getContext('2d')
        if (!canvas || !ctx) return
        const motion = matchMedia('(prefers-reduced-motion: reduce)')
        let frame = 0, last = 0, t = 0, visible = false
        let width = 0, height = 0, step = 0, size = 0
        // Stable density per travelling cell: brightness never jumps between frames.
        const noise = Float32Array.from({length:4096}, (_, i) => {
            const n = Math.sin(i*73.17 + 3.19)*43758.5453
            return n - Math.floor(n)
        })
        function paint() {
            if (!ctx || !step) return
            ctx.clearRect(0,0,width,height)
            ctx.fillStyle = '#101012'
            const shift = t * 9
            const rows = Math.floor(Math.min(height * .42, width * .23) / step)
            const cycles = Math.max(14, width / step * .14)
            for (let col = Math.floor(shift); col <= shift + width/step + 1; col++) {
                const x = (col - shift)*step
                const u = x / width
                const phase = u * cycles + t * 1.05
                const envelope = .68 + .24*Math.sin(phase*.56 - t*.8) + .08*Math.sin(phase*1.7)
                const amplitude = rows * envelope * Math.sin(phase)
                const center = height * (.46 + .08*Math.sin(u*6 + t*.65))
                for (let row = -rows; row <= rows; row++) {
                    const seed = noise[(col*137 + row*53) & 4095]
                    const distance = Math.abs(row) - Math.abs(amplitude)
                    if (distance > 4) continue
                    const edge = Math.exp(-Math.abs(distance)*.65)
                    const density = Math.min(.74, Math.max(0, .5 - distance*.09))
                    const light = (density + edge*.62 - seed*.88)*.85
                    if (light <= .02) continue
                    ctx.globalAlpha = Math.min(.9, light)
                    ctx.fillRect(Math.round(x), Math.round(center + row*step - size/2), size, size)
                }
            }
        }
        function tick(now:number) {
            if (last) t += Math.min(now-last, 64)/1000
            last = now
            paint()
            frame = requestAnimationFrame(tick)
        }
        function sync() {
            cancelAnimationFrame(frame)
            last = 0
            if (!visible || document.hidden) return
            paint()
            if (!motion.matches) frame = requestAnimationFrame(tick)
        }
        const resize = new ResizeObserver(() => {
            const ratio = Math.min(devicePixelRatio, 2)
            width = canvas.width = Math.round(canvas.clientWidth * ratio)
            height = canvas.height = Math.round(canvas.clientHeight * ratio)
            step = Math.round((canvas.clientWidth < 520 ? 4 : 6) * ratio)
            size = Math.round(step * .63)
            sync()
        })
        const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync() })
        resize.observe(canvas)
        observer.observe(canvas)
        motion.addEventListener('change',sync)
        document.addEventListener('visibilitychange',sync)
        return () => {
            cancelAnimationFrame(frame)
            resize.disconnect()
            observer.disconnect()
            motion.removeEventListener('change',sync)
            document.removeEventListener('visibilitychange',sync)
        }
    }, [])
    return <canvas className="home-wave" ref={ref} aria-hidden="true"/>
}

export function HomePage({token, onFiles, name}: {
    token: string; onFiles: (files: File[]) => void; name?:string|null
}) {
    const picker = useRef<HTMLInputElement>(null)
    const [drag, setDrag] = useState(false)
    const [stats, setStats] = useState<{count: number; audio_seconds: number} | null>()
    const [version, refreshList] = useState(0)
    const brief = useBriefing(token,version)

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
            <h1>{brief && (brief.conversations || brief.reminders.length || stats?.count)
                ? greeting(brief.hour,name) : 'Мои разговоры'}</h1>
            {!!brief?.conversations && <Recap data={brief}/>}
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
            <PixelWave/>
        </section>
        {brief === undefined ? <BriefingSkeleton/> : !!brief?.reminders.length && <Reminders data={brief}/>}
        {brief && <Review data={brief}/>}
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
