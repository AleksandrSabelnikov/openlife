import {DateBox} from '../date-box'
import {ProcessingPrefs} from './processing-prefs'
import {useCallback, useEffect, useRef, useState} from 'react'
import {fmtBytes, request, uploadMeeting, v2, type RecordingLimits} from '../api'
import {describe, makeId, terminal, useActivity} from '../activity'
import {navigate} from '../router'
import {Icon} from '../icons'
import {toast} from '../toast-store'

type Person = { id: string; first: string; last: string; position: string; organization: string; role: string }
type Template = {
    id: string;
    name: string;
    sections: string[];
    required: string[];
    analysis: boolean;
    builtin: boolean
}

const errors: Record<string, string> = {
    invalid_credentials: 'Проверьте почту и пароль.',
    registration_conflict: 'Этот адрес уже зарегистрирован.',
    registration_disabled: 'Регистрация закрыта.',
    audio_too_large: 'Файл превышает допустимый размер.',
    prepared_audio_too_large: 'Подготовленная запись превышает лимит.',
    processing_consent_required: 'Разрешите обработку аудио перед отправкой.',
    audio_too_long: 'Запись длиннее допустимого. Разделите её на части.',
    invalid_audio: 'Не удалось прочитать аудио. Проверьте формат файла.',
    no_decodable_audio: 'В файле нет поддерживаемой звуковой дорожки.',
    unsupported_media_type: 'Формат файла не поддерживается.',
    invalid_meeting_upload: 'Проверьте поля формы и файлы.',
    idempotency_key_conflict: 'Файл уже отправлялся. Откройте предыдущую запись.',
    media_preparation_busy: 'Сервер занят подготовкой другой записи. Повторите через минуту.',
    recording_not_ready: 'Выбранная запись ещё не готова.',
}

const STEPS = ['Детали', 'Участники и анализ', 'Обработка']
const AUDIO_EXT = /\.(mp3|wav|flac|ogg|m4a|mp4|webm|mov|aac|mkv|3gp)$/i

const F_LABEL = {fontSize: '.85rem', color: 'var(--muted)', display: 'grid', gap: '.35rem'}

