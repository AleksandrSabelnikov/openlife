import { useEffect, useState } from 'react'
import { fmtClock, fmtStamp, json, request, type Memory } from '../api'
import { navigate } from '../router'

export function MemoryPage({ token }: { token: string }) {
  const [rows, setRows] = useState<Memory[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState<string>()
  const [draft, setDraft] = useState('')
  const [busyId, setBusyId] = useState('')
  const [ver, refresh] = useState(0)

  useEffect(() => {
    const c = new AbortController()
    setErr(''); setLoaded(false)
    void request<Memory[]>('/memories?limit=50&offset=0', token, { signal: c.signal })
      .then(d => { if (!c.signal.aborted) { setRows(d); setLoaded(true) } })
      .catch(() => { if (!c.signal.aborted) { setRows([]); setLoaded(true); setErr('Не удалось открыть память. Проверьте соединение.') } })
    return () => c.abort()
  }, [token, ver])

  async function save(id: string) {
    if (!draft.trim() || busyId) return
    setBusyId(id); setErr('')
    try {
      await request<Memory>(`/memories/${id}`, token, json('PATCH', { summary: draft.trim() }))
      setEdit(undefined); refresh(n => n + 1)
    } catch { setErr('Не удалось сохранить наблюдение.') } finally { setBusyId('') }
  }

  async function remove(id: string) {
    if (busyId) return
    setBusyId(id); setErr('')
    try { await request<void>(`/memories/${id}`, token, { method: 'DELETE' }); refresh(n => n + 1) }
    catch { setErr('Не удалось удалить наблюдение.') } finally { setBusyId('') }
  }

  return (
    <section aria-label="Раздел «Память»">
      <div className="page-intro">
        <span className="kicker">ПАМЯТЬ</span>
        <h1>Память<span className="dot">.</span></h1>
        <p className="muted">Наблюдения, извлечённые из ваших расшифровок. Их можно поправить или удалить.</p>
      </div>
      {err && <p role="alert" className="error">{err} <button onClick={() => refresh(n => n + 1)}>Повторить</button></p>}
      {loaded && !err && (rows.length ? rows.map(m => (
        <article key={m.id} className="mem-row">
          <header>
            <time>{fmtStamp(m.observed_at)}</time>
            <span className="badge">{m.evidence === 'user_edited' ? 'изменено вами' : 'из расшифровки'}</span>
          </header>
          {edit === m.id ? (
            <form onSubmit={e => { e.preventDefault(); void save(m.id) }}>
              <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2} aria-label="Текст наблюдения" />
              <div className="line-actions">
                <button type="submit" className="solid" disabled={!draft.trim() || busyId !== ''}>{busyId ? 'Сохраняем…' : 'Сохранить'}</button>
                <button type="button" onClick={() => setEdit(undefined)} disabled={busyId !== ''}>Отмена</button>
              </div>
            </form>
          ) : (
            <p className="mem-text">{m.summary}</p>
          )}
          <details><summary>Источник · {fmtClock(m.source.start)}–{fmtClock(m.source.end)}</summary><blockquote>{m.source.quote}</blockquote></details>
          <button className="ghost" style={{ marginTop: '.5rem' }} onClick={() => navigate(`/app/conversations/${m.source.recording_id}`)}>Открыть разговор</button>
          {edit !== m.id && <div className="line-actions row-actions">
            <button onClick={() => { setEdit(m.id); setDraft(m.summary) }} disabled={busyId !== ''}>Изменить</button>
            <button onClick={() => void remove(m.id)} disabled={busyId !== ''}>Удалить</button>
          </div>}
        </article>
      )) : <p className="muted">Пока нет наблюдений. Они появятся после обработки первой записи.</p>)}
    </section>
  )
}
