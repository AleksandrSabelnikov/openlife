import {useEffect, useRef, useState} from 'react'
import {Icon} from './icons'

// Themed date/time box: the native <input type="datetime-local"> paints the
// browser's own blue calendar, which breaks the dark theme. Value format:
// local 'YYYY-MM-DDTHH:MM' (same as the old datetime-local input).
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const DAY_MS = 86400000
const p2 = (n: number) => String(n).padStart(2, '0')

export function DateBox({ label, value, onChange, dateOnly = false }: {
    dateOnly?: boolean
    label: string
    value: string
    onChange: (v: string) => void
}) {
    const selected = () => value ? new Date(dateOnly ? `${value}T00:00:00` : value) : new Date()
    const [open, setOpen] = useState(false)
    const [view, setView] = useState(() => {
        const d = selected()
        return {y: d.getFullYear(), m: d.getMonth()}
    })
    const [focus, setFocus] = useState(() => {
        const d = selected()
        return new Date(d.getFullYear(), d.getMonth(), d.getDate())
    })
    const root = useRef<HTMLDivElement>(null)
    const grid = useRef<HTMLDivElement>(null)

    const d = selected()
    const selDate = new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const now = new Date()
    const trigger = useRef<HTMLButtonElement>(null)
    const close = () => {setOpen(false); trigger.current?.focus()}

    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close()
        }
        const onDown = (e: MouseEvent) => {
            if (!root.current?.contains(e.target as Node)) setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        document.addEventListener('mousedown', onDown)
        return () => {
            document.removeEventListener('keydown', onKey)
            document.removeEventListener('mousedown', onDown)
        }
    }, [open])

    const emit = (day: Date, h: number, min: number) => {
        const date = `${day.getFullYear()}-${p2(day.getMonth() + 1)}-${p2(day.getDate())}`
        onChange(dateOnly ? date : `${date}T${p2(h)}:${p2(min)}`)
        if (dateOnly) close()
    }

    const pickDay = (day: Date) => {
        emit(day, d.getHours(), d.getMinutes())
    }

    const move = (delta: number) => {
        const next = new Date(focus.getTime() + delta * DAY_MS)
        const nv = {y: next.getFullYear(), m: next.getMonth()}
        setView(nv)
        // DOM focus follows the highlighted cell (roving).
        const first = new Date(nv.y, nv.m, 1)
        const off = (first.getDay() + 6) % 7
        const start = new Date(first.getTime() - off * DAY_MS)
        const idx = Math.round((next.getTime() - start.getTime()) / DAY_MS)
        requestAnimationFrame(() => {
            grid.current?.querySelector<HTMLButtonElement>(`button[data-i="${idx}"]`)?.focus()
        })
    }

    const first = new Date(view.y, view.m, 1)
    const cells = Array.from({length: 42}, (_, i) => new Date(first.getFullYear(), first.getMonth(), 1 - ((first.getDay() + 6) % 7) + i))
    const hours = Array.from({length: 24}, (_, i) => i)
    const minutes = Array.from({length: 12}, (_, i) => i * 5)

    return (
        <div className="dtb" ref={root}>
            <button
                type="button"
                ref={trigger}
                className="dtb-trigger"
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={label}
                onClick={() => {setView({y:d.getFullYear(), m:d.getMonth()}); setOpen(!open)}}
            >
                <span>{value ? `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}${dateOnly ? '' : `  ${p2(d.getHours())}:${p2(d.getMinutes())}`}` : 'Выберите дату'}</span>
                <Icon name="clock" size={14} className="dtb-caret"/>
            </button>
            {open && (
                <div
                    className="dtb-menu"
                    role="dialog"
                    aria-label={label}
                    onKeyDown={e => {
                        const t = e.target as HTMLElement
                        if (!t.classList.contains('dtb-day')) return
                        const delta = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7}[e.key]
                        if (delta === undefined) return
                        e.preventDefault()
                        move(delta)
                    }}
                >
                    <div className="dtb-head">
                        <button type="button" aria-label="Предыдущий месяц"
                                onClick={() => setView(v => v.m === 0 ? {y: v.y - 1, m: 11} : {y: v.y, m: v.m - 1})}>
                            <Icon name="left" size={14}/>
                        </button>
                        <b>{MONTHS[view.m]} {view.y}</b>
                        <button type="button" aria-label="Следующий месяц"
                                onClick={() => setView(v => v.m === 11 ? {y: v.y + 1, m: 0} : {y: v.y, m: v.m + 1})}>
                            <Icon name="right" size={14}/>
                        </button>
                    </div>
                    <div className="dtb-wd">{WD.map(w => <span key={w}>{w}</span>)}</div>
                    <div className="dtb-grid" ref={grid}>
                        {cells.map((c, i) => (
                            <button
                                key={i}
                                type="button"
                                data-i={i}
                                className={'dtb-day' + (c.getMonth() !== view.m ? ' out' : '')
                                    + (c.getMonth() === now.getMonth() && c.getFullYear() === now.getFullYear() && c.getDate() === now.getDate() ? ' today' : '')
                                    + (value && c.getTime() === selDate.getTime() ? ' on' : '')}
                                aria-label={`${c.getDate()} ${MONTHS[c.getMonth()].toLowerCase()} ${c.getFullYear()}`}
                                aria-pressed={!!value && c.getTime() === selDate.getTime()}
                                onFocus={() => setFocus(new Date(c))}
                                onClick={() => pickDay(c)}
                            >
                                {c.getDate()}
                            </button>
                        ))}
                    </div>
                    {!dateOnly && <><div className="dtb-time" aria-label="Часы">
                        {hours.map(h => (
                            <button key={h} type="button" className={'dtb-chip' + (h === d.getHours() ? ' on' : '')}
                                    onClick={() => emit(selDate, h, d.getMinutes())}>{p2(h)}</button>
                        ))}
                    </div>
                    <div className="dtb-time" aria-label="Минуты">
                        {minutes.map(mn => (
                            <button key={mn} type="button" className={'dtb-chip' + (mn === d.getMinutes() ? ' on' : '')}
                                    onClick={() => emit(selDate, d.getHours(), mn)}>{p2(mn)}</button>
                        ))}
                    </div>
                    </>}
                    <div className="dtb-foot">
                        {dateOnly && value && <button type="button" onClick={() => {onChange(''); close()}}>Очистить</button>}
                        <button type="button" onClick={() => {
                            const t = new Date()
                            setView({y: t.getFullYear(), m: t.getMonth()})
                            emit(new Date(t.getFullYear(), t.getMonth(), t.getDate()), t.getHours(), t.getMinutes())
                        }}>Сегодня</button>
                    </div>
                </div>
            )}
        </div>
    )
}