function localDateTime(): string {
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const personName = (p: Person) => `${p.first} ${p.last}`.trim()

function FileDetails({file, index}: {file: File; index: number}) {
    const [duration, setDuration] = useState('Читаем длительность…')
    useEffect(() => {
        const media = document.createElement('video')
        const url = URL.createObjectURL(file)
        const dispose = () => {
            media.onloadedmetadata = media.onerror = null
            clearTimeout(timer)
            media.removeAttribute('src')
            media.load()
            URL.revokeObjectURL(url)
        }
        const finish = () => {
            const s = Math.floor(media.duration)
            const clock = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
            if (s < 3600) clock.shift()
            setDuration(Number.isFinite(s) && s >= 0
                ? `Длительность: ${clock.map((n, i) => i ? String(n).padStart(2, '0') : n).join(':')}`
                : 'Длительность неизвестна')
            dispose()
        }
        setDuration('Читаем длительность…')
        const timer = window.setTimeout(finish, 10000)
        media.preload = 'metadata'
        media.onloadedmetadata = media.onerror = finish
        media.src = url
        return dispose
    }, [file])
    return <div className="upload-file-details">
        <strong>{index + 1}. {file.name}</strong>
        <small className="muted">{file.name.split('.').pop()?.toUpperCase()} · {file.size < 1048576
            ? `${Math.ceil(file.size / 1024)} КиБ` : fmtBytes(file.size)} · {duration}</small>
    </div>
}

export function UploadPage({token, onLogout, initialFiles = []}: {
    initialFiles?: File[];
    token: string;
    onLogout: () => void
}) {
    void onLogout
    const [step, setStep] = useState(0)
    const [advanced, setAdvanced] = useState(false)
    // Step 0: meeting details.
    const [title, setTitle] = useState(initialFiles[0]?.name.replace(/\.[^.]+$/, '').slice(0, 120) || '')
    const [desc, setDesc] = useState('')
    const [org, setOrg] = useState('')
    const [project, setProject] = useState('')
    const [dt, setDt] = useState(localDateTime)
    // Step 1: participants and analysis.
    const [lang, setLang] = useState('auto')
    const [template, setTemplate] = useState('0')
    const [analysis, setAnalysis] = useState(true)
    const [count, setCount] = useState('')
    const [people, setPeople] = useState<Person[]>([])
    const [personModal, setPersonModal] = useState(false)
    const [files, setFiles] = useState<File[]>(() => initialFiles.filter(f => AUDIO_EXT.test(f.name) && f.size).slice(0, 12))
    // Shared.
    const [permitted, setPermitted] = useState(false)
    type ProtocolConsent = { external_consent_scope: string | null; auto_protocol: boolean }
    const [protocolConsent, setProtocolConsent] = useState<ProtocolConsent>()
    const [enableAutoProtocol, setEnableAutoProtocol] = useState(false)
    const [limits, setLimits] = useState<RecordingLimits>()
    const [templates, setTemplates] = useState<Template[]>()
    const [dataErr, setDataErr] = useState('')
    const [id, select] = useState<string>()
    const [submittedTitle, setSubmittedTitle] = useState('')
    const [pct, setPct] = useState<number | null>(null)
    const [transferInfo, setTransferInfo] = useState('')
    const [drag, setDrag] = useState(false)
    const [err, fail] = useState(initialFiles.length !== files.length ? 'Проверьте файлы: принимаются до 12 непустых записей поддерживаемого формата.' : '')
    const [notice, inform] = useState('')
    const [revision, refresh] = useState(0)
    const input = useRef<HTMLInputElement>(null)
    const inflight = useRef<AbortController | null>(null)
    const key = useRef(makeId())
    const alive = useRef(true)
    const activity = useActivity(id, token, Boolean(token && id))
    const a = activity.snapshot

    useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
            inflight.current?.abort()
        }
    }, [])

    useEffect(() => {
        if (!token) return
        const c = new AbortController()
        void v2<ProtocolConsent>(token, '/chat/config', {signal: c.signal})
            .then(cfg => { if (!c.signal.aborted) setProtocolConsent(cfg) })
            .catch(() => {})
        void request<RecordingLimits>('/recordings/limits', token, {signal: c.signal})
            .then(l => {
                if (!c.signal.aborted) setLimits(l)
            })
            .catch(() => {
            })
        void v2<Template[]>(token, '/meetings/templates', {signal: c.signal})
            .then(t => {
                if (!c.signal.aborted) setTemplates(t.filter(item => item.builtin))
            })
            .catch(() => {
                if (!c.signal.aborted) setDataErr('Не удалось загрузить шаблоны протокола.')
            })
        return () => c.abort()
    }, [token, revision, a?.record.status])

    const totalSize = files.reduce((n, f) => n + f.size, 0)
    const overLimit = Boolean(limits && totalSize > limits.max_upload_bytes)
    const validCount = !count || (Number.isInteger(+count) && +count >= 1 && +count <= 64)
    const canUpload = files.length > 0 && files.length <= 12 && !overLimit
    const transferring = pct !== null

    function addFiles(incoming: File[]) {
        if (inflight.current) return
        const bad = incoming.filter(f => !AUDIO_EXT.test(f.name) || !f.size)
        if (bad.length) {
            fail('Выберите непустые аудио- или видеофайлы поддерживаемого формата.');
            return
        }
        fail('')
        setFiles(prev => {
            const next = [...prev, ...incoming]
            if (next.length > 12) fail('Не больше 12 файлов в одной встрече.')
            return next.slice(0, 12)
        })
        key.current = makeId()
    }

    function removeFile(index: number) {
        setFiles(prev => prev.filter((_, n) => n !== index))
        key.current = makeId()
    }

    function moveFile(index: number, direction: -1 | 1) {
        setFiles(prev => {
            const next = [...prev]
            const dest = index + direction
            if (dest < 0 || dest >= next.length) return prev
            ;[next[index], next[dest]] = [next[dest], next[index]]
            return next
        })
        key.current = makeId()
    }

    const effectiveTitle = title.trim() || files[0]?.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Запись'
    const info = () => ({
        title: effectiveTitle, description: desc, organization: org, project,
        date: new Date(dt).toISOString(),
        language: lang, template,
        speaker_count: count ? +count : null,
        participants: people,
        analysis,
    })

    const received = useCallback((record: { id: string }) => {
        select(record.id)
        setFiles([]);
        setPct(null)
        inform('')
    }, [])

    async function submit() {
        if (!canUpload || !validCount || inflight.current || !permitted) return
        const c = new AbortController()
        inflight.current = c;
        fail('');
        inform('');
        setSubmittedTitle(effectiveTitle)
        setPct(0)
        const started = performance.now()
        setTransferInfo('')
        try {
            if (analysis && enableAutoProtocol && !protocolConsent?.auto_protocol && protocolConsent?.external_consent_scope) {
                try {
                    const cfg = await v2<ProtocolConsent>(token, '/chat/consent', {
                        method: 'PUT',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({accepted: true, scope: protocolConsent.external_consent_scope, auto_protocol: true}),
                        signal: c.signal,
                    })
                    if (!cfg.auto_protocol) throw new Error('protocol_consent')
                    setProtocolConsent(cfg)
                    setEnableAutoProtocol(false)
                } catch {
                    if (!c.signal.aborted) fail('Не удалось сохранить согласие на автоматический протокол. Попробуйте ещё раз.')
                    return
                }
            }
            const r = await uploadMeeting(token, info(), files, key.current, c.signal, (p, loaded, total) => {
                if (!alive.current) return
                setPct(p)
                const elapsed = (performance.now() - started) / 1000
                const rate = loaded / elapsed
                const remaining = Math.ceil((total - loaded) / rate)
                const estimate = elapsed >= 2 && rate > 0 && p < 100
                    ? ` · ${Math.round(rate / 1024)} КиБ/с · осталось ≈ ${remaining >= 60 ? Math.ceil(remaining / 60) + ' мин' : remaining + ' с'}`
                    : ''
                setTransferInfo(`${fmtBytes(loaded)} из ${fmtBytes(total)}${estimate}`)
            })
            if (r.reused || r.status === 'ready') {
                toast(r.status === 'ready' ? 'Эта запись уже расшифрована. Открываем ваш протокол.'
                    : 'Такая запись уже есть. Открываем её карточку.')
                navigate(`/app/conversations/${r.id}`)
            } else received(r)
        } catch (e) {
            if (e instanceof DOMException && e.name === 'AbortError') { /* cancelled by the user */
            } else if (e instanceof Error && e.message === 'network') fail('Связь прервана. Повторите отправку — повторный запрос безопасен.')
            else fail(errors[e instanceof Error ? e.message : ''] ?? (e instanceof Error && e.message.startsWith('Достигнут лимит:') ? e.message : 'Файл не принят. Проверьте формат и попробуйте ещё раз.'))
        } finally {
            inflight.current = null
            if (alive.current) setPct(null)
        }
    }

    const ready = a?.record.status === 'ready'
    useEffect(() => {
        if (ready && id) navigate(`/app/conversations/${id}`, true)
    }, [ready, id])
    const transfer = transferring && (
        <div className="transfer meeting-transfer">
            <div className="upload-stage"><Icon name="upload" size={20}/>
                <strong>{pct === 100 ? 'Файлы переданы' : 'Загрузка записи'}</strong>
                <b>{pct}%</b></div>
            <progress aria-label="Передача файлов" value={pct ?? 0} max={100}/>
            {transferInfo && <small>{transferInfo}</small>}
            <p role="status">{pct === 100 ? 'Сервер проверяет запись…' : 'Передаём файлы на сервер…'}</p>
            <button type="button" onClick={() => inflight.current?.abort()}>Отменить отправку</button>
        </div>
    )
    const filePicker = (
        <>
            <input hidden ref={input} type="file" multiple aria-label="Аудиофайлы"
                   accept="audio/*,video/*,.mkv,.3gp" onChange={e => {
                       addFiles(Array.from(e.target.files || []))
                       e.target.value = ''
                   }}/>
            {files.length ? files.length < 12 && <button type="button" className="ghost" onClick={() => input.current?.click()}>Добавить ещё файл</button> :
        <section aria-label="Файлы встречи" className={'file-area' + (drag ? ' drag-over' : '')}
                 onDragOver={e => {
                     e.preventDefault()
                     setDrag(e.dataTransfer.types.includes('Files'))
                 }}
                 onDragLeave={e => {
                     if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
                 }}
                 onDrop={e => {
                     e.preventDefault()
                     setDrag(false)
                     addFiles(Array.from(e.dataTransfer.files))
                 }}>
            <div className="upload-glyph" aria-hidden="true"><Icon name="upload" size={26}/></div>
            <button type="button" className="solid file-button" onClick={() => input.current?.click()}>
                Выберите файлы или перетащите сюда
            </button>
            <p className="muted">Аудио и видео · до 12 файлов, в порядке воспроизведения</p>
        </section>}
        </>
    )
    const fileList = files.length > 0 && <>
        {files.map((f, i) => (
            <div key={`${f.name}-${i}`} className="wiz-file">
                <span className="upload-file-icon"><Icon name="play" size={19}/></span>
                <FileDetails file={f} index={i}/>
                {step === 0 && !transferring && <div>
                    {files.length > 1 && <>
                        <button type="button" aria-label={`Переместить выше: ${f.name}`} disabled={!i} onClick={() => moveFile(i, -1)}>↑</button>
                        <button type="button" aria-label={`Переместить ниже: ${f.name}`} disabled={i === files.length - 1} onClick={() => moveFile(i, 1)}>↓</button>
                    </>}
                    <button type="button" aria-label={`Убрать файл ${f.name}`} onClick={() => removeFile(i)}><Icon name="close" size={14}/></button>
                </div>}
            </div>
        ))}
        {overLimit && <p role="alert">Файлы превышают допустимый размер загрузки.</p>}
    </>

    const autoProtocolOption = analysis && permitted && Boolean(protocolConsent?.external_consent_scope) && (
        protocolConsent?.auto_protocol
            ? <p className="muted small">После расшифровки протокол сформируется автоматически.</p>
            : <label className="consent-check">
                <input type="checkbox" checked={enableAutoProtocol} disabled={transferring}
                       onChange={e => setEnableAutoProtocol(e.target.checked)}/>
                Разрешаю передавать стенограммы новых записей настроенной AI-модели для автоматического протокола.
            </label>
    )

    return (
        <div className="meeting-wizard">
            {!id && <>
                {!advanced ? <>
                    <div className="page-intro"><span className="kicker">НОВАЯ ВСТРЕЧА</span><h1>Расшифровать запись<span className="dot">.</span></h1></div>
                    <section className="wiz-form">
                        {fileList}
                        {!transferring && filePicker}
                         {files.length > 0 && <ProcessingPrefs token={token} onReady={setPermitted}/>}
                         {files.length > 0 && autoProtocolOption}
                        {transfer || (files.length > 0 && <div className="line-actions end">
                            <button onClick={() => {setTitle(effectiveTitle); setPermitted(false); setAdvanced(true)}}>Настроить</button>
                            <button className="solid" disabled={!canUpload || !permitted || !validCount}
                                    onClick={() => void submit()}>Расшифровать</button>
                        </div>)}
                    </section>
                </> : <>
                <div className="page-intro"><span className="kicker">НОВАЯ ВСТРЕЧА</span>
                    <h1 key={step} className="wiz-slide">{['Детали встречи', 'Участники и анализ', 'Всё готово к обработке'][step]}<span
                        className="dot">.</span>
                    </h1></div>
                <nav className="wiz-steps" aria-label="Шаги создания встречи">
                    {STEPS.map((l, i) => <span key={l} aria-current={i === step ? 'step' : undefined}
                                               className={i === step ? 'active' : i < step ? 'done' : ''}><b
                        className="step-number">{i < step ? '✓' : i + 1}</b>{l}</span>)}
                </nav>
                {step === 0 && (
                    <form key={0} className="wiz-form wiz-slide" onSubmit={e => {
                        e.preventDefault();
                        if (title.trim() && canUpload) {
                            key.current = makeId();
                            setStep(1)
                        }
                    }}>
                        <label style={F_LABEL}>Название<input required maxLength={120} autoFocus value={title}
                                                              onChange={e => setTitle(e.target.value)}/></label>
                        <label style={F_LABEL}>Описание / цель<textarea rows={3} maxLength={3000} value={desc}
                                                                        onChange={e => setDesc(e.target.value)}/></label>
                        <div className="wiz-cols">
                            <div style={F_LABEL}>Дата и время
                                <DateBox value={dt} label="Дата и время" onChange={setDt}/>
                            </div>
                            <label style={F_LABEL}>Проект<input maxLength={160} value={project}
                                                                onChange={e => setProject(e.target.value)}/></label>
                        </div>
                        <label style={F_LABEL}>Организация<input maxLength={160} value={org}
                                                                 onChange={e => setOrg(e.target.value)}/></label>
                        {fileList}
                        {filePicker}
                        <div className="line-actions end">
                            <button type="button" onClick={() => setAdvanced(false)}>Быстрая загрузка</button>
                            <button type="submit" className="solid" disabled={!title.trim() || !canUpload}>Далее</button>
                        </div>
                    </form>
                )}
                {step === 1 && (
                    <div key={1} className="wiz-form wiz-slide">
                        <div style={F_LABEL}>Язык
                            <SelectBox
                                value={lang}
                                label="Язык"
                                options={[
                                    ['auto', 'Определить автоматически'],
                                    ['ru', 'Русский'],
                                    ['en', 'Английский'],
                                    ['mixed', 'Смешанная речь'],
                                ]}
                                onChange={setLang}
                            />
                        </div>
                        <div style={F_LABEL}>Шаблон протокола
                            <SelectBox
                                value={template}
                                label="Шаблон протокола"
                                options={(templates ?? []).map(t => [t.id, t.name] as [string, string])}
                                onChange={v => {
                                    setTemplate(v);
                                    setAnalysis(templates?.find(t => t.id === v)?.analysis ?? true)
                                }}
                            />
                        </div>
                        <label style={F_LABEL}>Число голосов (пусто — автоматически)
                            <input type="number" min={1} max={64} value={count}
                                   onChange={e => setCount(e.target.value)}/>
                        </label>
                        {people.map(p => (
                            <div key={p.id} className="wiz-person">
                                <span><b>{personName(p)}</b>{p.role ? <small> · {p.role}</small> : null}</span>
                                <button aria-label={`Убрать участника ${personName(p)}`} disabled={transferring}
                                        onClick={() => setPeople(people.filter(x => x.id !== p.id))}><Icon name="close"
                                                                                                           size={14}/>
                                </button>
                            </div>
                        ))}
                        <div className="line-actions start">
                            <button disabled={transferring} onClick={() => setPersonModal(true)}>Добавить участника
                            </button>
                        </div>
                        <p className="muted small">Имена сопоставляются с голосами вручную после распознавания.</p>
                        <label className="consent-check"><input type="checkbox" checked={analysis}
                                                                onChange={e => setAnalysis(e.target.checked)}/>Выделять
                            решения и предлагать поручения</label>
                        <div className="line-actions end">
                            <button onClick={() => setStep(0)}>Назад</button>
                            <button className="solid" disabled={!templates || !validCount} onClick={() => {
                                key.current = makeId();
                                setStep(2)
                            }}>Далее
                            </button>
                        </div>
                    </div>
                )}
                {step === 2 && (
                    <div key={2} className="wiz-form wiz-slide">
                         <ProcessingPrefs token={token} onReady={setPermitted}/>
                         {autoProtocolOption}
                        {fileList}
                        {transfer || (
                            <div className="line-actions end">
                                <button onClick={() => setStep(1)}>Назад</button>
                                <button className="solid"
                                        disabled={!canUpload || !permitted || !validCount}
                                        onClick={() => void submit()}>Начать обработку
                                </button>
                            </div>
                        )}
                    </div>
                )}
                </>}
                {((advanced && dataErr) || err || overLimit) && <p className="error" role="alert">
                    {overLimit ? 'Файлы превышают допустимый размер.' : err || dataErr}
                    {err && <button onClick={() => {
                        fail('');
                        refresh(n => n + 1)
                    }}>Обновить</button>}
                </p>}
                {notice && <p role="status" className="muted">{notice}</p>}
                {personModal && <PersonForm close={() => setPersonModal(false)} save={p => {
                    setPeople([...people, p]);
                    setPersonModal(false)
                }}/>}
            </>}
            {id && <JobPanel key={id} id={id} title={submittedTitle} token={token} activity={activity} ready={ready}
                             onOpen={() => navigate(`/app/conversations/${id}`)} onCollapse={() => {
                select(undefined);
                setStep(0)
                setFiles([])
            }}/>}
        </div>
    )
}

