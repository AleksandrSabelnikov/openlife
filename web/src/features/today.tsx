import {ConversationCard, fmtDurH} from './conversation-card'
import {createPortal} from 'react-dom'
import {useEffect, useMemo, useRef, useState} from 'react'
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts'
import {v2, type Conversation, type DayView} from '../api'
import {cssVar} from '../colors'
import {navigate} from '../router'
import {ErrorState} from '../motion/components'
import {Icon, type IconName} from '../icons'

// The home page is a soft-monochrome bento: one inverted overview card with
// the day's key metrics, a monochrome activity chart, memory/tasks/moments
// feeds and graphite recent-conversation cards. Every value comes from the
// real API; a fresh account gets a compact first-recording composition
// instead of a grid of zeros.

function localDay(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysAgo(n: number): Date {
    const d = new Date()
    d.setDate(d.getDate() - n)
    return d
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// «13 сек» / «43 мин» / «1 ч 23 мин» — the human duration used across the dashboard.
type DayStat = { key: string; label: string; weekday: string; audio: number; count: number }

function buildSeries(convs: Conversation[], days: number): DayStat[] {
    const byDay = new Map<string, { audio: number; count: number }>()
    for (const c of convs) {
        const key = localDay(new Date(c.recorded_at))
        const cur = byDay.get(key) ?? {audio: 0, count: 0}
        cur.audio += c.duration_seconds ?? 0
        cur.count += 1
        byDay.set(key, cur)
    }
    const out: DayStat[] = []
    for (let i = days - 1; i >= 0; i--) {
        const d = daysAgo(i)
        const key = localDay(d)
        const s = byDay.get(key) ?? {audio: 0, count: 0}
        out.push({
            key,
            label: d.toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}).replace(/\./g, ''),
            weekday: d.toLocaleDateString('ru-RU', {weekday: 'short'}),
            audio: s.audio,
            count: s.count,
        })
    }
    return out
}

const BUCKETS = [
    {key: 'morning', label: 'Утро', range: '5–11', color: 'var(--warning)'},
    {key: 'day', label: 'День', range: '11–17', color: 'var(--accent)'},
    {key: 'evening', label: 'Вечер', range: '17–22', color: 'var(--info)'},
    {key: 'night', label: 'Ночь', range: '22–5', color: 'var(--faint)'},
] as const

function bucketOf(h: number): number {
    if (h >= 5 && h < 11) return 0
    if (h >= 11 && h < 17) return 1
    if (h >= 17 && h < 22) return 2
    return 3
}

// Аналитика главной (Обзор / Активность / Неведние разговоры / По времени суток)
// временно выключена — пока не нужна. Вернуть: true.
const SHOW_DASHBOARD = false

