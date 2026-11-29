import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fmtClock, fmtStamp, json, request, v2, type Source, type Task } from '../api'
import { describe, useActivity } from '../activity'
import { navigate } from '../router'
import { Icon } from '../icons'
import { Minutes } from '../minutes'

type Speaker = { label: string; display_name: string | null }
type ConvInfo = {
  recording_id: string; language: string; recorded_at: string
  speakers: Speaker[]; turns: { start: number; end: number; label: string }[]
  segments: { speaker: string | null; display_name: string | null; source: Source }[]
  truncated: boolean
}

export function ConversationDetail({ token, id }: { token: string; id: string }) {
  const [title, setTitle] = useState(''), [renaming, setRenaming] = useState(false)
  const [bookmarked, setBookmarked] = useState(false)
  const [info, setInfo] = useState<ConvInfo>()
  // Quick actions on conversation cards deep-link via ?tab=.
  const [tab, setTab] = useState<'minutes' | 'transcript' | 'tasks'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    return t === 'transcript' || t === 'tasks' ? t : 'minutes'
  })
  const [err, setErr] = useState('')
  const [ver, refresh] = useState(0)
  const [tasks, setTasks] = useState<Task[]>([])
  const [marks, setMarks] = useState<{ id: string; start: number; end: number; label: string | null }[]>([])
  const [exporting, setExporting] = useState('')
  const activity = useActivity(id, token, true)
  const a = activity.snapshot

  useEffect(() => {
    const c = new AbortController()
    setErr(''); setInfo(undefined)
    void v2<ConvInfo>(token, `/conversations/${id}`, { signal: c.signal })
      .then(d => {
        if (c.signal.aborted) return
        setInfo(d)
        setTitle(d.recorded_at ? new Date(d.recorded_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '')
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
    void request<Task[]>(`/tasks?limit=100&offset=0`, token, { signal: c.signal })
      .then(rows => setTasks(rows.filter(t => t.source?.recording_id === id)))
      .catch(() => {})
    void v2<{ id: string; start: number; end: number; label: string | null }[]>(token, `/conversations/${id}/marks`, { signal: c.signal })
      .then(setMarks).catch(() => {})
    void v2<{ bookmarked: boolean } | null>(token, `/bookmarks`, { signal: c.signal })
      .then(rows => setBookmarked(Array.isArray(rows) ? rows.some(r => r.id === id) : false))
      .catch(() => {})
    return () => c.abort()
    // a?.record.status: refetch once the recording moves to a new state, so a
    // mark stored by the recorder lands in the UI without a manual reload.
  }, [token, id, ver, a?.record.status])

  async function saveTitle() {
    if (!title.trim() || !title.trim() || title.trim().length > 120) return
    try {
      await v2(token, `/conversations/${id}`, json('PATCH', { title: title.trim() }))
      setRenaming(false)
    } catch { setErr('Название не сохранено.') }
  }

  async function toggleBookmark() {
    try {
      if (bookmarked) {
        await v2(token, `/conversations/${id}/bookmark`, { method: 'DELETE' })
        setBookmarked(false)
      } else {
        await v2(token, `/conversations/${id}/bookmark`, { method: 'POST' })
        setBookmarked(true)
      }
    } catch { setErr('Не удалось изменить закладку.') }
  }

  function download(path: string, filename: string) {
    setExporting(path)
    void fetch(`/api/v2${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(async r => {
        if (!r.ok) throw new Error()
        const blob = await r.blob()
        const url = URL.createObjectURL(blob)
        const el = document.createElement('a')
        el.href = url; el.download = filename; el.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1500)
      })
      .catch(() => setErr('Экспорт не удался. Попробуйте ещё раз.'))
      .finally(() => setExporting(''))
  }

  async function renameSpeaker(label: string, display: string | null) {
    try {
      await v2(token, `/conversations/${id}/speakers/${encodeURIComponent(label)}`, json('PATCH', { display_name: display }))
      refresh(n => n + 1)
    } catch { setErr('Имя спикера не сохранено.') }
  }

  const ready = a?.record.status === 'ready'
  const speakerName = useCallback(
    (label: string | null) => {
      if (!label) return '—'
      const s = info?.speakers.find(x => x.label === label)
      return s?.display_name || s?.label || label
    }, [info],
  )

  return (
    <>
      <div className="conv-detail-head">
        <div className="cd-title">
          {renaming ? (
            <form onSubmit={e => { e.preventDefault(); void saveTitle() }}>
              <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} autoFocus
                onBlur={() => { if (!title.trim()) setRenaming(false) }} />
              <div className="line-actions start">
                <button type="submit" className="solid" style={{ minHeight: 36 }}>Сохранить</button>
                <button type="button" style={{ minHeight: 36 }} onClick={() => setRenaming(false)}>Отмена</button>
              </div>
            </form>
          ) : (
            <h1>{a?.record.title || (info ? `Разговор от ${fmtStamp(info.recorded_at)}` : 'Загрузка…')}</h1>
          )}
          {a && <p className="cd-meta">
            <span>{fmtStamp(a.record.recorded_at)}</span>
            {a.record.duration_seconds ? <span>{fmtClock(a.record.duration_seconds)}</span> : null}
            {a.record.size_bytes ? <span>{(a.record.size_bytes / 1048576).toFixed(1)} МиБ</span> : null}
            <span>{a.record.status === 'ready' ? 'готов' : a.record.status}</span>
          </p>}
        </div>
        <div className="conv-actions">
          <button onClick={() => setRenaming(true)}><Icon name="tasks" size={16} /> Название</button>
          <button onClick={() => void toggleBookmark()} aria-pressed={bookmarked}>
            <Icon name={bookmarked ? 'bookmark-filled' : 'bookmark'} size={16} /> {bookmarked ? 'В закладках' : 'В закладки'}
          </button>
          <button className="icon-btn" aria-label="Экспорт Markdown" title="Markdown" onClick={() => download(`/conversations/${id}/export.md`, `openlife-${id}.md`)} disabled={exporting !== ''}><Icon name="download" size={18} /></button>
          <button className="icon-btn" aria-label="Экспорт JSON" title="JSON" onClick={() => download(`/conversations/${id}/export.json`, `openlife-${id}.json`)} disabled={exporting !== ''}><Icon name="download" size={18} /></button>
        </div>
      </div>

      {err && <p role="alert" className="error" style={{ marginTop: '1rem' }}>{err} <button onClick={() => refresh(n => n + 1)}>Повторить</button></p>}

      {!ready && a && (
        <div className="card" style={{ marginTop: '1.4rem' }}>
          <p role="status">{describe(a)}</p>
          {a.record.error_code && <p className="error">Обработка не завершена ({a.record.error_code}).</p>}
          {a.record.status === 'queued' && <button disabled={Boolean(activity.pending || a.cancel_requested)} onClick={() => void activity.act('cancel')} style={{ marginTop: '.6rem' }}>Остановить обработку</button>}
          {['failed', 'cancelled'].includes(a.record.status) && <button disabled={Boolean(activity.pending)} onClick={() => void activity.act('retry')} style={{ marginTop: '.6rem' }}>Повторить обработку</button>}
          {activity.notice && <p role="status" className="muted">{activity.notice}</p>}
        </div>
      )}

      {ready && info && (
        <>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'minutes'} onClick={() => setTab('minutes')}>Протокол</button>
            <button role="tab" aria-selected={tab === 'transcript'} onClick={() => setTab('transcript')}>Расшифровка</button>
            <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>Задачи и моменты {tasks.length + marks.length ? `· ${tasks.length + marks.length}` : ''}</button>
          </div>

          {tab === 'minutes' && <Minutes recording={id} token={token} />}

          {tab === 'transcript' && (
            <TranscriptTab token={token} id={id} info={info} speakerName={speakerName}
              marks={marks} onMarks={setMarks} onRenamed={() => refresh(n => n + 1)} />
          )}

          {tab === 'tasks' && (
            <TasksTab tasks={tasks} marks={marks}
              onRefresh={() => refresh(n => n + 1)} token={token} id={id} />
          )}
        </>
      )}
    </>
  )
}

// ============ Transcript tab: player + waveform + synced text ============

function TranscriptTab({ token, id, info, speakerName, marks, onMarks, onRenamed }: {
  token: string; id: string; info: ConvInfo
  speakerName: (l: string | null) => string
  marks: { id: string; start: number; end: number; label: string | null }[]
  onMarks: (m: { id: string; start: number; end: number; label: string | null }[]) => void
  onRenamed: () => void
}) {
  const [segments, setSegments] = useState<{ id: string; start: number; end: number; text: string; speaker: string | null }[]>()
  const [failed, fail] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [markLabel, setMarkLabel] = useState('')
  const [renamingSpeaker, setRenamingSpeaker] = useState('')
  const [newName, setNewName] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    const c = new AbortController()
    fail(false)
    void request<{ segments: { id: string; start: number; end: number; text: string; speaker: string | null }[] }>(
      `/recordings/${id}/transcript`, token, { signal: c.signal },
    ).then(d => { if (!c.signal.aborted) setSegments(d.segments) })
      .catch(() => { if (!c.signal.aborted) fail(true) })
    void v2<number[]>(token, `/media/${id}/peaks`, { signal: c.signal })
      .then(p => { if (!c.signal.aborted && Array.isArray(p)) setPeaks(p) }).catch(() => {})
    return () => c.abort()
  }, [token, id])

  // Blob with auth headers: <audio src> cannot carry a Bearer token.
  const [audioUrl, setAudioUrl] = useState('')
  useEffect(() => {
    const c = new AbortController()
    void fetch(`/api/v2/media/${id}/audio`, { headers: { Authorization: `Bearer ${token}` }, signal: c.signal })
      .then(r => (r.ok ? r.blob() : Promise.reject(new Error('unavailable'))))
      .then(b => {
        if (c.signal.aborted) return
        setAudioUrl(u => { if (u) URL.revokeObjectURL(u); return URL.createObjectURL(b) })
      })
      .catch(() => { if (!c.signal.aborted) setErr('Аудио недоступно.') })
    return () => { c.abort() }
  }, [token, id])
  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl) }, [audioUrl])

  // Waveform rendering with progress.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return
    const { width, height } = el
    ctx.clearRect(0, 0, width, height)
    const n = peaks?.length ?? 96
    const played = duration ? current / duration : 0
    for (let i = 0; i < n; i++) {
      const v = peaks ? peaks[Math.floor((i / n) * peaks.length)] : 0.25
      const h = Math.max(2, v * height * 0.92)
      const x = (i / n) * width
      ctx.fillStyle = i / n <= played ? 'var(--accent)' : 'var(--fill-hover)'
      ctx.fillRect(x + 1, (height - h) / 2, Math.max(1, width / n - 2), h)
    }
  }, [peaks, current, duration])

  function seekTo(time: number) {
    const el = audioRef.current
    if (!el || !Number.isFinite(time)) return
    el.currentTime = Math.max(0, Math.min(time, el.duration || time))
    setCurrent(el.currentTime)
  }

  // Find the current segment for sync highlighting.
  useEffect(() => {
    if (!segments || !segments.length) return
    let lo = 0, hi = segments.length - 1, found = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (segments[mid].start <= current) { found = mid; lo = mid + 1 } else hi = mid - 1
    }
    setCurrentSync(found)
  }, [current, segments])

  const [synced, setSynced] = useState(0)
  function setCurrentSync(i: number) { setSynced(i) }

  useEffect(() => {
    const el = listRef.current?.children.item(synced) as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest' })
  }, [synced, playing])

  async function addMark() {
    try {
      const res = await v2<{ id: string }>(token, `/conversations/${id}/marks`, json('POST', {
        start: current, end: Math.min(current + 5, duration || current + 5), label: markLabel.trim() || null,
      }))
      const row = { id: res.id, start: current, end: current + 5, label: markLabel.trim() || null }
      onMarks([...marks, row].sort((x, y) => x.start - y.start))
      setMarkLabel('')
    } catch { setErr('Отметка не сохранена.') }
  }

  const speakers = useMemo(() => {
    const seen = new Map<string, string | null>()
    for (const s of info.speakers) seen.set(s.label, s.display_name)
    return [...seen.entries()]
  }, [info])

  return (
    <div className="wide" style={{ maxWidth: 680 }}>
      <div className="player">
        <audio ref={audioRef} src={audioUrl || undefined} preload="metadata"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onTimeUpdate={e => setCurrent(e.currentTarget.currentTime)}
          onLoadedMetadata={e => { setDuration(e.currentTarget.duration || 0); e.currentTarget.playbackRate = speed }}
          onEnded={() => setPlaying(false)} />
        <div className="player-row">
          <button className="player-play" aria-label={playing ? 'Пауза' : 'Слушать'}
            onClick={() => { const el = audioRef.current; if (!el) return; if (el.paused) void el.play(); else el.pause() }}>
            <Icon name={playing ? 'pause' : 'play'} size={20} />
          </button>
          <span className="player-time">{fmtClock(current)} / {fmtClock(duration)}</span>
          <div className="waveform-wrap">
            <canvas ref={canvasRef} width={640} height={52}
              onPointerDown={e => {
                const rect = e.currentTarget.getBoundingClientRect()
                seekTo(((e.clientX - rect.left) / rect.width) * (duration || 0))
              }} />
          </div>
        </div>
        <div className="player-controls">
          <button className={'speed-btn' + (speed === 1 ? ' on' : '')} onClick={() => toggleSpeed(1)}>1×</button>
          <button className={'speed-btn' + (speed === 1.5 ? ' on' : '')} onClick={() => toggleSpeed(1.5)}>1.5×</button>
          <button className={'speed-btn' + (speed === 2 ? ' on' : '')} onClick={() => toggleSpeed(2)}>2×</button>
          <span style={{ flex: 1 }} />
          <span className="player-marks" style={{ marginLeft: 'auto' }}>
            {marks.slice(0, 4).map(m => (
              <button key={m.id} title={m.label || 'Момент'} onClick={() => seekTo(m.start)}>
                <span style={{ display: 'inline-flex', verticalAlign: '-2px' }}><Icon name="flag" size={12} /></span> {fmtClock(m.start)}
              </button>
            ))}
          </span>
        </div>
      </div>

      <div className="line-actions start" style={{ margin: '1rem 0 .4rem' }}>
        <input value={markLabel} onChange={e => setMarkLabel(e.target.value)} maxLength={120}
          placeholder="Подпись к моменту (необязательно)" aria-label="Подпись к моменту" style={{ flex: 1, minHeight: 40 }} />
        <button onClick={() => void addMark()} disabled={current === 0 && duration === 0}>
          <Icon name="flag" size={15} /> Отметить {current > 0 ? fmtClock(current) : ''}
        </button>
      </div>
      {err && <p role="alert" className="error">{err}</p>}

      <div className="transcript-sync" ref={listRef}>
        {failed && <p role="alert" className="error" style={{ padding: '1rem' }}>Не удалось получить текст.</p>}
        {!segments && !failed && <p className="muted" style={{ padding: '1rem' }}>Загрузка расшифровки…</p>}
        {segments?.length === 0 && <p className="muted" style={{ padding: '1rem' }}>Речь не обнаружена.</p>}
        {segments?.map((s, i) => (
          <div key={s.id} className={'transcript-line' + (i === synced && playing ? ' current' : '')}
            onPointerDown={() => seekTo(s.start)}>
            <span className="t-time">{fmtClock(s.start)}</span>
            <span className="t-speaker">{speakerName(s.speaker)}</span>
            <span className="t-text">{s.text}</span>
          </div>
        ))}
      </div>

      {speakers.length > 0 && (
        <details className="card" style={{ marginTop: '1rem' }}>
          <summary style={{ fontWeight: 560, fontSize: '.95rem' }}>Спикеры · {speakers.length}</summary>
          <div className="line-actions start" style={{ display: 'grid', gap: '.5rem' }}>
            {speakers.map(([label, name]) => (
              <div key={label} className="line-actions start" style={{ width: '100%' }}>
                <span style={{ flex: 1 }}>{name || label}</span>
                {renamingSpeaker === label ? (
                  <>
                    <input value={newName} onChange={e => setNewName(e.target.value)} maxLength={80} autoFocus
                      style={{ maxWidth: '12rem', minHeight: 36 }} aria-label={`Имя для ${label}`} />
                    <button className="solid" style={{ minHeight: 36 }} onClick={async () => {
                      await v2(token, `/conversations/${id}/speakers/${encodeURIComponent(label)}`, json('PATCH', { display_name: newName.trim() || null }))
                      setRenamingSpeaker(''); onRenamed()
                    }}>Сохранить</button>
                    <button style={{ minHeight: 36 }} onClick={() => setRenamingSpeaker('')}>Отмена</button>
                  </>
                ) : (
                  <button onClick={() => { setRenamingSpeaker(label); setNewName(name ?? '') }}>Переименовать</button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )

  function toggleSpeed(v: number) {
    const el = audioRef.current
    if (!el) return
    el.playbackRate = v
    setSpeed(v)
  }
}

function TasksTab({ tasks, marks, token, id, onRefresh }: {
  tasks: Task[]; marks: { id: string; start: number; end: number; label: string | null }[]
  token: string; id: string; onRefresh: () => void
}) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  async function setStatus(taskId: string, status: string) {
    setBusy(taskId); setErr('')
    try { await request<Task>(`/tasks/${taskId}`, token, json('PATCH', { status })); onRefresh() }
    catch { setErr('Не удалось изменить статус.') } finally { setBusy('') }
  }
  const states: Record<string, string> = { suggested: 'Предложено', accepted: 'Принято', in_progress: 'В работе', done: 'Готово', dismissed: 'Отклонено', cancelled: 'Отменено' }
  return (
    <div style={{ maxWidth: 680 }}>
      {err && <p role="alert" className="error">{err}</p>}
      <h3 style={{ fontSize: '1.05rem', margin: '1rem 0 .4rem' }}>Задачи из разговора · {tasks.length}</h3>
      {tasks.length === 0 && <p className="muted">Поручений в этой записи не найдено.</p>}
      {tasks.map(t => (
        <article key={t.id} className="task-row">
          <div className="task-main">
            <p className={'task-text ' + t.status}>{t.description}</p>
            {t.deadline && <small className="muted">до {t.deadline}</small>}
            {t.source && <details><summary>Источник · {fmtClock(t.source.start)}–{fmtClock(t.source.end)}</summary><blockquote>{t.source.quote}</blockquote></details>}
          </div>
          <select aria-label="Статус задачи" value={t.status} disabled={busy !== ''} onChange={e => void setStatus(t.id, e.target.value)}>
            {Object.entries(states).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </article>
      ))}
      <h3 style={{ fontSize: '1.05rem', margin: '1.4rem 0 .4rem' }}>Отмеченные моменты · {marks.length}</h3>
      {marks.length === 0 && <p className="muted">Моменты можно отметить в расшифровке, когда слушаете запись.</p>}
      {marks.map(m => (
        <p key={m.id} className="mark-row" style={{ display: 'flex', gap: '.6rem', color: 'var(--muted)', fontSize: '.9rem' }}>
          <time style={{ color: 'var(--faint)', fontVariantNumeric: 'tabular-nums' }}>{fmtClock(m.start)}</time>
          {m.label || 'Важный момент'}
        </p>
      ))}
    </div>
  )
}
