import {toast} from '../toast-store'
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {CSSProperties} from 'react'
import {Conversation, Mark, fmtClock, fmtStamp, json, request, v2} from '../api'
import {describe, useActivity} from '../activity'
import {SectionSkeleton, ErrorState} from '../motion/components'
import {navigate} from '../router'
import {Icon} from '../icons'
import type {IconName} from '../icons'
import {ProcessingTimeline} from '../motion/processing'
import {StreamingIndicator} from '../motion/components'

// ============ Meetings workspace (GET /api/v2/meetings/{id}) ============
// The conversation page and the old Meetings client share one backend object:
// recording + immutable ASR segments + an editable overlay (rows, people,
// protocol, comments). All writes go through /meetings/{id}/changes with an
// optimistic version check.

type WLine = {
    id: string;
    text: string;
    start: number;
    end: number;
    speaker: string;
    sources: string[];
    anchor: string
}
type WPerson = { id: string; first: string; last: string; position: string; organization: string; role: string }
type WRef = { text: string; quote?: string; source: string; start: number; kind?: string; origin?: string }
type WTask = WRef & {
    id: string;
    status: string;
    assignee: string;
    author?: string;
    deadline: string;
    priority: string;
    coassignees?: string[]
}
type ProtocolAction = Omit<WTask, 'start'> & {start: number | null}
type WProtocol = { status?: string; fields?: Record<string, string>; refs?: Record<string, WRef[]>; tasks?: WTask[] }
type WTemplate = { name: string; sections: string[]; required: string[]; analysis: boolean }
type WS = {
    id: string
    title: string
    date: string
    duration: number | null
    status: string
    version: number
    project: string
    organization: string
    archived: boolean
    protocol_status: string | null
    info: {
        description: string;
        analysis: boolean;
        speaker_status?: string;
        auto_protocol_fallback?: boolean;
        auto_protocol_partial?: boolean;
        auto_protocol_not_enabled?: boolean;
        transcript_deleted?: boolean;
        tracks: { name: string; start: number; end: number }[];
        template_spec: WTemplate
    }
    rows: WLine[]
    turns: { start: number; end: number; speaker: string }[]
    participants: WPerson[]
    mapping: Record<string, string>
    tasks: WTask[]
    protocol: WProtocol
    protocol_actions?: ProtocolAction[]
    analysis: WRef[]
    comments: (WRef & { important: boolean })[]
}
type Save = (op: string, data: object) => Promise<void>

const T_STATUS: Record<string, string> = {
    draft: 'Черновик',
    review: 'На проверке',
    approved: 'Утверждён',
    archived: 'Архивирован'
}
const TASK_STATUS: Record<string, string> = {
    suggested: 'Предложено',
    accepted: 'Принято',
    in_progress: 'В работе',
    done: 'Готово',
    dismissed: 'Отклонено',
    cancelled: 'Отменено'
}
const PRIORITY: Record<string, string> = {low: 'Низкий', normal: 'Обычный', high: 'Высокий'}
const KIND: Record<string, string> = {
    summary: 'Итог', goal: 'Цель', agenda: 'Повестка', discussion: 'Обсуждение', decision: 'Решение',
    rejected: 'Отклонено', proposal: 'Предложение', commitment: 'Обязательство', task: 'Поручение',
    deadline: 'Срок', open_question: 'Вопрос', risk: 'Риск', person: 'Упоминание',
    recommendation: 'Рекомендация', agreement: 'Договорённость', next_steps: 'Следующие шаги',
}
const OP_LABEL: Record<string, string> = {
    edit: 'Правка текста',
    split: 'Разделение реплики',
    merge: 'Слияние реплик',
    assign: 'Назначение спикера',
    mapping: 'Группы и участники',
    participant: 'Участники',
    comment: 'Комментарий',
    protocol: 'Протокол',
    generate: 'Генерация протокола',
    structured_protocol: 'Протокол по стенограмме',
    delete_protocol: 'Протокол удалён',
    delete_transcript: 'Расшифровка и протокол удалены',
    model_analysis: 'Анализ модели',
    task: 'Задача',
    archive: 'Архив',
    undo: 'Отмена правки',
}
const ERR_MAP: Record<string, string> = {
    stale_workspace: 'Версия записи изменилась. Обновите страницу перед сохранением.',
    protocol_locked: 'Протокол защищён. Создайте новую редакцию.',
    required_protocol_fields: 'Заполните обязательные поля шаблона перед утверждением.',
    invalid_meeting_edit: 'Не удалось применить правку. Проверьте значения.',
    nothing_to_undo: 'Отменять нечего — история правок пуста.',
    model_consent_required: 'Для этой модели требуется отдельное согласие в настройках.',
    protocol_insufficient_evidence: 'В расшифровке недостаточно данных для протокола.',
    protocol_transcript_too_long: 'Стенограмма слишком длинная для одного прогона. Текущий протокол не изменён.',
    structured_protocol_unavailable: 'Не удалось сформировать протокол по стенограмме. Текущий протокол не изменён.',
    protocol_deleted: 'Протокол удалён.',
    transcript_deleted: 'Расшифровка и протокол удалены.',
    model_unavailable: 'Модель сейчас недоступна. Можно искать по цитатам.',
    recording_not_ready: 'Запись ещё обрабатывается.',
    not_found: 'Разговор не найден или уже удалён.',
}

type Speaker = { label: string; display_name: string | null }
type ConvInfo = {
    recording_id: string; language: string; recorded_at: string
    speakers: Speaker[]; turns: { start: number; end: number; label: string }[]
    segments: { speaker: string | null; display_name: string | null; source: string }[]
    truncated: boolean
}

const errText = (e: unknown) => (e instanceof Error ? (ERR_MAP[e.message] ?? e.message) : '')