export function TodayPage({token, onFiles, prompt = 'Перетащите запись встречи сюда'}: { token: string; onFiles: (files: File[]) => void; prompt?: string }) {
    const picker = useRef<HTMLInputElement>(null)
    const [drag, setDrag] = useState(false)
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
    const [today, setToday] = useState<DayView>()
    const [yesterday, setYesterday] = useState<DayView>()
    const [convs, setConvs] = useState<Conversation[]>()
    const [prevConvs, setPrevConvs] = useState<Conversation[]>([])
    const [err, setErr] = useState('')
    const [ver, refresh] = useState(0)
    const [metric, setMetric] = useState<'audio' | 'count'>('audio')
    // Re-render on theme switch so the chart re-reads CSS variables.
    const [themeVer, setThemeVer] = useState(0)

    useEffect(() => {
        const onTheme = () => setThemeVer(v => v + 1)
        window.addEventListener('openlife:themechange', onTheme)
        return () => window.removeEventListener('openlife:themechange', onTheme)
    }, [])

    useEffect(() => {
        const c = new AbortController()
        setErr('');
        setToday(undefined);
        setYesterday(undefined);
        setConvs(undefined)
        const tzv = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        const now = new Date()
        const since60 = daysAgo(60).toISOString()
        const since30 = daysAgo(30).toISOString()
        const opts = {signal: c.signal}
        Promise.all([
            v2<DayView>(token, `/day?date=${localDay(now)}&tz=${encodeURIComponent(tzv)}`, opts)
                .then(d => {
                    if (!c.signal.aborted) setToday(d)
                }),
            v2<DayView>(token, `/day?date=${localDay(daysAgo(1))}&tz=${encodeURIComponent(tzv)}`, opts)
                .then(d => {
                    if (!c.signal.aborted) setYesterday(d)
                })
                .catch(() => { /* yesterday is only for the delta chips */
                }),
            v2<Conversation[]>(token, `/conversations?since=${encodeURIComponent(since30)}&until=${encodeURIComponent(now.toISOString())}&limit=100`, opts)
                .then(d => {
                    if (!c.signal.aborted) setConvs(d)
                }),
            v2<Conversation[]>(token, `/conversations?since=${encodeURIComponent(since60)}&until=${encodeURIComponent(since30)}&limit=100`, opts)
                .then(d => {
                    if (!c.signal.aborted) setPrevConvs(d)
                })
                .catch(() => { /* previous period is only for the total delta */
                }),
        ]).catch(() => {
            if (!c.signal.aborted) setErr('Не удалось открыть обзор. Проверьте соединение.')
        })
        return () => c.abort()
    }, [token, ver])

    // A finished recording should land on the dashboard without a manual reload.
    useEffect(() => {
        const onRecorded = () => refresh(n => n + 1)
        window.addEventListener('openlife:recorded', onRecorded)
        return () => window.removeEventListener('openlife:recorded', onRecorded)
    }, [])

    const series = useMemo(() => buildSeries(convs ?? [], 30), [convs])
    const totalAudio = series.reduce((s, d) => s + d.audio, 0)
    const totalCount = series.reduce((s, d) => s + d.count, 0)
    const prevAudio = prevConvs.reduce((s, c) => s + (c.duration_seconds ?? 0), 0)
    const prevCount = prevConvs.length

    const dayBuckets = useMemo(() => {
        const b = [0, 0, 0, 0]
        for (const c of today?.conversations ?? []) {
            const dur = c.duration_seconds ?? 0
            if (dur > 0) b[bucketOf(new Date(c.recorded_at).getHours())] += dur
        }
        return b
    }, [today])
    const dayTotal = dayBuckets.reduce((s, v) => s + v, 0)

    const loading = !today && !convs
    const stats = today?.stats
    const dConvs = stats && yesterday ? stats.conversations - yesterday.stats.conversations : null
    const dAudioMin = stats && yesterday ? Math.round((stats.audio_seconds - yesterday.stats.audio_seconds) / 60) : null
    const dMoments = stats && yesterday ? stats.important_moments - yesterday.stats.important_moments : null

    const periodDelta = metric === 'audio' ? (totalAudio - prevAudio) : (totalCount - prevCount)
    const periodPct = metric === 'audio'
        ? (prevAudio > 0 ? Math.round(((totalAudio - prevAudio) / prevAudio) * 100) : null)
        : (prevCount > 0 ? Math.round(((totalCount - prevCount) / prevCount) * 100) : null)

    const recent = (convs ?? []).slice(0, 4)

    return (
        <>
            <div className="page-intro dash-intro">
                <h1>Мои разговоры<span className="dot">.</span></h1>
                <p className="muted">{convs?.length ? `За последние 30 дней: ${convs.length} записей. Выберите разговор, чтобы открыть расшифровку и протокол.` : convs ? 'Добавьте первую встречу: прикрепите файл или запишите разговор с микрофона.' : 'Записи встреч, расшифровки и протоколы.'}</p>
            </div>


            {drag && createPortal(<div className="home-file-overlay" role="status">
                <Icon name="upload" size={54}/>
                <strong>Добавьте аудио или видео</strong>
                <span>Отпустите файл в любом месте окна, чтобы прикрепить его к встрече.</span>
            </div>, document.body)}
            <section className="file-area home-drop" aria-label="Добавить запись">
                <input ref={picker} hidden multiple type="file" accept="audio/*,video/*,.mkv,.3gp" onChange={e => {
                    if (e.target.files?.length) onFiles(Array.from(e.target.files))
                }}/>
                <h2>{prompt}</h2>
                <button className="solid" onClick={() => picker.current?.click()}>Прикрепить файл</button>
                <button onClick={() => navigate('/app/record')}>Записать с микрофона</button>
            </section>
            {SHOW_DASHBOARD && err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}

            {SHOW_DASHBOARD && (loading
                ? (
                    <div className="dash-skel" role="status" aria-label="Загружаем обзор">
                        <div className="kpi-row">{[0, 1, 2, 3].map(i => <div key={i} className="skel kpi-skel"/>)}</div>
                        <div className="dash-cols">
                            <div className="skel chart-skel"/>
                            <div className="dash-side">
                                <div className="skel side-skel"/>
                                <div className="skel side-skel"/>
                            </div>
                        </div>
                    </div>
                )
                : !convs?.length ? null
                    : (
                        <>
                            {/* Row 1: inverted overview with key metrics + monochrome activity chart. */}
                            <div className="bento bento-3">
                                <section className="panel inverted span-2" aria-label="Обзор разговоров">
                                    <header className="panel-head">
                                        <h2>Обзор</h2>
                                        <span className="panel-note">сегодня</span>
                                        <a className="view-all" href="/app/conversations" onClick={e => {
                                            e.preventDefault();
                                            navigate('/app/conversations')
                                        }}>Разговоры<Icon name="right" size={11}/></a>
                                    </header>
                                    <div className="kpi-grid-2">
                                        <Kpi icon="chat" label="Разговоры"
                                             value={stats ? String(stats.conversations) : '—'}
                                             delta={dConvs} sub="vs вчера"/>
                                        <Kpi icon="clock" label="Аудио"
                                             value={stats && !today?.conversations.some(c => c.duration_seconds == null) ? fmtDurH(stats.audio_seconds) : '—'}
                                             delta={dAudioMin} deltaUnit=" мин" sub="vs вчера"/>
                                        <Kpi icon="tasks" label="Подтверждено задач"
                                             value={stats ? String(stats.tasks_confirmed) : '—'}
                                             sub={stats ? `из ${stats.tasks_suggested} предложенных` : ''}/>
                                        <Kpi icon="flag" label="Важные моменты"
                                             value={stats ? String(stats.important_moments) : '—'}
                                             delta={dMoments} sub="vs вчера"/>
                                    </div>
                                </section>

                                <section className="panel" aria-label="Активность за 30 дней">
                                    <header className="panel-head">
                                        <h2>Активность</h2>
                                        <div className="chart-tabs" role="group" aria-label="Метрика">
                                            <button className={metric === 'audio' ? 'on' : ''}
                                                    onClick={() => setMetric('audio')}>Аудио
                                            </button>
                                            <button className={metric === 'count' ? 'on' : ''}
                                                    onClick={() => setMetric('count')}>Разговоры
                                            </button>
                                        </div>
                                    </header>
                                    <ActivityChart series={series} metric={metric} themeVer={themeVer}/>
                                    <footer className="chart-foot">
                                        <span className="cf-legend"><i
                                            className="cf-dot"/>{metric === 'audio' ? 'Аудио, минут' : 'Разговоров в день'} · 30 дней</span>
                                        <span className="cf-total">
                      Итого: <strong>{metric === 'audio' ? fmtDurH(totalAudio) : `${totalCount}`}</strong>
                                            {periodPct != null && periodDelta !== 0 && (
                                                <span className={`chip ${periodDelta > 0 ? 'up' : 'down'}`}>
                          <Icon name={periodDelta > 0 ? 'trend-up' : 'trend-down'} size={11}/>
                                                    {periodDelta > 0 ? '+' : '−'}{Math.abs(periodPct)}%
                        </span>
                                            )}
                                            <span className="cf-vs">vs прошлый период</span>
                    </span>
                                    </footer>
                                </section>
                            </div>

                            {/* Row 3: recent conversations on graphite cards + time-of-day split. */}
                            <div className="bento bento-2">
                                <section className="panel" aria-label="Недавние разговоры">
                                    <header className="panel-head">
                                        <h2>Недавние разговоры</h2>
                                        <span className="panel-note">30 дней</span>
                                        <a className="view-all" href="/app/conversations" onClick={e => {
                                            e.preventDefault();
                                            navigate('/app/conversations')
                                        }}>Все<Icon name="right" size={11}/></a>
                                    </header>
                                    {recent.length === 0
                                        ? <p className="panel-empty">Добавьте первый разговор — он появится здесь.</p>
                                        : (
                                            <div className="conv-grid">
                                                {recent.map(c => <ConversationCard key={c.id} c={c} tone="inverted"/>)}
                                            </div>
                                        )}
                                </section>

                                <section className="panel" aria-label="По времени суток">
                                    <header className="panel-head"><h2>По времени суток</h2><span
                                        className="panel-note">сегодня</span></header>
                                    <Donut buckets={dayBuckets} total={dayTotal}/>
                                </section>
                            </div>
                        </>
                    ))}
        </>
    )
}

