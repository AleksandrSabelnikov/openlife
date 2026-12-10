import {useEffect, useRef, useState} from 'react'
import {AudioLines, BookOpen, ChevronDown, FileText, Mic, ShieldCheck} from 'lucide-react'

const guides = [
    [Mic, 'Правила записи', 'Перед включением микрофона сообщите участникам, что разговор будет записан и расшифрован. В мастере встречи подтвердите, что участники уведомлены.'],
    [ShieldCheck, 'Обработка данных', 'Разрешение на обработку аудио задаётся в настройках OpenLife. Аудио расшифровывается на сервере. Архивирование сохраняет встречу; удаление доступно из архива.'],
    [FileText, 'Работа с протоколом', 'Откройте готовую транскрибацию, прослушайте спорные реплики и сопоставьте голоса с участниками. Проверьте поручения и сроки перед утверждением протокола.']
] as const

export function Mark() {
    return <span className="consoleMark"><AudioLines size={22} aria-hidden="true"/></span>
}

export function EntryBackdrop() {
    const ref = useRef<HTMLVideoElement>(null), [reduced, R] = useState(() => matchMedia('(max-width: 700px), (prefers-reduced-motion: reduce)').matches)
    useEffect(() => {
        const m = matchMedia('(max-width: 700px), (prefers-reduced-motion: reduce)'), sync = () => R(m.matches);
        m.addEventListener('change', sync);
        return () => m.removeEventListener('change', sync)
    }, [])
    useEffect(() => {
        const sync = () => {
            if (!ref.current) return;
            if (reduced || document.hidden) ref.current.pause(); else void ref.current.play().catch(() => {
            })
        };
        sync();
        document.addEventListener('visibilitychange', sync);
        return () => document.removeEventListener('visibilitychange', sync)
    }, [reduced])
    const [time, setTime] = useState(0)
    useEffect(() => {
        const video = ref.current
        if (!video || reduced) return
        let frame = 0
        const sync = () => setTime(Math.floor(video.currentTime * 25) / 25)
        const tick = () => {
            sync();
            if (!video.paused) frame = requestAnimationFrame(tick)
        }
        const start = () => {
            cancelAnimationFrame(frame);
            tick()
        }
        video.addEventListener('playing', start)
        video.addEventListener('seeked', sync)
        start()
        return () => {
            cancelAnimationFrame(frame);
            video.removeEventListener('playing', start);
            video.removeEventListener('seeked', sync)
        }
    }, [reduced])
    return <>
        <video ref={ref} className="entryFilm" muted loop playsInline aria-hidden="true"
               poster="/media/rotary-call.webp" preload={reduced ? 'none' : 'metadata'}
               src={reduced ? undefined : '/video/rotary-call-loop.mp4'}/>
        <EntryLive time={reduced ? 11 : time}/></>
}

const liveLines = [[3.8, 'Алло, да, это Анна. Созвон в пять.'], [6, 'Договорились. Пришлёте протокол после встречи?'], [9, 'Конечно. Поручения внесу в общий список.']] as const
const stamp = (time: number) => `00:${String(Math.floor(time)).padStart(2, '0')}`

function EntryLive({time}: { time: number }) {
    return <div className={'entryLive' + (time >= liveLines[0][0] && time < 12.5 ? ' onCall' : '')} aria-hidden="true">
        <div className="liveHead"><span className="liveWave"><i/><i/><i/><i/><i/></span>Расшифровка<b><span
            className="liveDot"/>{stamp(time)}</b></div>
        {liveLines.map(([start, text], i) => {
            const chars = Math.max(0, Math.floor((time - start) * 28))
            return <div key={start} className={'liveRow' + (time >= start ? ' open' : '')}>
                <div>
                    {time >= start &&
                        <p className={'liveLine' + (time < (liveLines[i + 1]?.[0] ?? Infinity) ? ' current' : '')}>
                            <time>{stamp(start)}</time>
                            <span>{text.slice(0, chars)}{chars < text.length && <i className="liveCaret"/>}</span></p>}
                </div>
            </div>
        })}
    </div>
}

function GuideItems() {
    return <>{guides.map(([Icon, title, text]) => <details key={title}>
        <summary><Icon size={16}/>{title}</summary>
        <p>{text}</p></details>)}</>
}

export function GuideDock() {
    const [open, setOpen] = useState(false), host = useRef<HTMLElement>(null), toggle = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (!open) return
        const outside = (e: PointerEvent) => {
            if (!host.current?.contains(e.target as Node)) setOpen(false)
        }
        document.addEventListener('pointerdown', outside)
        return () => document.removeEventListener('pointerdown', outside)
    }, [open])
    return <aside ref={host} className="entryGuides guideDock" aria-label="Справочные материалы"
                  onPointerEnter={e => {
                      if (e.pointerType === 'mouse') setOpen(true)
                  }}
                  onPointerLeave={e => {
                      if (e.pointerType === 'mouse' && !host.current?.contains(document.activeElement)) setOpen(false)
                  }}
                  onBlur={e => {
                      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
                  }}
                  onKeyDown={e => {
                      if (e.key === 'Escape') {
                          setOpen(false);
                          toggle.current?.focus()
                      }
                  }}>
        <button className="guideToggle" ref={toggle} aria-expanded={open} aria-controls="entry-guide-list"
                onClick={() => setOpen(!open)}><BookOpen size={17}/>Документы и правила<ChevronDown size={16}/></button>
        <div id="entry-guide-list" className="guideReveal" inert={!open}>
            <div><GuideItems/></div>
        </div>
    </aside>
}