// Themed listbox: native <select> dropdowns are unstyleable — the OS paints
// its own blue selection list, which breaks the dark theme.
function SelectBox({ label, value, options, onChange, disabled }: {
    label: string
    value: string
    options: [string, string][]
    onChange: (v: string) => void
    disabled?: boolean
}) {
    const [open, setOpen] = useState(false)
    const [cursor, setCursor] = useState(0)
    const root = useRef<HTMLDivElement>(null)
    const btn = useRef<HTMLButtonElement>(null)
    const active = Math.max(0, options.findIndex(([v]) => v === value))
    const current = options[active]?.[1] ?? ''

    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false)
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

    const choose = (v: string) => {
        onChange(v)
        setOpen(false)
        btn.current?.focus()
    }

    return (
        <div className="sel" ref={root}>
            <button
                ref={btn}
                type="button"
                className="sel-trigger"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={label}
                disabled={disabled}
                onClick={() => {
                    setOpen(!open)
                    setCursor(active)
                }}
                onKeyDown={e => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        if (!open) setOpen(true)
                        setCursor(c => Math.min(options.length - 1, Math.max(0, c + (e.key === 'ArrowDown' ? 1 : -1))))
                    } else if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (open) choose(options[cursor]?.[0] ?? value)
                        else setOpen(true)
                    }
                }}
            >
                <span className={current ? '' : 'muted'}>{current || label}</span>
                <Icon name="down" size={14} className={'sel-caret' + (open ? ' open' : '')}/>
            </button>
            {open && (
                <div className="sel-menu" role="listbox" aria-label={label}>
                    {options.map(([v, l], i) => (
                        <button
                            key={v}
                            type="button"
                            role="option"
                            aria-selected={v === value}
                            className={'sel-opt' + (v === value ? ' on' : '') + (i === cursor ? ' hot' : '')}
                            onMouseEnter={() => setCursor(i)}
                            onClick={() => choose(v)}
                        >
                            {l}
                            {v === value && <span className="sel-tick" aria-hidden="true">✓</span>}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

function PersonForm({close, save}: { close: () => void; save: (p: Person) => void }) {
    const [v, setV] = useState<Person>({
        id: crypto.randomUUID(),
        first: '',
        last: '',
        position: '',
        organization: '',
        role: ''
    })
    const [err, setErr] = useState('')

    function submit(e: React.FormEvent) {
        e.preventDefault()
        if (!v.first.trim()) {
            setErr('Укажите имя участника.');
            return
        }
        save(v);
        close()
    }

    return (
        <div className="modal-backdrop" onPointerDown={e => {
            if (e.target === e.currentTarget) close()
        }}>
            <div className="modal modal-form" role="dialog" aria-label="Новый участник">
                <div className="modal-input-row">
                    <Icon name="user" size={18}/>
                    <b style={{fontSize: '.95rem', flex: 1}}>Участник</b>
                    <button className="icon-btn" onClick={close} aria-label="Закрыть"><Icon name="close" size={16}/>
                    </button>
                </div>
                <div className="modal-body">
                    {err && <p role="alert" className="error" style={{padding: '.5rem'}}>{err}</p>}
                    <form onSubmit={e => submit(e)} style={{display: 'grid', gap: '.7rem', padding: '.5rem'}}>
                        <label style={F_LABEL}>Имя<input required maxLength={100} autoFocus value={v.first}
                                                         onChange={e => setV({...v, first: e.target.value})}/></label>
                        <label style={F_LABEL}>Фамилия<input maxLength={100} value={v.last} onChange={e => setV({
                            ...v,
                            last: e.target.value
                        })}/></label>
                        <label style={F_LABEL}>Должность<input maxLength={120} value={v.position}
                                                               onChange={e => setV({...v, position: e.target.value})}/></label>
                        <label style={F_LABEL}>Организация<input maxLength={160} value={v.organization}
                                                                 onChange={e => setV({
                                                                     ...v,
                                                                     organization: e.target.value
                                                                 })}/></label>
                        <label style={F_LABEL}>Роль в совещании<input maxLength={100}
                                                                      placeholder="Председатель, секретарь…"
                                                                      value={v.role} onChange={e => setV({
                            ...v,
                            role: e.target.value
                        })}/></label>
                        <div className="line-actions start" style={{padding: '0 .25rem'}}>
                            <button type="submit" className="solid">Сохранить</button>
                            <button type="button" onClick={close}>Отмена</button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    )
}

const meetingStatuses: Record<string, string> = {
    queued: 'Запись в очереди',
    starting: 'Готовим запись к расшифровке',
    downloading: 'Готовим запись к расшифровке',
    normalizing: 'Готовим запись к расшифровке',
    transcribing: 'Расшифровываем речь',
    diarizing: 'Разделяем голоса участников',
    extracting: 'Выделяем решения и задачи',
    embedding: 'Сохраняем результат',
    saving: 'Сохраняем результат',
    retrying: 'Ждём повторной попытки',
}

function JobPanel({token, id, title, activity, ready, onOpen, onCollapse}: {
    token: string; id: string; title: string; ready: boolean
    activity: ReturnType<typeof useActivity>; onOpen: () => void; onCollapse: () => void
}) {
    const a = activity.snapshot
    const stage = a?.events.at(-1)?.stage ?? a?.record.status ?? ''
    const finished = !!a && terminal(a.record.status)
    const label = !a ? 'Файл принят. Получаем статус обработки…'
        : ready ? 'Расшифровка готова'
            : finished || a.cancel_requested ? describe(a) : meetingStatuses[stage] ?? describe(a)
    const [voices, setVoices] = useState<number>()
    useEffect(() => {
        if (!ready) return
        const c = new AbortController()
        void v2<{ speakers: unknown[] }>(token, `/conversations/${id}`, {signal: c.signal})
            .then(r => {
                if (!c.signal.aborted) setVoices(r.speakers.length)
            }).catch(() => {
            })
        return () => c.abort()
    }, [ready, token, id])
    return (
        <section className="job" aria-label="Обработка записи">
            <div className="job-head">
                <div><span className="kicker">{ready ? 'РЕЗУЛЬТАТ' : 'ОБРАБОТКА'}</span>
                 <h2>{a?.record.title || title}</h2></div>
            </div>
            <p role="status"><strong>{label}</strong></p>
            {!finished && <p className="muted">Можно уйти со страницы. Обработка продолжится, а статус останется в карточке встречи.</p>}
            {(activity.connection === 'offline' || activity.connection === 'reconnecting') &&
                <p>Связи нет. Показан последний известный статус.</p>}
            {ready && voices !== undefined &&
                <p>Спикеров определено: <b>{voices}</b>. Имена можно указать в карточке разговора.</p>}
            {a?.record.error_code &&
                <p className="error">{errors[a.record.error_code] ?? 'Обработка не завершена.'}</p>}
            {a?.record.status === 'failed' &&
                <p>Запись осталась в «Разговорах». Повторите обработку — загружать файл заново не нужно.</p>}
            {a?.record.status === 'upload_failed' &&
                <p>Загрузка прервалась. Выберите исходный файл и отправьте его ещё раз.</p>}
            {a?.record.status === 'queued' && <button disabled={Boolean(activity.pending || a.cancel_requested)}
                                                      onClick={() => void activity.act('cancel')}>Остановить
                обработку</button>}
            {['failed', 'cancelled'].includes(a?.record.status ?? '') &&
                <button disabled={Boolean(activity.pending)} onClick={() => void activity.act('retry')}>Повторить
                    обработку</button>}
            {activity.notice && <p role="status" className="muted">{activity.notice}</p>}
            <div className="line-actions start">
                <button className="solid" onClick={onOpen}>
                    {ready || finished ? 'Открыть карточку разговора' : 'Следить за встречей'}
                </button>
                <button onClick={onCollapse}>Свернуть</button>
            </div>
        </section>
    )
}