export function ConversationDetail({token, id}: { token: string; id: string }) {
    const [title, setTitle] = useState(''), [renaming, setRenaming] = useState(false)
    const [bookmarked, setBookmarked] = useState(false)
    const [info, setInfo] = useState<ConvInfo>()
    const [tab, setTab] = useState<'minutes' | 'transcript' | 'tasks' | 'speakers' | 'history'>(() => {
        const t = new URLSearchParams(window.location.search).get('tab')
        return t !== null && ['minutes', 'transcript', 'tasks', 'speakers', 'history'].includes(t)
            ? (t as 'minutes')
            : 'minutes'
    })
    const [err, setErr] = useState('')
    const [opErr, setOpErr] = useState('')
    const [notice, setNotice] = useState('')
    const [ws, setWs] = useState<WS>()
    const [wsErr, setWsErr] = useState('')
    const [ver, refresh] = useState(0)
    const [busy, setBusy] = useState('')
    const [marks, setMarks] = useState<Mark[]>([])
    const [preferredExport, setExportKind] = useState<'protocol' | 'transcript'>('protocol')
    const protocolDeleted = ws?.protocol.status === 'deleted'
    const transcriptDeleted = ws?.info.transcript_deleted
    const exportKind = protocolDeleted ? 'transcript' : preferredExport
    const [protocolFormat, setProtocolFormat] = useState('docx')
    const [transcriptFormat, setTranscriptFormat] = useState('txt')
    const fmt = exportKind === 'protocol' ? protocolFormat : transcriptFormat
    const [wordStyle, setWordStyle] = useState('classic')
    const [exporting, setExporting] = useState(false)
    const [speakerReviewOpened, setSpeakerReviewOpened] = useState(false)
    useEffect(() => {
        if (tab === 'speakers') setSpeakerReviewOpened(true)
    }, [tab])
    const activity = useActivity(id, token, true)
    const a = activity.snapshot
    const ready = a?.record.status === 'ready'

    useEffect(() => {
        const c = new AbortController()
        setErr('');
        setInfo(undefined)
        void v2<ConvInfo>(token, `/conversations/${id}`, {signal: c.signal})
            .then(d => {
                if (c.signal.aborted) return
                setInfo(d)
                setTitle(d.recorded_at ? new Date(d.recorded_at).toLocaleDateString('ru-RU', {
                    day: 'numeric',
                    month: 'long'
                }) : '')
            })
            .catch(e => {
                if (c.signal.aborted) return
                const processing = ['queued', 'starting', 'downloading', 'normalizing', 'transcribing', 'diarizing', 'extracting', 'embedding', 'saving'].includes(a?.record.status ?? '')
                if (e instanceof Error && e.message === 'not_found' && !processing) setErr('Разговор не найден или уже удалён.')
                else if (!processing) setErr('Не удалось открыть карточку. Проверьте соединение.')
            })
        return () => c.abort()
    }, [token, id, ver, a?.record.status])

    useEffect(() => {
        if (a?.record.status === 'ready') setErr('')
        if (a) setTitle(t => t || (a.record.title ?? ''))
    }, [a?.record.title, a?.record.status])

    useEffect(() => {
        const c = new AbortController()
        void v2<Mark[]>(token, `/conversations/${id}/marks`, {signal: c.signal})
            .then(setMarks).catch(() => {
            })
        void v2<Conversation[]>(token, `/bookmarks`, {signal: c.signal})
            .then(rows => setBookmarked(Array.isArray(rows) ? rows.some(r => r.id === id) : false))
            .catch(() => {
            })
        return () => c.abort()
        // a?.record.status: refetch once the recording moves to a new state, so a
        // mark stored by the recorder lands in the UI without a manual reload.
    }, [token, id, ver, a?.record.status])

    // ---- Workspace (meetings overlay). Classic web uploads get their Meeting
    // row provisioned on first open, so the editor works for all recordings.
    useEffect(() => {
        if (!ready) return
        const c = new AbortController()
        void v2<WS>(token, `/meetings/${id}`, {signal: c.signal})
            .then(d => {
                if (!c.signal.aborted) {
                    setWs(d);
                    setWsErr('')
                }
            })
            .catch(e => {
                if (!c.signal.aborted) {
                    setWs(undefined);
                    setWsErr(errText(e) || 'Редактирование этой записи недоступно.')
                }
            })
        return () => c.abort()
    }, [token, id, ready, ver])

    function reloadWs() {
        // Keep the previous snapshot visible while the fresh one is in flight.
        refresh(n => n + 1)
    }

    async function save(op: string, data: object) {
        if (!ws) return
        setBusy(op)
        setOpErr('')
        try {
            await v2(token, `/meetings/${id}/changes`, json('POST', {version: ws.version, op, data}))
            setNotice(op === 'speaker_review' ? 'Проверка спикеров сохранена.' : op === 'delete_protocol' ? 'Протокол удалён.'
                : op === 'delete_transcript' ? 'Расшифровка и протокол удалены.' : '')
            reloadWs()
        } catch (e) {
            setOpErr(errText(e) || 'Не удалось сохранить изменения.')
        } finally {
            setBusy('')
        }
    }

    // ---- Audio: one hidden <audio> at page level so every tab can seek.
    const audioRef = useRef<HTMLAudioElement>(null)
    const clipEnd = useRef<number | null>(null)
    const [playing, setPlaying] = useState(false)
    const [current, setCurrent] = useState(0)
    const [duration, setDuration] = useState(0)
    const [speed, setSpeed] = useState(1)
    const [peaks, setPeaks] = useState<number[] | null>(null)
    const [audioUrl, setAudioUrl] = useState('')

    useEffect(() => {
        const c = new AbortController()
        setAudioUrl('');
        setCurrent(0);
        setDuration(0);
        setPlaying(false)
        void fetch(`/api/v2/media/${id}/audio`, {headers: {Authorization: `Bearer ${token}`}, signal: c.signal})
            .then(r => (r.ok ? r.blob() : Promise.reject(new Error('unavailable'))))
            .then(b => {
                if (c.signal.aborted) return
                setAudioUrl(u => {
                    if (u) URL.revokeObjectURL(u);
                    return URL.createObjectURL(b)
                })
            })
            .catch(() => {
            })
        return () => c.abort()
    }, [token, id])
    useEffect(() => () => {
        if (audioUrl) URL.revokeObjectURL(audioUrl)
    }, [audioUrl])

    useEffect(() => {
        const c = new AbortController()
        void v2<number[]>(token, `/media/${id}/peaks`, {signal: c.signal})
            .then(p => {
                if (!c.signal.aborted && Array.isArray(p)) setPeaks(p)
            }).catch(() => {
            })
        return () => c.abort()
    }, [token, id])

    function seek(time: number, preview = false, end = time + 5) {
        const el = audioRef.current
        if (!el || !Number.isFinite(time)) return
        el.currentTime = Math.max(0, Math.min(time, el.duration || time))
        setCurrent(el.currentTime)
        clipEnd.current = preview ? end : null
        if (preview) {
            void el.play().catch(() => {
            })
        }
    }

    function toggleSpeed(v: number) {
        const el = audioRef.current
        if (el) el.playbackRate = v
        setSpeed(v)
    }

    // ---- Shared speaker display name: participant mapping > display name > label.
    const who = useCallback((voice: string | null) => {
        if (!voice) return 'Спикер не определён'
        const p = ws?.participants.find(x => x.id === ws.mapping[voice])
        if (p) return `${p.first} ${p.last}`.trim() || voice
        const s = info?.speakers.find(x => x.label === voice)
        return s?.display_name || voice.replace(/^speaker-(\d+)$/, 'Спикер $1')
    }, [ws, info])

    async function saveTitle() {
        if (!title.trim() || title.trim().length > 120) return
        try {
            await v2(token, `/conversations/${id}`, json('PATCH', {title: title.trim()}))
            setRenaming(false)
            setNotice('')
        } catch {
            setOpErr('Название не сохранено.')
        }
    }

    async function toggleBookmark() {
        try {
            if (bookmarked) {
                await v2(token, `/conversations/${id}/bookmark`, {method: 'DELETE'})
                setBookmarked(false)
            } else {
                await v2(token, `/conversations/${id}/bookmark`, {method: 'POST'})
                setBookmarked(true)
            }
            setOpErr('')
        } catch {
            setOpErr('Не удалось обновить избранное.')
        }
    }

    function exportMeeting() {
        setExporting(true)
        setOpErr('')
        const query = fmt === 'docx' ? `?style=${wordStyle}` : ''
        void fetch(`/api/v2/meetings/${id}/export/${fmt}${query}`, {
            headers: {Authorization: `Bearer ${token}`},
            cache: 'no-store'
        })
            .then(async r => {
                if (!r.ok) throw new Error()
                const blob = await r.blob()
                const url = URL.createObjectURL(blob)
                const el = document.createElement('a')
                el.href = url;
                const title = ws?.title.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 100)
                const label = exportKind === 'transcript' ? 'Расшифровка'
                    : fmt === 'xlsx' || fmt === 'csv' ? 'Поручения' : 'Протокол'
                el.download = `${title || 'OpenLife'} — ${label}.${fmt}`;
                el.click()
                window.setTimeout(() => URL.revokeObjectURL(url), 1500)
            })
            .catch(() => setOpErr('Экспорт не удался. Попробуйте ещё раз.'))
            .finally(() => setExporting(false))
    }

    async function remove() {
        if (!ws || !ws.archived) return
        if (!confirm('Удалить запись, расшифровку и протокол без возможности восстановления?')) return
        try {
            await request(`/recordings/${id}`, token, {method: 'DELETE'})
            navigate('/app/conversations')
        } catch {
            setOpErr('Не удалось удалить запись.')
        }
    }

    const tabCount = (ws?.tasks.length ?? 0) + (ws?.analysis.length ?? 0) + marks.length + (ws?.comments.length ?? 0)

    if (!a && !info && !err) return <SectionSkeleton/>
    return (
        <div className="conversation-ui">
            <audio ref={audioRef} src={audioUrl || undefined} preload="metadata" style={{display: 'none'}}
                   onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                   onTimeUpdate={e => {
                       setCurrent(e.currentTarget.currentTime)
                       if (clipEnd.current !== null && e.currentTarget.currentTime >= clipEnd.current) {
                           clipEnd.current = null
                           e.currentTarget.pause()
                       }
                   }}
                   onLoadedMetadata={e => {
                       setDuration(e.currentTarget.duration || 0)
                       e.currentTarget.playbackRate = speed
                       const at = Number(new URLSearchParams(location.search).get('t'))
                       if (Number.isFinite(at) && at > 0) seek(at)
                   }}
                   onEnded={() => setPlaying(false)}/>

            <div className="conv-detail-head">
                <div className="cd-title">
                    {renaming ? (
                        <form onSubmit={e => {
                            e.preventDefault();
                            void saveTitle()
                        }}>
                            <input aria-label="Название разговора" value={title} onChange={e => setTitle(e.target.value)} maxLength={120} autoFocus
                                   onBlur={() => {
                                       if (!title.trim()) setRenaming(false)
                                   }}/>
                            <div className="line-actions start">
                                <button type="submit" className="solid" style={{minHeight: 36}}>Сохранить</button>
                                <button type="button" style={{minHeight: 36}}
                                        onClick={() => setRenaming(false)}>Отмена
                                </button>
                            </div>
                        </form>
                    ) : (
                        <h1>{a?.record.title || (a || info ? `Разговор от ${fmtStamp(a?.record.recorded_at ?? info!.recorded_at)}` : 'Разговор')}</h1>
                    )}
                    {a && <p className="cd-meta">
                        <span>{fmtStamp(a.record.recorded_at)}</span>
                        {a.record.duration_seconds ? <span>{fmtClock(a.record.duration_seconds)}</span> : null}
                        {a.record.size_bytes ? <span>{(a.record.size_bytes / 1048576).toFixed(1)} МиБ</span> : null}
                        {ready && ws && !transcriptDeleted && <button className="time-chip" onClick={() => setTab('speakers')}>Спикеров
                            в записи: {new Set([...ws.turns, ...ws.rows].map(t => t.speaker).filter(Boolean)).size} · Проверить имена</button>}
                        <span className="status-pill">{transcriptDeleted ? 'Только аудиозапись'
                            : ready && (ws?.info.auto_protocol_fallback || ws?.info.auto_protocol_not_enabled) ? 'Расшифровка готова · базовый черновик'
                            : ready && ws?.info.auto_protocol_partial ? 'Протокол готов частично' : describe(a)}</span>
                    </p>}
                </div>
                <div className="conv-actions">
                    <fieldset><legend>Действия с разговором</legend><div className="conv-tools">
                    <button onClick={() => setRenaming(true)}>Переименовать</button>
                    <button onClick={() => void toggleBookmark()} aria-pressed={bookmarked}>
                        <Icon name={bookmarked ? 'bookmark-filled' : 'bookmark'}
                              size={16}/> {bookmarked ? 'Убрать из избранного' : 'В избранное'}
                    </button>
                    {ready && ws && <><button onClick={() => void save('archive', {archived: !ws.archived})} disabled={busy !== ''}>
                        {ws.archived ? 'Вернуть из архива' : 'В архив'}
                    </button>{ws.archived && <button onClick={() => void remove()}>Удалить</button>}</>}
                    {ready && ws && !transcriptDeleted && <button disabled={busy !== ''} onClick={() => {
                        if (confirm('Удалить расшифровку, протокол, их редакции и связанные задачи? Аудиозапись останется. Отменить удаление нельзя.')) {
                            void save('delete_transcript', {})
                        }
                    }}>Удалить расшифровку и протокол</button>}
                    </div></fieldset>
                    {ready && ws && !transcriptDeleted && (
                        <fieldset><legend>Скачать файл</legend><div className="conv-tools">
                            <label>Документ<select aria-label="Что скачать" value={exportKind}
                                    disabled={exporting}
                                    onChange={e => setExportKind(e.target.value === 'transcript' ? 'transcript' : 'protocol')}>
                                 {!protocolDeleted && <option value="protocol">Протокол</option>}
                                <option value="transcript">Расшифровка</option>
                            </select></label>
                            <label>Формат<select aria-label="Формат экспорта" value={fmt} disabled={exporting}
                                    onChange={e => (exportKind === 'protocol' ? setProtocolFormat : setTranscriptFormat)(e.target.value)}
                                    >
                                {exportKind === 'protocol' ? <>
                                    <option value="docx">Word (.docx)</option>
                                    <option value="md">Markdown (.md)</option>
                                    <option value="xlsx">Поручения (.xlsx)</option>
                                    <option value="csv">Поручения (.csv)</option>
                                </> : <>
                                    <option value="txt">Текст с таймкодами (.txt)</option>
                                    <option value="srt">Субтитры (.srt)</option>
                                    <option value="vtt">Субтитры (.vtt)</option>
                                </>}
                            </select></label>
                            {fmt === 'docx' && <label>Оформление<select aria-label="Оформление Word" value={wordStyle}
                                                       onChange={e => setWordStyle(e.target.value)}>
                                <option value="classic">Деловой Word</option>
                                <option value="compact">Компактный Word</option>
                            </select></label>}
                            <button className="solid" onClick={() => exportMeeting()} disabled={exporting}>
                                <Icon name="download" size={16}/> {exporting ? 'Готовим…' : 'Скачать'}
                            </button>
                        </div></fieldset>
                    )}
                </div>
            </div>

            {opErr && <p role="alert" className="error" style={{margin: '1rem 0 0'}}>{opErr}</p>}
            {notice && !opErr && <p role="status" className="muted" style={{margin: '1rem 0 0'}}>{notice}</p>}
            {ready && wsErr && <p className="muted" style={{margin: '1rem 0 0'}}>{wsErr}</p>}

            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)} style={{marginTop: '1rem'}}/>}

            {/* While info is in flight after a successful run the completed
          timeline stays visible — a brief «Результат готов» moment. */}
            {a && (a.record.status !== 'ready' || !info) && (
                <div className="card" style={{marginTop: '1.4rem'}}>
                    <ProcessingTimeline
                        activity={a}
                        variant="detailed"
                        actions={
                            <>
                                {a.record.status === 'queued' &&
                                    <button className="solid" disabled={Boolean(activity.pending || a.cancel_requested)}
                                            onClick={() => void activity.act('cancel')}>Остановить обработку</button>}
                                {['failed', 'cancelled'].includes(a.record.status) &&
                                    <button className="solid" disabled={Boolean(activity.pending)}
                                            onClick={() => void activity.act('retry')}>Повторить обработку</button>}
                            </>
                        }
                    />
                    {activity.connection === 'connected' &&
                        <StreamingIndicator label="Обновляется в реальном времени"/>}
                    {activity.connection !== 'connected' && (
                        <p role="status" className="muted">
                            {activity.connection === 'offline' ? 'Нет связи с сервером — показываем последнее известное состояние.' : 'Восстанавливаем соединение с сервером…'}
                        </p>
                    )}
                    {activity.notice && <p role="status" className="muted">{activity.notice}</p>}
                </div>
            )}

            {ready && transcriptDeleted && <section className="card">
                <h2>Осталась только аудиозапись</h2>
                <p className="muted">Расшифровка, протокол и их редакции удалены.</p>
                <Player audioRef={audioRef} playing={playing} current={current} duration={duration}
                        speed={speed} peaks={peaks} marks={marks} onSeek={seek} onSpeed={toggleSpeed}/>
            </section>}

            {ready && info && !transcriptDeleted && (
                <>
                    <div className="tabs" role="tablist" aria-label="Разделы разговора">
                        <button role="tab" aria-selected={tab === 'minutes'}
                                onClick={() => setTab('minutes')}>Протокол
                        </button>
                        <button role="tab" aria-selected={tab === 'transcript'}
                                onClick={() => setTab('transcript')}>Расшифровка
                        </button>
                        <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>Задачи и
                            моменты {tabCount ? `· ${tabCount}` : ''}</button>
                        <button role="tab" aria-selected={tab === 'speakers'}
                                onClick={() => setTab('speakers')}>Спикеры
                        </button>
                        <button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>История
                        </button>
                    </div>
                    <p className="conversation-guide">{{
                        minutes: 'Здесь собраны решения и поручения встречи. Нажмите на время рядом с пунктом, чтобы услышать источник.',
                        transcript: 'Найдите фразу по тексту или нажмите на реплику, чтобы перейти к ней в записи.',
                        tasks: 'Проверьте поручения и ответственных. Нажмите на время у важного момента, чтобы прослушать фрагмент.',
                        speakers: 'Прослушайте образец голоса, выберите участника или введите имя. Нажмите «Готово», чтобы применить имена ко всей записи.',
                        history: 'Посмотрите, какие правки внесены, и сравните результат с исходной расшифровкой.',
                    }[tab]}</p>

                    {tab === 'minutes' && (
                        ws
                            ? <Builder ws={ws} busy={busy} save={save} seek={seek}/>
                            : wsErr ? <p>{wsErr}</p> : <SectionSkeleton/>
                    )}

                    {tab === 'transcript' && (
                        ws
                            ? <TranscriptTab key={ws.version} ws={ws} token={token} id={id} who={who} busy={busy}
                                             save={save}
                                             current={current} playing={playing} duration={duration} seek={seek}
                                             marks={marks} onMarks={setMarks}
                                             audioRef={audioRef} peaks={peaks} speed={speed} onSpeed={toggleSpeed}/>
                            : <LegacyTranscript id={id} token={token} who={who} current={current} playing={playing}
                                                audioRef={audioRef} peaks={peaks} duration={duration} speed={speed}
                                                onSpeed={toggleSpeed} seek={seek} marks={marks}/>
                    )}

                    {tab === 'tasks' && (
                        ws
                            ?
                            <TasksTab ws={ws} token={token} id={id} busy={busy} save={save} seek={seek} marks={marks}/>
                            : <p className="muted" style={{padding: '1rem 0'}}>Данные загрузятся вместе с рабочей
                                записью. {wsErr || 'Обновите страницу.'}</p>
                    )}

                    {(tab === 'speakers' || speakerReviewOpened) && <div hidden={tab !== 'speakers'}>{
                        ws
                            ? <SpeakersTab key={ws.version} playable={duration > 0} ws={ws} who={who} busy={busy}
                                           save={save} seek={seek}/>
                            : <p className="muted" style={{padding: '1rem 0'}}>Данные загрузятся вместе с рабочей
                                записью. {wsErr || 'Обновите страницу.'}</p>
                    }</div>}

                    {tab === 'history' && (
                        ws
                            ? <HistoryTab ws={ws} token={token} id={id} who={who} busy={busy} save={save}/>
                            : <p className="muted" style={{padding: '1rem 0'}}>Данные загрузятся вместе с рабочей
                                записью. {wsErr || 'Обновите страницу.'}</p>
                    )}
                </>
            )}
        </div>
    )
}