function Kpi({icon, label, value, sub, delta, deltaUnit = ''}: {
    icon: IconName; label: string; value: string; sub?: string
    delta?: number | null; deltaUnit?: string
}) {
    return (
        <button className="kpi" style={{textAlign: 'left'}}
                onClick={() => navigate('/app/timeline?today=1&track=' + (icon === 'flag' ? 'moment' : icon === 'tasks' ? 'task' : 'conversation'))}>
            <span className="kpi-ico"><Icon name={icon} size={19}/></span>
            <span className="kpi-label">{label}</span>
            <span className="kpi-val">
        {value}
                {delta != null && (delta !== 0
                    ? (
                        <span className={`chip ${delta > 0 ? 'up' : 'down'}`}>
              <Icon name={delta > 0 ? 'trend-up' : 'trend-down'} size={11}/>
                            {delta > 0 ? '+' : '−'}{Math.abs(delta)}{deltaUnit}
            </span>
                    )
                    : <span className="chip flat">±0</span>)}
      </span>
            <span className="kpi-sub">{sub}</span>
        </button>
    )
}

/* Monochrome area chart (Recharts). Colors are read from CSS variables so
   the chart follows the theme; re-read on openlife:themechange. */
function ActivityChart({series, metric, themeVer}: { series: DayStat[]; metric: 'audio' | 'count'; themeVer: number }) {
    const data = useMemo(
        () => series.map(d => ({
            key: d.key,
            label: d.label,
            value: metric === 'audio' ? Math.round(d.audio / 60) : d.count
        })),
        [series, metric],
    )
    // Empty only when there is no data on either axis (a zero-length recording
    // still counts as a conversation).
    const empty = series.every(d => d.audio === 0 && d.count === 0)
    const ink = cssVar('--ink')
    const grid = cssVar('--border-subtle')
    const faint = cssVar('--faint')

    if (empty) {
        return (
            <div className="chart-empty" role="img" aria-label="Пока нет активности">
                <p>Пока нет активности за 30 дней.</p>
            </div>
        )
    }
    void themeVer
    return (
        <div className="chart-recharts">
            <ResponsiveContainer width="100%" height={216}>
                <AreaChart data={data} margin={{top: 8, right: 4, bottom: 0, left: 0}}>
                    <defs>
                        <linearGradient id="activityFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={ink} stopOpacity={0.20}/>
                            <stop offset="100%" stopColor={ink} stopOpacity={0}/>
                        </linearGradient>
                    </defs>
                    <CartesianGrid stroke={grid} vertical={false}/>
                    <XAxis dataKey="label" interval={4} tick={{fill: faint, fontSize: 11}} tickLine={false}
                           axisLine={false}/>
                    <YAxis tick={{fill: faint, fontSize: 11}} tickLine={false} axisLine={false} width={30}
                           allowDecimals={false}/>
                    <Tooltip cursor={{stroke: grid, strokeWidth: 1}} content={<ChartTip metric={metric}/>}/>
                    <Area type="monotone" dataKey="value" name={metric === 'audio' ? 'Аудио' : 'Разговоры'}
                          stroke={ink} strokeWidth={2} fill="url(#activityFill)" dot={false}
                          activeDot={{r: 4, fill: ink, stroke: 'none'}}/>
                </AreaChart>
            </ResponsiveContainer>
        </div>
    )
}

