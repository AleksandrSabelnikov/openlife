import {useEffect, useRef, useState} from 'react'
import {fmtClock, fmtStamp, v2, type SearchResults} from './api'
import {navigate} from './router'
import {AudioLines, FileAudio, FolderOpen, Mic, Search, X, CornerDownLeft} from 'lucide-react'

export function SearchModal({token, open, onClose}: { token: string; open: boolean; onClose: () => void }) {
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<SearchResults | null>(null)
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)
    const [attempt, retry] = useState(0)
    const [active, select] = useState(0)
    const dialog = useRef<HTMLDialogElement>(null)
    const input = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (!open) {
            setQuery('');
            setResults(null);
            setBusy(false);
            return
        }
        const node = dialog.current!
        node.showModal()
        input.current?.focus()
        return () => node.close()
    }, [open])

    useEffect(() => {
        select(0)
        setFailed(false)
        setResults(null)
        const enabled = open && query.trim().length >= 2
        setBusy(enabled)
        if (!enabled) return
        const c = new AbortController()
        const timer = window.setTimeout(() => {
            void v2<SearchResults>(token, '/search/global', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({query: query.trim(), limit: 8, meetings_only: true,connections:true}),
                signal: c.signal,
            })
                .then(r => {
                    if (!c.signal.aborted) setResults(r)
                })
                .catch(() => {
                    if (!c.signal.aborted) setFailed(true)
                })
                .finally(() => {
                    if (!c.signal.aborted) setBusy(false)
                })
        }, 300)
        return () => {
            window.clearTimeout(timer);
            c.abort()
        }
    }, [query, token, open, attempt])

    useEffect(() => {
        dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
    }, [active, results])

    if (!open) return null

    const groups = [
        {
            label: 'БЫСТРЫЕ ДЕЙСТВИЯ',
            items: query.trim() ? [] : [
                {key:'record', main:'Записать разговор', sub:'Микрофон', icon:Mic, go:() => navigate('/app/record')},
                {key:'upload', main:'Прикрепить файл', sub:'Аудио или видео', icon:FileAudio, go:() => navigate('/app/upload')},
                {key:'archive', main:'Открыть разговоры', sub:'Весь архив', icon:FolderOpen, go:() => navigate('/app/conversations')},
            ],
        },
        {
            label: 'РАЗГОВОРЫ',
            items: (results?.conversations ?? []).map(c => ({
                key: `c-${c.id}`, main: c.title, icon:FolderOpen,
                sub: `${fmtStamp(c.recorded_at)} · ${c.status === 'ready' ? 'готов' : c.status}`,
                go: () => navigate(`/app/conversations/${c.id}`),
            })),
        },
        {
            label:'ЛЮДИ И ПРОЕКТЫ',
            items:(results?.connections ?? []).map(c=>({
                key:c.id,main:c.name,icon:FolderOpen,sub:c.kind==='people'?c.organization||'Участник':'Проект',
                go:()=>navigate(`/app/${c.kind}?key=${c.id}`),
            })),
        },
        {
            label: 'РАСШИФРОВКИ',
            items: (results?.transcripts ?? []).map(t => ({
                key: `t-${t.segment_id}`, main: t.text, icon:AudioLines,
                sub: `${fmtClock(t.start)} · ${results?.conversations?.find(c => c.id === t.recording_id)?.title || 'Расшифровка'}`,
                go: () => navigate(`/app/conversations/${t.recording_id}?tab=transcript&t=${t.start}`),
            })),
        },
    ].filter(g => g.items.length > 0)

    const items = groups.flatMap(group => group.items)
    function choose(index: number) {
        items[index].go()
        onClose()
    }

    return (
        <dialog ref={dialog} className="modal command-search" aria-label="Глобальный поиск" onCancel={onClose} onPointerDown={e => {
            if (e.target === e.currentTarget) onClose()
        }}>
                <div className="modal-input-row">
                    <Search size={20}/>
                    <input ref={input} value={query} onChange={e => setQuery(e.target.value)} maxLength={500}
                           role="combobox" aria-expanded="true" aria-controls="search-options" aria-autocomplete="list"
                           aria-activedescendant={items[active] ? `option-${active}` : undefined}
                           placeholder="Поиск по разговорам, расшифровкам"
                           aria-label="Поисковый запрос"
                           onKeyDown={e => {
                               if (e.nativeEvent.isComposing || !items.length) return
                               if (e.key === 'Enter') choose(active)
                               if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                   e.preventDefault()
                                   select((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
                               }
                           }}/>
                    <button aria-label="Закрыть поиск" onClick={onClose}><X size={18}/></button>
                </div>
                <div className="modal-body">
                    {busy && <p role="status">Ищем…</p>}
                    {failed && <p role="alert">Поиск недоступен <button onClick={() => retry(n => n+1)}>Повторить</button></p>}
                    {query.trim().length === 1 && <p role="status">Введите ещё один символ</p>}
                    {results && !items.length && <p role="status">Ничего не найдено — попробуйте другое слово</p>}
                    <div id="search-options" role="listbox" aria-label="Результаты">
                    {groups.map(g => (
                        <div key={g.label} role="group" aria-label={g.label}>
                            <p className="search-group">{g.label}</p>
                            {g.items.map(item => {
                                const index = items.indexOf(item)
                                return <button key={item.key} id={`option-${index}`} role="option" tabIndex={-1}
                                               aria-selected={active === index} className="search-item" onClick={() => choose(index)}>
                                    <item.icon size={20}/>
                                    <span><span className="si-main">{item.main}</span>
                                        <span className="si-sub">{item.sub}</span></span>
                                    <CornerDownLeft className="search-enter" aria-hidden="true" size={16}/>
                                </button>
                            })}
                        </div>
                    ))}
                    </div>
                </div>
                <footer>↑ ↓ Выбор　 Enter Открыть　 Esc Закрыть</footer>
        </dialog>
    )
}