// ============ Player: waveform over the page-level <audio> ============

function Player({audioRef, playing, current, duration, speed, peaks, marks, onSeek, onSpeed}: {
    audioRef: React.RefObject<HTMLAudioElement | null>
    playing: boolean; current: number; duration: number; speed: number
    peaks: number[] | null; marks: Mark[]; onSeek: (t: number) => void; onSpeed: (v: number) => void
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null)

    useEffect(() => {
        const el = canvasRef.current
        if (!el) return
        // Canvas fillStyle does NOT resolve CSS var(): an unparseable value
        // silently falls back to black. Read the themed colors explicitly.
        const draw = () => {
            const ctx = el.getContext('2d')
            if (!ctx) return
            const css = getComputedStyle(el)
            const accent = css.getPropertyValue('--accent').trim() || '#888888'
            const rest = css.getPropertyValue('--fill-hover').trim() || '#666666'
            const ink = css.getPropertyValue('--ink').trim() || '#000000'
            const {width, height} = el
            ctx.clearRect(0, 0, width, height)
            const n = peaks?.length ?? 96
            const played = duration ? Math.min(1, Math.max(0, current / duration)) : 0
            for (let i = 0; i < n; i++) {
                const v = peaks ? peaks[Math.floor((i / n) * peaks.length)] : 0.25
                const h = Math.max(2, v * height * 0.92)
                const x = (i / n) * width
                ctx.fillStyle = i / n <= played ? accent : rest
                ctx.fillRect(x + 1, (height - h) / 2, Math.max(1, width / n - 2), h)
            }
            // Playhead: a full-height line + cap so the current position is
            // readable at a glance, not just from bar colors.
            const px = played * width
            if (played > 0 && px < width - 2) {
                ctx.fillStyle = ink
                ctx.fillRect(px - 1, 0, 2, height)
                ctx.beginPath()
                ctx.arc(px, 3.5, 3.5, 0, Math.PI * 2)
                ctx.fill()
            }
        }
        draw()
    }, [peaks, current, duration])

    return (
        <div className="player">
            <div className="player-row">
                <button className="player-play" aria-label={playing ? 'Пауза' : 'Слушать'}
                        onClick={() => {
                            const el = audioRef.current;
                            if (!el) return;
                            if (el.paused) void el.play().catch(() => {
                            }); else el.pause()
                        }}>
                    <Icon name={playing ? 'pause' : 'play'} size={20}/>
                </button>
                <span className="player-time">{fmtClock(current)} / {fmtClock(duration)}</span>
                <div className="waveform-wrap">
                    <canvas ref={canvasRef} width={640} height={52}
                            onPointerDown={e => {
                                const rect = e.currentTarget.getBoundingClientRect()
                                onSeek(((e.clientX - rect.left) / rect.width) * (duration || 0))
                            }}/>
                </div>
            </div>
            <div className="player-controls">
                <button className={'speed-btn' + (speed === 1 ? ' on' : '')} onClick={() => onSpeed(1)}>1×</button>
                <button className={'speed-btn' + (speed === 1.5 ? ' on' : '')} onClick={() => onSpeed(1.5)}>1.5×
                </button>
                <button className={'speed-btn' + (speed === 2 ? ' on' : '')} onClick={() => onSpeed(2)}>2×</button>
                {marks.length > 0 && (
                    <span className="player-marks"
                          style={{marginLeft: 'auto', display: 'flex', gap: '.4rem', flexWrap: 'wrap'}}>
            {marks.slice(0, 4).map(m => (
                <button key={m.id} title={m.label || 'Момент'} onClick={() => onSeek(m.start)}>
                    <span style={{display: 'inline-flex', verticalAlign: '-2px'}}><Icon name="flag"
                                                                                        size={12}/></span> {fmtClock(m.start)}
                </button>
            ))}
          </span>
                )}
            </div>
        </div>
    )
}

// ============ Protocol: builder over the editable document, auto-draft fallback ============

