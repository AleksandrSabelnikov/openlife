import {useEffect, useRef, useState} from 'react'
import {fmtClock, fmtStamp, v2, type SearchResults} from './api'
import {navigate} from './router'
import {Icon} from './icons'

export function SearchModal({token, open, onClose}: { token: string; open: boolean; onClose: () => void }) {
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<SearchResults | null>(null)
    const [busy, setBusy] = useState(false)
    const input = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (!open) {
            setQuery('');
            setResults(null);
            setBusy(false);
            return
        }
        input.current?.focus()
    }, [open])

    useEffect(() => {
        if (!open || query.trim().length < 2) {
            setResults(null);
            return
        }
        const c = new AbortController()
        const timer = window.setTimeout(() => {
            setBusy(true)
            void v2<SearchResults>(token, '/search/global', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({query: query.trim(), limit: 8}),
                signal: c.signal,
            })
                .then(r => {
                    if (!c.signal.aborted) setResults(r)
                })
                .catch(() => {
                })
                .finally(() => {
                    if (!c.signal.aborted) setBusy(false)
                })
        }, 300)
        return () => {
            window.clearTimeout(timer);
            c.abort()
        }
    }, [query, token, open])

    if (!open) return null

    const groups: { label: string; items: { key: string; main: string; sub: string; go: () => void }[] }[] = [
        {
            label: 'РАЗГОВОРЫ',
            items: (results?.conversations ?? []).map(c => ({
                key: `c-${c.id}`, main: c.title,
                sub: `${fmtStamp(c.recorded_at)} · ${c.status === 'ready' ? 'готов' : c.status}`,
                go: () => navigate(`/app/conversations/${c.id}`),
            })),
        },
        {
            label: 'РАСШИФРОВКИ',
            items: (results?.transcripts ?? []).map(t => ({
                key: `t-${t.segment_id}`, main: t.text,
                sub: `таймкод ${fmtClock(t.start)}`,
                go: () => navigate(`/app/conversations/${t.recording_id}`),
            })),
        },
    ].filter(g => g.items.length > 0)

    const first = groups[0]?.items[0]

    return (
        <div className="modal-backdrop" onPointerDown={e => {
            if (e.target === e.currentTarget) onClose()
        }}>
            <div className="modal" role="dialog" aria-label="Глобальный поиск">
                <div className="modal-input-row">
                    <Icon name="search" size={18}/>
                    <input ref={input} value={query} onChange={e => setQuery(e.target.value)}
                           placeholder="Поиск по разговорам, расшифровкам"
                           aria-label="Поисковый запрос"
                           onKeyDown={e => {
                               if (e.key === 'Escape') onClose()
                               if (e.key === 'Enter' && first) {
                                   first.go();
                                   onClose()
                               }
                           }}/>
                    <span className="search-kbd">esc</span>
                </div>
                <div className="modal-body">
                    {!query && <button className="search-item" onClick={() => {
                        navigate('/app/conversations');
                        onClose()
                    }}>Открыть разговоры</button>}
                    {!query && <button className="search-item" onClick={() => {
                        navigate('/app/upload');
                        onClose()
                    }}>Прикрепить файл</button>}
                    {busy && <p className="faint"
                                style={{textAlign: 'center', padding: '1.2rem', fontSize: '.85rem'}}>Ищем…</p>}
                    {!busy && !results && query.trim().length >= 2 && (
                        <p className="faint" style={{textAlign: 'center', padding: '1.2rem', fontSize: '.85rem'}}>Ничего
                            не найдено.</p>
                    )}
                    {groups.map(g => (
                        <div key={g.label}>
                            <p className="search-group">{g.label}</p>
                            {g.items.map(item => (
                                <button key={item.key} className="search-item" onClick={() => {
                                    item.go();
                                    onClose()
                                }}>
                                    <span className="si-main">{item.main}</span>
                                    <span className="si-sub">{item.sub}</span>
                                </button>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
