import {useEffect, useState} from 'react'
import {fmtClock, fmtStamp, json, request, type Memory} from '../../api'
import {navigate} from '../../router'
import {EmptyState, ErrorState, SectionSkeleton} from '../../motion/components'
import {PersonalNotes} from './PersonalNotes'

export function MemoryPage({token}: { token: string }) {
    const [rows, setRows] = useState<Memory[]>([])
    const [loaded, setLoaded] = useState(false)
    const [err, setErr] = useState('')
    const [edit, setEdit] = useState<string>()
    const [draft, setDraft] = useState('')
    const [busyId, setBusyId] = useState('')
    const [ver, refresh] = useState(0)
    const [related, setRelated] = useState<Record<string, Memory[]>>({})

    useEffect(() => {
        const c = new AbortController()
        setErr('');
        setRelated({})
        setLoaded(false)
        void request<Memory[]>('/memories?limit=50&offset=0', token, {signal: c.signal})
            .then(d => {
                if (!c.signal.aborted) {
                    setRows(d);
                    setLoaded(true)
                }
            })
            .catch(() => {
                if (!c.signal.aborted) {
                    setRows([]);
                    setLoaded(true);
                    setErr('Не удалось открыть память — проверьте соединение')
                }
            })
        return () => c.abort()
    }, [token, ver])

    async function save(id: string) {
        if (!draft.trim() || busyId) return
        setBusyId(id);
        setErr('')
        try {
            await request<Memory>(`/memories/${id}`, token, json('PATCH', {summary: draft.trim()}))
            setEdit(undefined);
            refresh(n => n + 1)
        } catch {
            setErr('Не удалось сохранить наблюдение')
        } finally {
            setBusyId('')
        }
    }

    async function remove(id: string) {
        if (busyId) return
        setBusyId(id);
        setErr('')
        try {
            await request<void>(`/memories/${id}`, token, {method: 'DELETE'});
            refresh(n => n + 1)
        } catch {
            setErr('Не удалось удалить наблюдение')
        } finally {
            setBusyId('')
        }
    }

    return (
        <section aria-label="Раздел «Память»">
            <div className="page-intro">
                <span className="kicker">ПАМЯТЬ</span>
                <h1>Память</h1>
                <p className="muted">Личные заметки и подтверждённые фрагменты разговоров</p>
            </div>
            <PersonalNotes token={token} key={token}/>
            <h2>Из разговоров</h2>
            {err && <ErrorState title={err} onRetry={() => refresh(n => n + 1)}/>}
            {!loaded && !err && <SectionSkeleton layout="memory"/>}
            {loaded && !err && (rows.length ? rows.map(m => (
                <article key={m.id} className="mem-row">
                    <header>
                        <time>{fmtStamp(m.observed_at)}</time>
                        <span
                            className="badge">{m.evidence === 'user_edited' ? 'изменено вами' : 'из расшифровки'}</span>
                    </header>
                    {edit === m.id ? (
                        <form onSubmit={e => {
                            e.preventDefault();
                            void save(m.id)
                        }}>
                            <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2}
                                      aria-label="Текст наблюдения"/>
                            <div className="line-actions">
                                <button type="submit" className="solid"
                                        disabled={!draft.trim() || busyId !== ''}>{busyId ? 'Сохраняем…' : 'Сохранить'}</button>
                                <button type="button" onClick={() => setEdit(undefined)}
                                        disabled={busyId !== ''}>Отмена
                                </button>
                            </div>
                        </form>
                    ) : (
                        <p className="mem-text">{m.summary}</p>
                    )}
                    <details>
                        <summary>Источник · {fmtClock(m.source.start)}–{fmtClock(m.source.end)}</summary>
                        <blockquote>{m.source.quote}</blockquote>
                    </details>
                    <button className="ghost" style={{marginTop: '.5rem'}}
                            onClick={() => navigate(`/app/conversations/${m.source.recording_id}`)}>Открыть разговор
                    </button>
                    <button onClick={() => void request<Memory[]>(`/memories/${m.id}/related`, token)
                        .then(list => setRelated(old => ({
                            ...old,
                            [m.id]: list
                        }))).catch(() => setErr('Не удалось получить связанные воспоминания'))}>Связанные воспоминания
                    </button>
                    {related[m.id] && <ul>{related[m.id].length ? related[m.id].map(r => <li key={r.id}>
                        <button
                            onClick={() => navigate(`/app/conversations/${r.source.recording_id}?tab=transcript&t=${r.source.start}`)}>{r.summary} · {fmtClock(r.source.start)}</button>
                    </li>) : <li>Связанные фрагменты не найдены</li>}</ul>}
                    {edit !== m.id && <div className="line-actions row-actions">
                        <button onClick={() => {
                            setEdit(m.id);
                            setDraft(m.summary)
                        }} disabled={busyId !== ''}>Изменить
                        </button>
                        <button onClick={() => void remove(m.id)} disabled={busyId !== ''}>Удалить</button>
                    </div>}
                </article>
            )) : <EmptyState icon="memory" title="Пока нет наблюдений">
                На вкладке «Расшифровка» выберите реплику и нажмите «Подтвердить для памяти»
            </EmptyState>)}
        </section>
    )
}