function Builder({ws, busy, save, seek}: { ws: WS; busy: string; save: Save; seek: (t: number, p?: boolean) => void }) {
    const proto = ws.protocol
    const spec = ws.info.template_spec
    const [fields, setFields] = useState<Record<string, string>>(proto.fields || {})
    const [dirty, setDirty] = useState(false)
    const [editing, setEditing] = useState(false)
    const [copyStatus, setCopyStatus] = useState('')
    useEffect(() => {
        setFields(proto.fields || {});
        setDirty(false)
    }, [ws.version]) // eslint-disable-line react-hooks/exhaustive-deps
    const locked = ['approved', 'archived'].includes(proto.status || '')
    const set = (k: string, v: string) => {
        setDirty(true);
        setFields(f => ({...f, [k]: v}))
    }
    async function copyNotes() {
        const summary = Object.entries(proto.fields ?? {})
            .filter(([name, text]) => ['Краткое содержание', 'Решения', 'Следующие шаги', 'Планы', 'Блокеры'].includes(name) && text.trim())
            .map(([name, text]) => `${name}\n${text}`)
        const tasks = (ws.protocol_actions ?? proto.tasks ?? []).filter(t => !['dismissed', 'cancelled'].includes(t.status))
            .map(t => `• ${t.author ? `${t.author}: ` : ''}${t.text}${t.assignee ? ` — ${t.assignee}` : ''}${t.deadline ? ` · до ${t.deadline}` : ''}`)
        if (tasks.length) summary.push(`Поручения\n${tasks.join('\n')}`)
        if (!summary.length) {setCopyStatus('В протоколе нет итогов для копирования.'); return}
        try {
            await navigator.clipboard.writeText([ws.title, ...summary, 'Подготовлено в OpenLife'].join('\n\n'))
            setCopyStatus('Итоги скопированы.')
        } catch {
            setCopyStatus('Не удалось скопировать итоги. Можно скачать протокол.')
        }
    }

    if (proto.status === 'deleted') return <div className="protocol-workspace">
        <p>Протокол удалён. Аудио и расшифровка остались в разговоре.</p>
    </div>

    return (
        <div className="protocol-workspace">
            {ws.info.auto_protocol_fallback && <p className="muted">Автоматический протокол не сформировался. Расшифровка и базовый черновик сохранены.</p>}
            {ws.info.auto_protocol_partial && <p className="muted">Протокол сформирован частично. Готовые разделы сохранены; проверьте итог по расшифровке.</p>}
            {ws.info.auto_protocol_not_enabled && <p className="muted">Автоматический протокол не был включён. Для новых записей его можно включить при загрузке или в настройках использования.</p>}
            <div className="line-actions start protocol-tools">
                <button onClick={() => void copyNotes()}>Скопировать итоги</button>
                <button disabled={busy !== ''} onClick={() => {
                    if (confirm('Удалить протокол и все его редакции? Аудио, расшифровка и задачи останутся. Отменить удаление нельзя.')) {
                        setEditing(false)
                        void save('delete_protocol', {})
                    }
                }}>Удалить протокол</button>
                {!locked ? <>
                    <button disabled={busy !== ''} onClick={() => setEditing(v => !v)}>{editing ? 'К просмотру' : 'Редактировать'}</button>
                    {editing && <button disabled={busy !== ''}
                            onClick={() => {
                                if (proto.fields && Object.values(proto.fields).some(s => s && s.trim()) && !confirm('Заменить текущий черновик? Предыдущая версия останется в истории.')) return
                                void save('generate', {})
                            }}>
                        <Icon name="spark" size={16}/> Пересобрать черновик
                    </button>}
                </> : (
                    <>
                        <button className="solid" disabled={busy !== ''}
                                onClick={() => void save('protocol', {new_draft: true})}>Новая редакция
                        </button>
                        {proto.status === 'approved' && <button disabled={busy !== ''}
                                                                onClick={() => void save('protocol', {status: 'archived'})}>Архивировать
                            протокол</button>}
                    </>
                )}
            </div>
            {copyStatus && <p role="status">{copyStatus}</p>}
            <article className="protocol-sheet" aria-label="Протокол OpenLife">
            <div className="protocol-masthead">
                <b><Icon name="mic" size={17}/> OpenLife</b>
                <small>ПРОТОКОЛ{proto.fields?.['Номер протокола']?.trim() ? ` / ${proto.fields['Номер протокола']}` : ''}</small>
            </div>
            <header className="wc-head">
                <div>
                    <h3>Протокол · {spec.name}</h3>
                    <p className="protocol-title">{ws.title}</p>
                    <p className="protocol-meta">{proto.fields?.['Дата и время']?.trim() && !Number.isNaN(Date.parse(proto.fields['Дата и время'])) ? fmtStamp(proto.fields['Дата и время']) : proto.fields?.['Дата и время'] || fmtStamp(ws.date)}</p>
                    <div className="protocol-revision">
                        <span className={'status-pill ' + (proto.status || 'draft')}>{T_STATUS[proto.status || 'draft'] ?? proto.status}</span>
                        <span className="kicker">Редакция {ws.version}</span>
                    </div>
                </div>
            </header>
            {editing && !locked ? spec.sections.map(k => (
                <section key={k} className="wc-section">
                    <header>
                        <h4>{k}{spec.required.includes(k) ? ' *' : ''}</h4>
                        <button style={{marginLeft: 'auto'}} disabled={busy !== ''}
                                onClick={() => void save('generate', {section: k})}>Сформировать раздел</button>
                    </header>
                    <textarea aria-label={k} value={fields[k] || ''} onChange={e => set(k, e.target.value)} maxLength={40000}/>
                </section>
            )) : <ProtocolReadout ws={ws} seek={seek}/>}

            {!locked && editing && (
                <div className="line-actions start" style={{marginTop: '1.1rem'}}>
                    <button disabled={!dirty || busy !== ''} onClick={() => void save('protocol', {fields})}>Сохранить
                        черновик
                    </button>
                    <button disabled={!dirty || busy !== ''}
                            onClick={() => void save('protocol', {fields, status: 'review'})}>На проверку
                    </button>
                    <button className="solid" disabled={!dirty || busy !== ''}
                            onClick={() => {
                                if (!confirm('Утвердить эту версию?')) return;
                                void save('protocol', {fields, status: 'approved'})
                            }}>
                        Утвердить
                    </button>
                </div>
            )}
            <footer className="protocol-footer"><span>Подготовлено в OpenLife</span><span>Проверьте итоги перед отправкой</span></footer>
            </article>
        </div>
    )
}

function ProtocolReadout({ws, seek}: {ws: WS; seek: (t: number, p?: boolean) => void}) {
    const {fields = {}, refs = {}} = ws.protocol
    const tasks = ws.protocol_actions ?? ws.protocol.tasks ?? []
    const lines = (name: string) => (fields[name] || '').split('\n').map(s => s.trim()).filter(Boolean)
    const summary = lines('Краткое содержание')
    const summaryRefs = refs['Краткое содержание'] ?? []
    const prose = summary.length > 0 && summaryRefs.every(ref => ref.origin === 'summary')
    const decisions = lines('Решения')
    const questions = lines('Открытые вопросы')
    const count = (name: string, value: number) => <div><dt>{name}</dt><dd>{String(value).padStart(2, '0')}</dd></div>
    const indexed = ['Участники', 'Краткое содержание', 'Решения', 'Поручения', 'Открытые вопросы']
    const extras = ws.info.template_spec.sections.filter(name => ![...indexed, 'Дата и время', 'Номер протокола'].includes(name))
    const source = (ref: Pick<WRef, 'text' | 'start'>, label: string) => <button className="time-chip" title={ref.text}
        aria-label={`Источник ${label}, ${fmtClock(ref.start)}`} onClick={() => seek(ref.start, true)}>{fmtClock(ref.start)}</button>
    const sources = (name: string) => !!refs[name]?.length && <div className="protocol-sources">
        <span>Источники</span>{refs[name].map((ref, i) => <span key={i}>{source(ref, name)}</span>)}
    </div>
    const section = (num: string, title: string, content: React.ReactNode) => <section className="protocol-block">
        <h4><span>{num} /</span> {title}</h4>{content}
    </section>
    const decisionSources = refs['Решения'] ?? []
    // Inline citations are shown only when each decision can be matched to the stored quote.
    const matched = decisions.map(text => decisionSources.find(ref => text === ref.text || text.endsWith(`: ${ref.text}`)))
    return <>
        <dl className="protocol-facts">
            <div><dt>Длительность</dt><dd>{ws.duration == null ? 'Не указана' : fmtClock(ws.duration)}</dd></div>
            <div><dt>Участники</dt><dd>{ws.participants.length || (fields['Участники']?.trim() ? 'Указаны в протоколе' : 'Не указаны')}</dd></div>
            <div><dt>Шаблон</dt><dd>{ws.info.template_spec.name}</dd></div>
            <div><dt>Проект</dt><dd>{ws.project || 'Не указан'}</dd></div>
        </dl>
        {section('01', 'Участники', fields['Участники']?.trim() && fields['Участники'].trim() !== ws.participants.map(p => `${p.first} ${p.last}`.trim()).join('\n')
            ? <p className="protocol-text">{fields['Участники']}</p>
            : ws.participants.length ? <ul className="protocol-roster">{ws.participants.map(p =>
                <li key={p.id}><span className="protocol-initial" aria-hidden="true">{Array.from(p.first)[0]?.toUpperCase()}</span>
                    <b>{`${p.first} ${p.last}`.trim()}</b><small>{[p.position, p.role].filter(Boolean).join(' · ')}</small></li>
            )}</ul> : <p className="protocol-meta">Участники не указаны.</p>)}
        {section('02', 'Краткое содержание', <>
            {prose ? <aside className="protocol-highlight"><small>КОРОТКО О ВСТРЕЧЕ</small><p className="protocol-text">{summary.join('\n')}</p></aside>
                : <p className="protocol-meta">Краткое описание ещё не сформировано.</p>}
            {sources('Краткое содержание')}
            <dl className="protocol-metrics">{count('Решения', decisions.length)}{count('Поручения', tasks.length)}{count('Открытые вопросы', questions.length)}</dl>
        </>)}
        {section('03', 'Принятые решения', decisions.length ? <>
            <ol className="protocol-decisions">{decisions.map((text, i) => <li key={i}>
                <span className="protocol-index" aria-hidden="true">{String(i + 1).padStart(2,'0')}</span>
                <div><p className="protocol-text">{text}</p>{matched[i] && source(matched[i]!, 'Решения')}</div>
            </li>)}</ol>
            {decisionSources.some(ref => !matched.includes(ref)) && sources('Решения')}
        </> : <p className="protocol-meta">Решения не зафиксированы.</p>)}
        {section('04', 'Поручения и ответственные', <>
            {!!tasks.length && <div className="protocol-table"><table className="wc-table">
                <thead><tr><th scope="col">Поручение</th><th scope="col">Ответственный</th><th scope="col">Срок</th></tr></thead>
                <tbody>{tasks.map(t => <tr key={t.id}>
                    <td>{t.text}{t.author && <div className="muted small">Кто озвучил: {t.author}</div>}
                        {t.start !== null && <div>{source({text: t.text, start: t.start}, 'Поручения')}</div>}</td>
                    <td>{t.assignee || 'Не назначен'}</td><td>{t.deadline || 'Не указан'}</td>
                </tr>)}</tbody>
            </table></div>}
            {!tasks.length && <p className="protocol-meta">Поручения не зафиксированы.</p>}
        </>)}
        {section('05', 'Открытые вопросы', <>
            <p className={questions.length ? 'protocol-text' : 'protocol-meta'}>{questions.join('\n') || 'Открытые вопросы не зафиксированы.'}</p>
            {sources('Открытые вопросы')}
        </>)}
        {extras.filter(name => fields[name]?.trim() || refs[name]?.length).map(name => <section className="protocol-block" key={name}>
            <h4>{name}</h4><p className="protocol-text">{fields[name]}</p>{sources(name)}
        </section>)}
        {extras.some(name => !fields[name]?.trim() && !refs[name]?.length) && <details className="protocol-empty">
            <summary>Незаполненные разделы</summary><ul>{extras.filter(name => !fields[name]?.trim() && !refs[name]?.length).map(name => <li key={name}>{name}</li>)}</ul>
        </details>}
    </>
}

