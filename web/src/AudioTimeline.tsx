import {useMemo} from 'react'
import {fmtClock} from './api'
import './audio-timeline.css'

type Props = {
    peaks: number[] | null
    current: number
    duration: number
    markers: number[]
    seek: (time: number) => void
}

export function AudioTimeline({peaks, current, duration, markers, seek}: Props) {
    const path = useMemo(() => {
        if (!peaks?.length) return ''
        const bars = Math.min(144, peaks.length)
        const step = peaks.length / bars
        let d = ''
        for (let i = 0; i < bars; i++) {
            let peak = 0
            for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) {
                peak = Math.max(peak, peaks[j])
            }
            const height = Math.max(1, Math.min(24, Math.round(peak * 24)))
            d += `M${(i + .5) * 576 / bars} ${28 - height}v${height * 2}`
        }
        return d
    }, [peaks])
    if (!(duration > 0 && Number.isFinite(duration))) return null
    const percent = (time: number) => `${Math.max(0, Math.min(100, time / duration * 100))}%`
    return <div className="audio-timeline">
        <svg viewBox="0 0 576 56" preserveAspectRatio="none" aria-hidden="true">
            <path d={path || 'M0 28H576'}/>
            <path d={path || 'M0 28H576'} style={{clipPath:`inset(0 ${percent(duration-current)} 0 0)`}}/>
        </svg>
        {markers.map((at, i) => <i key={i} style={{left:percent(at)}} aria-hidden="true"/>)}
        <span style={{left:percent(current)}} aria-hidden="true"/>
        <input type="range" min={0} max={duration} step="any" value={current}
               aria-label="Позиция воспроизведения" aria-valuetext={`${fmtClock(current)} из ${fmtClock(duration)}`}
               onChange={e => seek(e.currentTarget.valueAsNumber)}
               onKeyDown={e => {
                   if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                   e.preventDefault()
                   const delta = e.shiftKey ? 10 : 1
                   seek(Math.max(0, Math.min(duration, current + (e.key === 'ArrowLeft' ? -delta : delta))))
               }}/>
    </div>
}
