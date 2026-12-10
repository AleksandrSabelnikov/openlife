import {SectionSkeleton} from '../motion/components'
import {useEffect, useState} from 'react'
import {fmtStamp, v2} from '../api'
import {navigate} from '../router'

const tracks = {
    conversation: 'Разговоры',
    moment: 'Моменты',
    event: 'События',
    decision: 'Решения',
    task: 'Задачи',
    memory: 'Память',
}
type Item = {
    track: keyof typeof tracks
    id: string
    at: string
    label: string
    status: string | null
    recording_id: string
    start: number | null
}
type Page = { items: Item[]; next: Record<string, string> | null }

function day(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function span(n: number) {
    const end = new Date(),
        start = new Date(end)
    if (n === 0) {
        start.setDate(1)
        end.setMonth(end.getMonth() + 1, 0)
    } else start.setDate(start.getDate() - n + 1)
    return {start: day(start), end: day(end)}
}

export function LifeTimeline({token}: { token: string }) {
    const [range, setRange] = useState(() => span(new URLSearchParams(location.search).has('today') ? 1 : 7))
    const [track, setTrack] = useState(() => {
        const t = new URLSearchParams(location.search).get('track') ?? '';
        return Object.hasOwn(tracks, t) ? t : ''
    })
    const [cursor, setCursor] = useState<Record<string, string> | null>(null)
    const [page, setPage] = useState<Page>({items: [], next: null})
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [version, setVersion] = useState(0)
    const filter = (r: typeof range, t: string) => {
        setRange(r)
        setTrack(t)
        setCursor(null)
        setPage({items: [], next: null})
    }
    useEffect(() => {
        const abort = new AbortController()
        const start = new Date(range.start + 'T00:00:00'),
            end = new Date(range.end + 'T00:00:00')
        end.setDate(end.getDate() + 1)
        if (!(start < end) || end.getTime() - start.getTime() > 366 * 86400000) {
            setError('Выберите период не длиннее года.')
            setBusy(false)
            return
        }
        const q = new URLSearchParams({
            since: start.toISOString(),
            until: end.toISOString(),
            ...(track ? {track} : {}),
            ...cursor,
        })
        setBusy(true)
        setError('')
        void v2<Page>(token, '/life/timeline?' + q, {signal: abort.signal})
            .then((d) => {
                if (!abort.signal.aborted)
                    setPage((p) => ({items: cursor ? [...p.items, ...d.items] : d.items, next: d.next}))
            })
            .catch(() => {
                if (!abort.signal.aborted) setError('Не удалось загрузить хронологию.')
            })
            .finally(() => {
                if (!abort.signal.aborted) setBusy(false)
            })
        return () => abort.abort()
    }, [range, track, cursor, token, version])
    return (
        <section className="page">
            <header className="page-intro"><span className="kicker">СОБЫТИЯ</span><h1>Хронология<span
                className="dot">.</span></h1><p className="muted">Выберите период и откройте нужный момент
                разговора.</p></header>
            <div className="timeline-filters">
                {[
                    [1, 'День'],
                    [7, 'Неделя'],
                    [0, 'Месяц'],
                ].map(([n, label]) => (
                    <button aria-pressed={range.start === span(Number(n)).start && range.end === span(Number(n)).end}
                            className="btn" key={n} onClick={() => filter(span(Number(n)), track)}>
                        {label}
                    </button>
                ))}
                <label>
                    С{' '}
                    <input
                        type="date"
                        value={range.start}
                        onChange={(e) => filter({...range, start: e.target.value}, track)}
                    />
                </label>
                <label>
                    По{' '}
                    <input
                        type="date"
                        value={range.end}
                        onChange={(e) => filter({...range, end: e.target.value}, track)}
                    />
                </label>
                <select aria-label="Дорожка" value={track} onChange={(e) => filter(range, e.target.value)}>
                    <option value="">Все события</option>
                    {Object.entries(tracks).map(([v, label]) => (
                        <option key={v} value={v}>
                            {label}
                        </option>
                    ))}
                </select>
            </div>
            <div className="timeline">
                {page.items.map((row) => (
                    <button
                        key={row.track + row.id}
                        className="search-item"
                        onClick={() =>
                            navigate(
                                '/app/conversations/' +
                                row.recording_id +
                                (row.start !== null ? `?tab=transcript&t=${row.start}` : ''),
                            )
                        }
                    >
            <span className="si-sub">
              {fmtStamp(row.at)} · {tracks[row.track]}
            </span>
                        <span className="si-main">{row.label}</span>
                    </button>
                ))}
            </div>
            {busy && <SectionSkeleton/>}
            <p role="status">
                {error || (busy ? '' : !page.items.length ? 'За этот период событий нет.' : '')}
            </p>
            {error ? (
                <button className="btn" onClick={() => setVersion((v) => v + 1)}>
                    Повторить
                </button>
            ) : page.next ? (
                <button className="btn" disabled={busy} onClick={() => setCursor(page.next)}>
                    Ещё
                </button>
            ) : null}
        </section>
    )
}