// ============ Transcript: player + editable, selectable rows ============

function TranscriptTab({
                           ws,
                           token,
                           id,
                           who,
                           busy,
                           save,
                           current,
                           playing,
                           duration,
                           seek,
                           marks,
                           onMarks,
                           audioRef,
                           peaks,
                           speed,
                           onSpeed
                       }: {
    ws: WS; token: string; id: string; who: (v: string | null) => string; busy: string; save: Save
    current: number; playing: boolean; duration: number; seek: (t: number, p?: boolean) => void
    marks: Mark[]; onMarks: (m: Mark[]) => void
    audioRef: React.RefObject<HTMLAudioElement | null>
    peaks: number[] | null; speed: number; onSpeed: (v: number) => void
}) {
    const rows = ws.rows
    const [filter, setFilter] = useState('')
    const [sel, setSel] = useState<string[]>([])
    const [group, setGroup] = useState('')
    const [form, setForm] = useState<{ row: WLine; op: 'edit' | 'split' | 'comment' } | null>(null)
    const [markLabel, setMarkLabel] = useState('')
    const [err, setErr] = useState('')
    const listRef = useRef<HTMLDivElement>(null)

    const voices = useMemo(
        () => Array.from(new Set([...ws.turns.map(t => t.speaker), ...rows.map(r => r.speaker)].filter(Boolean))),
        [ws.turns, rows],
    )
    const shown = useMemo(
        () => (filter ? rows.filter(r => r.text.toLowerCase().includes(filter.toLowerCase())) : rows),
        [rows, filter],
    )

    // Sync highlight: binary search for the row under the playhead.
    const [synced, setSynced] = useState(0)
    useEffect(() => {
        if (!rows.length) return
        let lo = 0, hi = rows.length - 1, found = 0
        while (lo <= hi) {
            const mid = (lo + hi) >> 1
            if (rows[mid].start <= current) {
                found = mid;
                lo = mid + 1
            } else hi = mid - 1
        }
        setSynced(found)
    }, [current, rows])
    const currentId = rows[synced]?.id
    useEffect(() => {
        const idx = shown.findIndex(r => r.id === currentId)
        const el = idx >= 0 ? (listRef.current?.children.item(idx) as HTMLElement | null) : null
        if (playing) el?.scrollIntoView({block: 'nearest'})
    }, [currentId, playing, shown]) // eslint-disable-line react-hooks/exhaustive-deps

    async function addMark() {
        try {
            const res = await v2<{ id: string }>(token, `/conversations/${id}/marks`, json('POST', {
                start: current, end: Math.min(current + 5, duration || current + 5), label: markLabel.trim() || null,
            }))
            onMarks([...marks, {
                id: res.id,
                start: current,
                end: current + 5,
                label: markLabel.trim() || null
            }].sort((x, y) => x.start - y.start))
            setMarkLabel('')
            setErr('')
        } catch {
            setErr('Отметка не сохранена.')
        }
    }

    return (
        <div className="wide" style={{maxWidth: 680}}>
            <Player audioRef={audioRef} playing={playing} current={current} duration={duration} speed={speed}
                    peaks={peaks} marks={marks} onSeek={seek} onSpeed={onSpeed}/>

            <div className="line-actions start" style={{margin: '1rem 0 .4rem'}}>
                <input value={markLabel} onChange={e => setMarkLabel(e.target.value)} maxLength={120}
                       placeholder="Подпись к моменту (необязательно)" aria-label="Подпись к моменту"
                       style={{flex: 1, minHeight: 40}}/>
                <button onClick={() => void addMark()} disabled={current === 0 && duration === 0}>
                    <Icon name="flag" size={15}/> Отметить {current > 0 ? fmtClock(current) : ''}
                </button>
            </div>
            {err && <p role="alert" className="error">{err}</p>}

            <div className="line-actions start" style={{margin: '0 0 .4rem'}}>
                <input value={filter} onChange={e => {
                    setFilter(e.target.value);
                }}
                       placeholder="Найти в расшифровке" aria-label="Поиск по тексту" style={{flex: 1, minHeight: 40}}/>
                <span className="muted" style={{fontSize: '.8rem'}}>{shown.length} реплик · редакция {ws.version}</span>
            </div>

            {sel.length > 0 && (
                <div className="sel-bar" role="group" aria-label="Действия с выбранными репликами">
                    <b>Выбрано: {sel.length}</b>
                    <input list="voices" placeholder="Группа или пусто" value={group}
                           onChange={e => setGroup(e.target.value)} aria-label="Группа спикера"/>
                    <datalist id="voices">{voices.map(v => <option key={v}>{v}</option>)}</datalist>
                    <button disabled={busy !== ''}
                            onClick={() => void save('assign', {ids: sel, speaker: group})}>Сменить спикера
                    </button>
                    <button disabled={sel.length < 2 || busy !== ''}
                            onClick={() => void save('merge', {ids: sel})}>Объединить соседние
                    </button>
                </div>
            )}

            <div className="transcript-sync" ref={listRef}>
                {shown.length === 0 && <p className="muted"
                                          style={{padding: '1rem'}}>{filter ? 'Совпадений нет.' : rows.length ? 'Распознанной речи нет.' : 'Текст появится после сохранения результата.'}</p>}
                {shown.map(r => (
                    <div key={r.id}
                         className={'transcript-line editable' + (playing && currentId === r.id ? ' current' : '') + (sel.includes(r.id) ? ' selected' : '')}
                         onPointerDown={() => seek(r.start)}>
                        <input type="checkbox" className="t-check" aria-label={'Выбрать реплику ' + fmtClock(r.start)}
                               checked={sel.includes(r.id)}
                               onPointerDown={e => e.stopPropagation()}
                               onChange={() => setSel(sel.includes(r.id) ? sel.filter(x => x !== r.id) : [...sel, r.id])}/>
                        <span className="t-time">{fmtClock(r.start)}</span>
                        <span className="t-speaker">{who(r.speaker)}</span>
                        <span className="t-text">
              {r.text}
                            <span className="t-actions">
                <button onClick={e => {
                    e.stopPropagation();
                    setForm({row: r, op: 'edit'})
                }}>Править</button>
                <button onClick={e => {
                    e.stopPropagation();
                    setForm({row: r, op: 'split'})
                }}>Разделить</button>
                <button onClick={e => {
                    e.stopPropagation();
                    setForm({row: r, op: 'comment'})
                }}>Отметить</button>
                                {r.sources.length === 1 && <button
                                    onClick={() => void v2(token, `/conversations/${id}/memory`, json('POST', {
                                        segment_id: r.sources[0],
                                        quote: r.text
                                    })).then(() => toast('Реплика добавлена в личную память')).catch(() => setErr('Не удалось сохранить исходную реплику. Проверьте согласие, доступность поиска и соответствие машинному тексту.'))}>Подтвердить
                                    для памяти</button>}
              </span>
            </span>
                    </div>
                ))}
            </div>

            {form && <EditLineModal row={form.row} op={form.op} close={() => setForm(null)} save={save}/>}
        </div>
    )
}

// ============ Read-only fallback when the meetings overlay is unavailable ============

