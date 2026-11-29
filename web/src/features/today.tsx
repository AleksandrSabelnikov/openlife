import { useEffect, useState } from 'react'
import { fmtClock, fmtRelDate, v2, type Conversation, type DayView } from '../api'
import { navigate } from '../router'
import { Icon } from '../icons'

function todayISO(offsetDays: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

export function TodayPage({ token }: { token: string }) {
  const [day, setDay] = useState(() => todayISO(0))
  const [data, setData] = useState<DayView>()
  const [err, setErr] = useState('')
  const [ver, refresh] = useState(0)
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

  useEffect(() => {
    const c = new AbortController()
    setErr('')
    void v2<DayView>(token, `/day?date=${day}&tz=${encodeURIComponent(tz)}`, { signal: c.signal })
      .then(d => { if (!c.signal.aborted) setData(d) })
      .catch(() => { if (!c.signal.aborted) setErr('Не удалось открыть день. Проверьте соединение.') })
    return () => c.abort()
  }, [token, day, ver, tz])

  const stats = data?.stats
  return (
    <>
      <div className="page-intro">
        <span className="kicker">СЕГОДНЯ</span>
        <div className="day-head">
          <h1>{new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })}</h1>
          <span className="line-actions" style={{ margin: 0 }}>
            <button className="icon-btn" aria-label="Предыдущий день" onClick={() => setDay(d => shiftDay(d, -1))}><Icon name="left" size={18} /></button>
            <button onClick={() => setDay(todayISO(0))} className="ghost" style={{ minHeight: 36 }}>Сегодня</button>
            <button className="icon-btn" aria-label="Следующий день" onClick={() => setDay(d => shiftDay(d, 1))}><Icon name="right" size={18} /></button>
          </span>
        </div>
        <p className="muted">Ваши разговоры, время прослушивания и задачи за день.</p>
      </div>

      {err && <p role="alert" className="error">{err} <button onClick={() => refresh(n => n + 1)}>Повторить</button></p>}

      {stats && (
        <div className="stat-row" role="status">
          <div className="stat"><span className="stat-num">{stats.conversations}</span><span className="stat-label">разговоров</span></div>
          <div className="stat"><span className="stat-num">{fmtClock(stats.audio_seconds)}</span><span className="stat-label">аудио</span></div>
          <div className="stat"><span className="stat-num">{stats.tasks_suggested}</span><span className="stat-label">задач предложено</span></div>
          <div className="stat"><span className="stat-num">{stats.important_moments}</span><span className="stat-label">важных моментов</span></div>
        </div>
      )}

      <div className="timeline">
        {data?.conversations.map(c => <ConversationCard key={c.id} c={c} />)}
        {data && data.conversations.length === 0 && (
          <div className="empty">
            <Icon name="mic" size={28} />
            <h3>На этот день записей нет</h3>
            <p>Запишите разговор или загрузите аудио — оно появится здесь вместе с протоколом.</p>
            <div className="line-actions">
              <button className="solid" onClick={() => navigate('/app/record')}><Icon name="mic" size={16} /> Записать</button>
              <button className="ghost" onClick={() => navigate('/app/upload')}>Загрузить файл</button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function shiftDay(iso: string, delta: number): string {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + delta)
  return d.toISOString().slice(0, 10)
}

export function ConversationCard({ c }: { c: Conversation }) {
  const state: Record<string, string> = { ready: 'ready', queued: 'processing', uploading: 'processing', cancelled: 'failed', failed: 'failed', upload_failed: 'failed' }
  const url = `/app/conversations/${c.id}`
  return (
    <div className="conv-card" onClick={() => navigate(url)}>
      <div className="conv-main">
        <a className="conv-title" href={url} onClick={e => { e.preventDefault(); navigate(url) }}>{c.title}</a>
        <span className="conv-meta">
          <span>{fmtRelDate(c.recorded_at)}</span>
          {c.duration_seconds ? <span>{fmtClock(c.duration_seconds)}</span> : null}
          {c.speakers ? <span>{c.speakers} спик.</span> : null}
          {c.tasks ? <span>{c.tasks} задач</span> : null}
        </span>
      </div>
      <div className="conv-side">
        <span className={`status-badge ${state[c.status] ?? 'processing'}`}>
          {c.status === 'ready' ? 'Готов' : c.status === 'failed' ? 'Ошибка' : 'Обработка'}
        </span>
        {c.status === 'ready' && (
          <span className="conv-quick" onClick={e => e.stopPropagation()}>
            <button className="icon-btn" aria-label="Прослушать" title="Прослушать" onClick={() => navigate(`${url}?tab=transcript`)}><Icon name="play" size={14} /></button>
            <button className="icon-btn" aria-label="Протокол" title="Протокол" onClick={() => navigate(`${url}?tab=minutes`)}><Icon name="memory" size={14} /></button>
            <button className="icon-btn" aria-label="Задачи" title="Задачи" onClick={() => navigate(`${url}?tab=tasks`)}><Icon name="tasks" size={14} /></button>
          </span>
        )}
        {c.bookmarked && <Icon name="bookmark-filled" size={16} />}
      </div>
    </div>
  )
}