type TipProps = {
    active?: boolean
    payload?: Array<{ payload?: { label: string; value: number } }>
    metric: 'audio' | 'count'
}

function ChartTip({active, payload, metric}: TipProps) {
    const row = payload?.[0]?.payload
    if (!active || !row) return null
    return (
        <div className="chart-tip-static">
            <strong>{row.label}</strong>
            <span>{metric === 'audio' ? `${row.value} мин аудио` : `${row.value} разговор(а)`}</span>
        </div>
    )
}

function Donut({buckets, total}: { buckets: number[]; total: number }) {
    const R = 42
    const C = 2 * Math.PI * R
    let acc = 0
    const segs = BUCKETS.map((b, i) => {
        const frac = total > 0 ? buckets[i] / total : 0
        const seg = {...b, frac, offset: acc}
        acc += frac
        return seg
    })
    const top = segs.reduce((a, b) => (b.frac > a.frac ? b : a), segs[0])
    return (
        <div className="donut-row">
            <div className="donut" role="img" aria-label="Распределение аудио по времени суток">
                <svg viewBox="0 0 100 100" width="116" height="116" aria-hidden="true">
                    <circle cx="50" cy="50" r={R} fill="none" stroke="var(--fill)" strokeWidth="11"/>
                    {segs.filter(s => s.frac > 0).map(s => (
                        <circle key={s.key} cx="50" cy="50" r={R} fill="none" stroke={s.color} strokeWidth="11"
                                strokeDasharray={`${s.frac * C} ${C}`} strokeDashoffset={-s.offset * C}/>
                    ))}
                </svg>
                <div className="donut-center">
                    <strong>{total > 0 ? `${Math.round(top.frac * 100)}%` : '—'}</strong>
                    <span>{total > 0 ? top.label : 'нет данных'}</span>
                </div>
            </div>
            <ul className="donut-legend">
                {BUCKETS.map((b, i) => (
                    <li key={b.key} className="dl-row">
                        <span className="dl-pct">{total > 0 ? Math.round((buckets[i] / total) * 100) : 0}%</span>
                        <i className="dl-dot" style={{background: b.color}}/>
                        <span className="dl-label">{b.label}<span className="dl-range">{b.range}</span></span>
                        <span className="dl-val">{fmtDurH(buckets[i])}</span>
                    </li>
                ))}
            </ul>
        </div>
    )
}