function LegacyTranscript({id, token, who, current, playing, audioRef, peaks, duration, speed, onSpeed, seek, marks}: {
    id: string; token: string; who: (v: string | null) => string
    current: number; playing: boolean
    audioRef: React.RefObject<HTMLAudioElement | null>
    peaks: number[] | null; duration: number; speed: number; onSpeed: (v: number) => void
    seek: (t: number, p?: boolean) => void; marks: Mark[]
}) {
    const [segments, setSegments] = useState<{
        id: string;
        start: number;
        end: number;
        text: string;
        speaker: string | null
    }[]>()
    const [failed, fail] = useState(false)
    const listRef = useRef<HTMLDivElement>(null)
    const [synced, setSynced] = useState(0)

    useEffect(() => {
        const c = new AbortController()
        fail(false)
        void request<{ segments: { id: string; start: number; end: number; text: string; speaker: string | null }[] }>(
            `/recordings/${id}/transcript`, token, {signal: c.signal},
        ).then(d => {
            if (!c.signal.aborted) setSegments(d.segments)
        })
            .catch(() => {
                if (!c.signal.aborted) fail(true)
            })
        return () => c.abort()
    }, [token, id])

    useEffect(() => {
        if (!segments || !segments.length) return
        let lo = 0, hi = segments.length - 1, found = 0
        while (lo <= hi) {
            const mid = (lo + hi) >> 1
            if (segments[mid].start <= current) {
                found = mid;
                lo = mid + 1
            } else hi = mid - 1
        }
        setSynced(found)
    }, [current, segments])

    useEffect(() => {
        const el = listRef.current?.children.item(synced) as HTMLElement | null
        el?.scrollIntoView({block: 'nearest'})
    }, [synced, playing])

    return (
        <div className="wide" style={{maxWidth: 680, marginTop: '1rem'}}>
            <Player audioRef={audioRef} playing={playing} current={current} duration={duration} speed={speed}
                    peaks={peaks} marks={marks} onSeek={seek} onSpeed={onSpeed}/>
            <div className="transcript-sync" ref={listRef} style={{marginTop: '1rem'}}>
                {failed && <p role="alert" className="error" style={{padding: '1rem'}}>Не удалось получить текст.</p>}
                {!segments && !failed && <SectionSkeleton/>}
                {segments?.length === 0 && <p className="muted" style={{padding: '1rem'}}>Речь не обнаружена.</p>}
                {segments?.map((s, i) => (
                    <div key={s.id} className={'transcript-line' + (i === synced && playing ? ' current' : '')}
                         onPointerDown={() => seek(s.start)}>
                        <span className="t-time">{fmtClock(s.start)}</span>
                        <span className="t-speaker">{who(s.speaker)}</span>
                        <span className="t-text">{s.text}</span>
                    </div>
                ))}
            </div>
        </div>
    )
}

// ============ Modals ============

function ModalShell({title, icon, close, children}: {
    title: string;
    icon?: IconName;
    close: () => void;
    children: React.ReactNode
}) {
    return (
        <div className="modal-backdrop" onPointerDown={e => {
            if (e.target === e.currentTarget) close()
        }}>
            <div className="modal modal-form" role="dialog" aria-label={title}>
                <div className="modal-input-row">
                    {icon && <Icon name={icon} size={18}/>}
                    <b style={{fontSize: '.95rem', flex: 1}}>{title}</b>
                    <button className="icon-btn" onClick={close} aria-label="Закрыть"><Icon name="close" size={16}/>
                    </button>
                </div>
                <div className="modal-body">{children}</div>
            </div>
        </div>
    )
}

const F_LABEL: CSSProperties = {fontSize: '.85rem', color: 'var(--muted)', display: 'grid', gap: '.35rem'}

function EditLineModal({row, op, close, save}: {
    row: WLine; op: 'edit' | 'split' | 'comment'; close: () => void; save: Save
}) {
    const [txt, setTxt] = useState(op === 'comment' ? '' : row.text)
    const [split, setSplit] = useState(Math.floor(row.text.length / 2))
    const [at, setAt] = useState(() => Math.round((row.start + row.end) / 2 * 1000) / 1000)
    const [flag, setFlag] = useState(false)
    const [err, setErr] = useState('')
    const titles = {edit: 'Редактировать реплику', split: 'Разделить реплику', comment: 'Комментарий / важный момент'}

    async function submit(e: React.FormEvent) {
        e.preventDefault()
        try {
            if (op === 'split') await save('split', {
                id: row.id,
                left: txt.slice(0, split),
                right: txt.slice(split),
                at
            })
            else await save(op, {id: row.id, text: txt, ...(op === 'comment' ? {important: flag} : {})})
            close()
        } catch {
            setErr('Не удалось сохранить. Версия могла измениться — обновите страницу.')
        }
    }

    return (
        <ModalShell title={titles[op]} icon="tasks" close={close}>
            {err && <p role="alert" className="error" style={{padding: '.5rem'}}>{err}</p>}
            <form onSubmit={e => void submit(e)} style={{display: 'grid', gap: '.7rem', padding: '.5rem'}}>
                {op === 'split' ? (
                    <>
                        <label style={F_LABEL}>Поставьте курсор на границе текста
                            <textarea rows={5} required value={txt} maxLength={12000}
                                      onSelect={e => setSplit(e.currentTarget.selectionStart)}
                                      onChange={e => setTxt(e.target.value)}/>
                        </label>
                        <label style={F_LABEL}>Граница на записи (сек.)
                            <input type="number" step="0.001" min={row.start + 0.001} max={row.end - 0.001} value={at}
                                   onChange={e => setAt(+e.target.value)}/>
                        </label>
                        <small className="muted" style={{padding: '0 .25rem'}}>{txt.slice(0, split)}
                            <b>|</b> {txt.slice(split)}</small>
                    </>
                ) : (
                    <label style={F_LABEL}>{op === 'comment' ? 'Комментарий' : 'Текст'}
                        <textarea rows={5} required maxLength={12000} value={txt}
                                  onChange={e => setTxt(e.target.value)}/>
                    </label>
                )}
                {op === 'comment' && (
                    <label style={{
                        display: 'flex',
                        gap: '.5rem',
                        alignItems: 'center',
                        fontSize: '.9rem',
                        padding: '0 .25rem'
                    }}>
                        <input type="checkbox" checked={flag} onChange={e => setFlag(e.target.checked)}/> Важный момент
                    </label>
                )}
                <div className="line-actions start" style={{padding: '0 .25rem'}}>
                    <button type="submit" className="solid">Сохранить</button>
                    <button type="button" onClick={close}>Отмена</button>
                </div>
            </form>
        </ModalShell>
    )
}

function PersonModal({person, close, apply}: {
    person?: WPerson;
    close: () => void;
    apply: (person: WPerson) => void
}) {
    const [v, setV] = useState<WPerson>(person ?? {
        id: crypto.randomUUID(),
        first: '',
        last: '',
        position: '',
        organization: '',
        role: ''
    })
    const [err, setErr] = useState('')

    async function submit(e: React.FormEvent) {
        e.preventDefault()
        try {
            apply({...v, first: v.first.trim(), last: v.last.trim()});
            close()
        } catch {
            setErr('Не удалось сохранить участника.')
        }
    }

    return (
        <ModalShell title={person ? 'Участник' : 'Новый участник'} icon="user" close={close}>
            {err && <p role="alert" className="error" style={{padding: '.5rem'}}>{err}</p>}
            <form onSubmit={e => void submit(e)} style={{display: 'grid', gap: '.7rem', padding: '.5rem'}}>
                <label style={F_LABEL}>Имя<input required maxLength={100} value={v.first}
                                                 onChange={e => setV({...v, first: e.target.value})}/></label>
                <label style={F_LABEL}>Фамилия<input maxLength={100} value={v.last}
                                                     onChange={e => setV({...v, last: e.target.value})}/></label>
                <label style={F_LABEL}>Должность<input maxLength={120} value={v.position}
                                                       onChange={e => setV({...v, position: e.target.value})}/></label>
                <label style={F_LABEL}>Организация<input maxLength={160} value={v.organization} onChange={e => setV({
                    ...v,
                    organization: e.target.value
                })}/></label>
                <label style={F_LABEL}>Роль в совещании<input maxLength={100} placeholder="Председатель, секретарь…"
                                                              value={v.role} onChange={e => setV({
                    ...v,
                    role: e.target.value
                })}/></label>
                <div className="line-actions start" style={{padding: '0 .25rem'}}>
                    <button type="submit" className="solid" disabled={!v.first.trim()}>Применить</button>
                    <button type="button" onClick={close}>Отмена</button>
                </div>
            </form>
        </ModalShell>
    )
}

function TaskModal({t, close, save}: { t: WTask; close: () => void; save: Save }) {
    const [v, setV] = useState({...t})
    const [co, setCo] = useState(t.coassignees?.join(', ') || '')
    const [err, setErr] = useState('')

    async function submit(e: React.FormEvent) {
        e.preventDefault()
        try {
            await save('task', {
                id: t.id,
                patch: {
                    description: v.text,
                    status: v.status,
                    priority: v.priority,
                    assignee: v.assignee || null,
                    deadline: v.deadline || null
                },
                coassignees: co.split(',').map(s => s.trim()).filter(Boolean),
            })
            close()
        } catch {
            setErr('Не удалось сохранить задачу.')
        }
    }

    return (
        <ModalShell title="Поручение" icon="tasks" close={close}>
            {err && <p role="alert" className="error" style={{padding: '.5rem'}}>{err}</p>}
            <form onSubmit={e => void submit(e)} style={{display: 'grid', gap: '.7rem', padding: '.5rem'}}>
                <label style={F_LABEL}>Формулировка<textarea required rows={3} maxLength={600} value={v.text}
                                                             onChange={e => setV({
                                                                 ...v,
                                                                 text: e.target.value
                                                             })}/></label>
                <label style={F_LABEL}>Ответственный<input placeholder="Не назначен" maxLength={80} value={v.assignee}
                                                           onChange={e => setV({
                                                               ...v,
                                                               assignee: e.target.value
                                                           })}/></label>
                <label style={F_LABEL}>Соисполнители через запятую<input value={co}
                                                                         onChange={e => setCo(e.target.value)}/></label>
                <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.7rem'}}>
                    <label style={F_LABEL}>Срок<input type="date" value={v.deadline}
                                                      onChange={e => setV({...v, deadline: e.target.value})}/></label>
                    <label style={F_LABEL}>Приоритет
                        <select value={v.priority} onChange={e => setV({...v, priority: e.target.value})}>
                            {['low', 'normal', 'high'].map(k => <option key={k} value={k}>{PRIORITY[k]}</option>)}
                        </select>
                    </label>
                </div>
                <label style={F_LABEL}>Статус
                    <select value={v.status} onChange={e => setV({...v, status: e.target.value})}>
                        {Object.entries(TASK_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                </label>
                <div className="line-actions start" style={{padding: '0 .25rem'}}>
                    <button type="submit" className="solid">Сохранить</button>
                    <button type="button" onClick={close}>Отмена</button>
                </div>
            </form>
        </ModalShell>
    )
}

// ============ Tasks & moments: assignments, analysis, ask, marks ============

function TasksTab({ws, token, id, busy, save, seek, marks}: {
    ws: WS; token: string; id: string; busy: string; save: Save
    seek: (t: number, p?: boolean) => void; marks: Mark[]
}) {
    const [taskForm, setTaskForm] = useState<WTask | null>(null)
    const [ask, setAsk] = useState('')
    const [mode, setMode] = useState('extractive')
    type ModelConfig = { allowed: boolean; external_consent_scope: string | null; provider: string }
    const [modelConfig, setModelConfig] = useState<ModelConfig>()
    useEffect(() => {
        const c = new AbortController();
        void v2<ModelConfig>(token, '/chat/config', {signal: c.signal}).then(setModelConfig).catch(() => {
        });
        return () => c.abort()
    }, [token])
    const [answers, setAnswers] = useState<WRef[] | null>(null)
    const [asking, setAsking] = useState(false)
    const [notice, setNotice] = useState('')
    const [err, setErr] = useState('')

    async function setStatus(task: WTask, status: string) {
        setErr('')
        try {
            await save('task', {id: task.id, patch: {status}})
        } catch (e) {
            setErr(errText(e) || 'Не удалось изменить статус.')
        }
    }

    async function extract() {
        setErr('');
        setNotice('')
        try {
            const r = await v2<{
                count: number;
                sampled: number;
                total: number
            }>(token, `/meetings/${id}/analysis`, json('POST', {version: ws.version}))
            setNotice(`Модель проверила ${r.sampled} из ${r.total} реплик и добавила ${r.count} цитат.`)
        } catch (e) {
            setErr(errText(e) || 'Не удалось запустить анализ.')
        }
    }

    async function askSubmit(e: React.FormEvent) {
        e.preventDefault()
        setAsking(true);
        setErr('');
        setAnswers(null)
        try {
            setAnswers(await v2<WRef[]>(token, `/meetings/${id}/ask`, json('POST', {query: ask, mode})))
        } catch (e2) {
            setErr(errText(e2) || 'Не удалось получить ответ.')
        } finally {
            setAsking(false)
        }
    }

    return (
        <div style={{maxWidth: 760}}>
            {err && <p role="alert" className="error">{err}</p>}
            {notice && <p role="status" className="muted">{notice}</p>}

            <h3 style={{fontSize: '1.05rem', margin: '1rem 0 .4rem'}}>Поручения · {ws.tasks.length}</h3>
            {ws.tasks.length === 0 &&
                <p className="muted">Поручений в этой записи пока нет. Их можно выделить через анализ или добавить при
                    генерации протокола.</p>}
            {ws.tasks.map(t => (
                <article key={t.id} className="task-row">
                    <div className="task-main">
                        <p className={'task-text ' + t.status}>{t.text}</p>
                        <div className="task-fields">
                            <span>{t.assignee || 'Не назначен'}</span>
                            <span>{t.deadline ? 'до ' + t.deadline : 'Срок: не определён'}</span>
                            {t.source && <details>
                                <summary>Источник · {fmtClock(t.start)}</summary>
                                <blockquote>{t.text}</blockquote>
                            </details>}
                        </div>
                    </div>
                    <div style={{display: 'grid', gap: '.4rem', flex: 'none'}}>
                        <select aria-label="Статус задачи" value={t.status} disabled={busy !== ''}
                                onChange={e => void setStatus(t, e.target.value)}>
                            {Object.entries(TASK_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        <button style={{minHeight: 34}} onClick={() => setTaskForm(t)}>Редактировать</button>
                    </div>
                </article>
            ))}

            {ws.analysis.length > 0 && (
                <>
                    <h3 style={{fontSize: '1.05rem', margin: '1.4rem 0 .4rem'}}>Итоги и моменты
                        · {ws.analysis.length}</h3>
                    {ws.analysis.map((r, i) => (
                        <div key={i} className="task-row" style={{alignItems: 'center'}}>
                            <div className="task-main">
                                <small className="muted">{KIND[r.kind || ''] ?? r.kind ?? 'Момент'}</small>
                                <p className="task-text" style={{marginTop: '.1rem'}}>{r.text}</p>
                            </div>
                            <button className="time-chip" style={{flex: 'none', alignSelf: 'center'}}
                                    aria-label={`Прослушать с ${fmtClock(r.start)}`}
                                    onClick={() => seek(r.start, true)}><Icon name="play" size={13}/> {fmtClock(r.start)}</button>
                        </div>
                    ))}
                </>
            )}

            {ws.info.analysis && (
                <div className="line-actions start" style={{margin: '1rem 0 0'}}>
                    <button disabled={busy !== ''} onClick={() => void extract()}>
                        <Icon name="spark" size={16}/> Выделить цитаты через Model Gateway
                    </button>
                </div>
            )}

            {ws.comments.length > 0 && (
                <>
                    <h3 style={{fontSize: '1.05rem', margin: '1.4rem 0 .4rem'}}>Отметки на репликах
                        · {ws.comments.length}</h3>
                    {ws.comments.map((r, i) => (
                        <div key={i} className="task-row" style={{alignItems: 'center'}}>
                            <div className="task-main">
                                <p className="task-text"
                                   style={{display: 'flex', gap: '.5rem', alignItems: 'baseline'}}>
                                    {r.important && <Icon name="flag" size={13}/>} {r.text}
                                </p>
                            </div>
                            <button className="time-chip" style={{flex: 'none', alignSelf: 'center'}}
                                    onClick={() => seek(r.start, true)}>{fmtClock(r.start)}</button>
                        </div>
                    ))}
                </>
            )}

            <h3 style={{fontSize: '1.05rem', margin: '1.4rem 0 .4rem'}}>Моменты из плеера · {marks.length}</h3>
            {marks.length === 0 &&
                <p className="muted">Моменты можно отметить в расшифровке, когда слушаете запись.</p>}
            {marks.map(m => (
                <div key={m.id} className="task-row" style={{alignItems: 'center'}}>
                    <div className="task-main"><p className="task-text">{m.label || 'Важный момент'}</p></div>
                    <button className="time-chip" style={{flex: 'none', alignSelf: 'center'}}
                            onClick={() => seek(m.start, true)}>{fmtClock(m.start)}</button>
                </div>
            ))}

            <h3 style={{fontSize: '1.05rem', margin: '1.6rem 0 .4rem'}}>Спросить о встрече</h3>
            <form onSubmit={e => void askSubmit(e)} style={{display: 'grid', gap: '.6rem'}}>
        <textarea required minLength={2} maxLength={500} rows={2} aria-label="Вопрос о встрече"
                  placeholder="Например: какие сроки обсуждали?" value={ask} onChange={e => setAsk(e.target.value)}/>
                <div className="line-actions start">
                    <select aria-label="Режим ответа" value={mode} onChange={e => setMode(e.target.value)}>
                        <option value="extractive">Поиск по цитатам</option>
                        <option value="llm" disabled={!modelConfig || modelConfig.provider === 'off'}>AI с источниками
                        </option>
                    </select>
                    <button type="submit" className="solid"
                            disabled={asking || (mode === 'llm' && !modelConfig?.allowed)}>{asking ? 'Ищем…' : 'Спросить'}</button>
                </div>
            </form>
            {mode === 'llm' && modelConfig?.external_consent_scope && !modelConfig.allowed && <button
                onClick={() => void v2<ModelConfig>(token, '/chat/consent', json('PUT', {
                    accepted: true,
                    scope: modelConfig.external_consent_scope
                })).then(setModelConfig).catch(() => setErr('Не удалось сохранить согласие.'))}>Разрешить передачу
                выбранных фрагментов модели AI</button>}
            {answers && (
                <div style={{marginTop: '1rem'}}>
                    {answers.length === 0 && <p className="muted">В тексте не найден подтверждённый ответ.</p>}
                    {answers.map((r, i) => (
                        <div key={i} className="task-row" style={{alignItems: 'center'}}>
                            <div className="task-main"><p className="task-text">{r.text}</p>{r.quote && <details>
                                <summary>Источник</summary>
                                <blockquote>{r.quote}</blockquote>
                            </details>}</div>
                            <button className="time-chip" style={{flex: 'none', alignSelf: 'center'}}
                                    onClick={() => seek(r.start, true)}>{fmtClock(r.start)}</button>
                        </div>
                    ))}
                </div>
            )}

            {taskForm && <TaskModal t={taskForm} close={() => setTaskForm(null)} save={save}/>}
        </div>
    )
}

// ============ Speakers: voice groups ↔ participants ============

type Review = {
    people: Record<string, WPerson>;
    mapping: Record<string, string>;
    lines: Record<string, string>;
    merges: Record<string, string>
}
const emptyReview: Review = {people: {}, mapping: {}, lines: {}, merges: {}}

function SpeakersTab({ws, who, busy, save, seek, playable}: {
    ws: WS; who: (v: string | null) => string; busy: string; save: Save; playable: boolean
    seek: (t: number, p?: boolean, end?: number) => void
}) {
    const [steps, setSteps] = useState<Review[]>([])
    const draft = steps.at(-1) ?? emptyReview
    const stage = (next: Review) => setSteps(s => [...s, next])
    const roster = Object.values({...Object.fromEntries(ws.participants.map(p => [p.id, p])), ...draft.people})
    const mapping = {...ws.mapping, ...draft.mapping}
    const name = (v: string) => {
        const p = roster.find(p => p.id === mapping[v]);
        return p ? `${p.first} ${p.last}`.trim() : mapping[v] === '' ? v.replace(/^speaker-/, 'Спикер ') : who(v)
    }
    const [person, setPerson] = useState<WPerson | 'new' | null>(null)
    const [voice, setVoice] = useState<string>()
    const [reviewLines, showLines] = useState(false)
    const [limit, setLimit] = useState(50)
    const [rename, setRename] = useState<Record<string, string>>({})
    const voices = useMemo(() => Array.from(new Set([...ws.turns, ...ws.rows].map(r => r.speaker).filter(Boolean))), [ws])
    const samples = useMemo(() => {
        const clips = new Map<string, { start: number; end: number }[]>()
        const detected = new Set(ws.turns.map(t => t.speaker))
        for (const r of [...ws.turns, ...ws.rows.filter(r => !detected.has(r.speaker))]) {
            if (!r.speaker || r.end <= r.start) continue
            const list = clips.get(r.speaker) ?? []
            list.push(r);
            clips.set(r.speaker, list)
        }
        for (const [v, list] of clips) clips.set(v, list.sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 3).sort((a, b) => a.start - b.start))
        return clips
    }, [ws])
    // Quick rename: one typed full name becomes a participant (first word —
    // имя, the rest — фамилия) mapped onto this voice. The regular
    // speaker_review save then propagates it to every line and to the
    // protocol draft, no extra step needed.
    function applyRename(voice: string) {
        const full = (rename[voice] ?? '').trim()
        if (!full) return
        const existing = roster.find(p => p.id === mapping[voice] && `${p.first} ${p.last}`.trim() === full)
        const p: WPerson = existing ?? {
            id: crypto.randomUUID(),
            first: full.split(/\s+/)[0],
            last: full.split(/\s+/).slice(1).join(' '),
            position: '', organization: '', role: ''
        }
        stage({...draft, people: {...draft.people, [p.id]: p}, mapping: {...draft.mapping, [voice]: p.id}})
        setRename(r => {const n = {...r}; delete n[voice]; return n})
    }
    return (
        <div className="speaker-review">
            <section className="voice-list">
                <h3>Голосовые группы · {voices.length}</h3>
                {voices.length === 0 && (
                    <p className="muted">{ws.info.speaker_status === 'disabled' ? 'Автоматическое разделение голосов не подключено.' : ws.info.speaker_status === 'failed' ? 'Разделить голоса не удалось. Расшифровка сохранена.' : ws.info.speaker_status === 'no_speech' ? 'Речь не обнаружена.' : 'Голосовые группы не определены.'} Назначить
                        группу можно, выбрав реплики во вкладке «Расшифровка».</p>
                )}
                {voices.map(v => {
                    return (
                        <article key={v} className="card">
                            <header style={{display: 'flex', alignItems: 'center', gap: '.6rem'}}>
                                <b style={{
                                    flex: 1,
                                    minWidth: 0,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap'
                                }}>{name(v)}</b>
                            </header>
                            <div className="line-actions start">{samples.get(v)?.map((clip, i) => <button
                                key={clip.start + ':' + i} disabled={!playable}
                                onClick={() => seek(clip.start, true, Math.min(clip.end, clip.start + 5))}><Icon
                                name="play" size={14}/> Образец {i + 1} · {fmtClock(clip.start)}</button>)}</div>
                            <label className="voice-field">
                                <span>Участник</span>
                                <select value={mapping[v] || ''} disabled={busy !== ''}
                                        onChange={e => stage({
                                            ...draft,
                                            mapping: {...draft.mapping, [v]: e.target.value}
                                        })}>
                                    <option value="">Не установлен</option>
                                    {roster.map(p => <option key={p.id}
                                                             value={p.id}>{`${p.first} ${p.last}`.trim()}</option>)}
                                </select>
                            </label>
                            <div className="voice-rename"><label className="voice-field">
                                <span>Назвать голос</span>
                                <input aria-label={`Имя для голоса ${name(v)}`}
                                       maxLength={80} placeholder={name(v)}
                                       value={rename[v] ?? ''} disabled={busy !== ''}
                                       onChange={e => setRename(r => ({...r, [v]: e.target.value}))}/>
                                </label><button type="button" disabled={busy !== '' || !(rename[v] ?? '').trim()}
                                        onClick={() => applyRename(v)}>Применить имя</button>
                            </div>
                            <details><summary>Дополнительные действия</summary>
                            <button style={{minHeight: 34}} onClick={() => {
                                setVoice(v);
                                setPerson(roster.find(p => p.id === mapping[v]) || 'new')
                            }}>Имя и фамилия
                            </button>
                            {voices.length > 1 && <label>Объединить с голосом <select value={draft.merges[v] ?? ''}
                                                                                      disabled={Object.values(draft.merges).includes(v)}
                                                                                      onChange={e => {
                                                                                          const merges = {...draft.merges};
                                                                                          if (e.target.value) merges[v] = e.target.value; else delete merges[v];
                                                                                          stage({...draft, merges})
                                                                                      }}>
                                <option value="">Не объединять</option>
                                {voices.filter(x => x !== v && !draft.merges[x]).map(x => <option key={x}
                                                                                                  value={x}>{name(x)}</option>)}
                            </select></label>}</details>
                        </article>
                    )
                })}
            </section>
            <section>
                <header style={{display: 'flex', alignItems: 'center', gap: '.6rem', margin: '1rem 0 .4rem'}}>
                    <h3 style={{margin: 0, flex: 1, fontSize: '1.05rem'}}>Участники · {roster.length}</h3>
                    <button onClick={() => setPerson('new')}>Добавить</button>
                </header>
                {roster.length === 0 &&
                    <p className="muted">Добавьте участников — имена появятся в протоколе и на репликах.</p>}
                {roster.map(p => (
                    <button key={p.id} onClick={() => setPerson(p)}
                            style={{
                                display: 'flex',
                                alignItems: 'baseline',
                                gap: '.8rem',
                                width: '100%',
                                textAlign: 'left',
                                padding: '.6rem .6rem',
                                borderRadius: 'var(--radius-sm)',
                                background: 'transparent',
                                border: 0,
                                cursor: 'pointer',
                                margin: '0 0 .3rem'
                            }}>
                        <b style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontSize: '.92rem'
                        }}>{`${p.first} ${p.last}`.trim()}</b>
                        <small className="muted">{[p.role, p.organization].filter(Boolean).join(' · ')}</small>
                    </button>
                ))}
            </section>
            <section className="speaker-review-footer">
                {voices.length > 0 &&
                    <button aria-expanded={reviewLines} onClick={() => showLines(!reviewLines)}>Исправить отдельные
                        реплики</button>}
                {reviewLines && <div>{ws.rows.slice(0, limit).map(r => <label key={r.id} className="speaker-line">
                    <span>{fmtClock(r.start)} · {r.text}</span><select aria-label={`Голос в ${fmtClock(r.start)}`}
                                                                       value={draft.lines[r.id] ?? r.speaker ?? ''}
                                                                       onChange={e => stage({
                                                                           ...draft,
                                                                           lines: {
                                                                               ...draft.lines,
                                                                               [r.id]: e.target.value
                                                                           }
                                                                       })}>
                    <option value="">Не определён</option>
                    {voices.map(v => <option key={v} value={v}>{name(v)}</option>)}
                </select></label>)}{limit < ws.rows.length &&
                    <button onClick={() => setLimit(limit + 50)}>Ещё реплики</button>}</div>}
                <p className="muted">{steps.length ? 'Есть несохранённые изменения.' : 'Прослушайте образцы и проверьте имена.'} Нажмите
                    «Готово», чтобы применить правки к расшифровке и черновику.</p>
                <div className="line-actions start">
                    <button disabled={!steps.length || !!busy} onClick={() => setSteps(steps.slice(0, -1))}>Отменить
                        правку
                    </button>
                    <button className="solid" disabled={!steps.length || !!busy}
                            onClick={() => void save('speaker_review', {
                                ...draft,
                                people: Object.values(draft.people)
                            })}>Готово
                    </button>
                </div>
            </section>
            {person && <PersonModal person={person === 'new' ? undefined : person} close={() => {
                setPerson(null);
                setVoice(undefined)
            }} apply={p => stage({
                ...draft,
                people: {...draft.people, [p.id]: p}, mapping: voice ? {...draft.mapping, [voice]: p.id} : draft.mapping
            })}/>}
        </div>
    )
}

// ============ History: versions, undo, machine baseline ============

function HistoryTab({ws, token, id, who, busy, save}: {
    ws: WS; token: string; id: string; who: (v: string | null) => string; busy: string; save: Save
}) {
    const [hist, setHist] = useState<{ version: number; operation: string; at: string }[]>()
    const [machine, setMachine] = useState<WLine[] | null>(null)
    const [err, setErr] = useState('')

    useEffect(() => {
        const c = new AbortController()
        void v2<{
            version: number;
            operation: string;
            at: string
        }[]>(token, `/meetings/${id}/history`, {signal: c.signal})
            .then(setHist).catch(() => setHist([]))
        return () => c.abort()
    }, [token, id, ws.version])

    async function undo() {
        setErr('')
        try {
            await save('undo', {})
        } catch (e) {
            setErr(errText(e) || 'Не удалось отменить.')
        }
    }

    return (
        <div style={{maxWidth: 760}}>
            <div className="line-actions start" style={{margin: '1rem 0 0'}}>
                <button disabled={busy !== ''} onClick={() => void undo()}>Отменить последнюю правку</button>
                <button disabled={busy !== ''}
                        onClick={() => v2<WLine[]>(token, `/meetings/${id}/machine`).then(setMachine).catch(() => setErr('Не удалось загрузить машинную версию.'))}>
                    Исходная машинная версия
                </button>
            </div>
            {err && <p role="alert" className="error">{err}</p>}

            {machine && (
                <details className="card" style={{marginTop: '1rem'}}>
                    <summary style={{fontWeight: 560}}>Машинная расшифровка · {machine.length} реплик</summary>
                    <pre style={{
                        whiteSpace: 'pre-wrap',
                        fontSize: '.85rem',
                        margin: '.6rem 0 0',
                        lineHeight: 1.6,
                        fontFamily: 'inherit'
                    }}>
            {machine.map(r => `${fmtClock(r.start)}  ${who(r.speaker)}: ${r.text}`).join('\n')}
          </pre>
                </details>
            )}

            <h3 style={{fontSize: '1.05rem', margin: '1.4rem 0 .4rem'}}>История изменений · {hist?.length ?? 0}</h3>
            {!hist && <p className="muted">Загружаем историю…</p>}
            {hist?.length === 0 && <p className="muted">Правок пока не было.</p>}
            {hist?.map(h => (
                <p key={h.version}
                   style={{display: 'flex', gap: '.6rem', fontSize: '.9rem', color: 'var(--muted)', margin: '.3rem 0'}}>
                    <time style={{color: 'var(--faint)', fontVariantNumeric: 'tabular-nums'}}>{fmtStamp(h.at)}</time>
                    v{h.version} · {OP_LABEL[h.operation] ?? h.operation}
                </p>
            ))}
        </div>
    )
}
