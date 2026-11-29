import {useEffect, useRef, useState} from 'react'
import {v2} from './activity'
import {Icon} from './icons'

type Entry = { text: string; quote: string; start: number; end: number; segment_id: string; status: string | null }
type Draft = {
    title: string;
    note: string;
    sections: { id: string; title: string; limited: boolean; items: Entry[] }[]
}
const clock = (v: number) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`

export function Minutes({recording, token}: { recording: string; token: string }) {
    const path = `/conversations/${recording}/minutes`
    const [doc, setDoc] = useState<Draft>()
    const [err, setErr] = useState('')
    const [version, refresh] = useState(0)
    const [down, setDown] = useState(false)
    const [notice, setNotice] = useState('')
    const dl = useRef<AbortController | undefined>(undefined)
    useEffect(() => {
        const c = new AbortController()
        void v2<Draft>(token, path, {signal: c.signal})
            .then(d => {
                if (!c.signal.aborted) {
                    setDoc(d);
                    setErr('')
                }
            })
            .catch(() => {
                if (!c.signal.aborted) setErr('Не удалось обновить черновик.')
            })
        return () => c.abort()
    }, [version, token, path])
    useEffect(() => () => dl.current?.abort(), [path, token])

    async function download() {
        if (dl.current) return
        const c = new AbortController();
        dl.current = c;
        setDown(true);
        setNotice('')
        try {
            const r = await fetch(`/api/v2${path}.docx`, {
                cache: 'no-store',
                headers: {Authorization: `Bearer ${token}`},
                signal: c.signal
            })
            if (!r.ok || !r.headers.get('content-type')?.includes('wordprocessingml')) throw new Error()
            const blob = await r.blob();
            if (c.signal.aborted) return
            const url = URL.createObjectURL(blob), a = document.createElement('a')
            a.href = url;
            a.download = `Протокол-${recording}.docx`;
            a.click()
            window.setTimeout(() => URL.revokeObjectURL(url), 1500)
            setNotice('Документ передан браузеру для скачивания.')
            refresh(n => n + 1)
        } catch {
            if (!c.signal.aborted) setNotice('Не удалось скачать DOCX. Черновик остаётся доступен.')
        } finally {
            if (dl.current === c) {
                dl.current = undefined;
                if (!c.signal.aborted) setDown(false)
            }
        }
    }

    return <section className="minutes-sheet" aria-label="Черновик протокола">
        <div className="minutes-bar">
            <div><span className="kicker">ДОКУМЕНТ · ЧЕРНОВИК</span><h3>Протокол встречи</h3></div>
            <button className="solid" disabled={!doc || down} onClick={() => void download()}>
                <Icon name="download" size={16}/>{down ? 'Получаем файл…' : 'Скачать DOCX'}</button>
        </div>
        {err && <p role="alert" className="error">{err}
            <button onClick={() => refresh(n => n + 1)}>Повторить</button>
        </p>}
        {!doc && !err && <p role="status">Открываем протокол…</p>}
        {doc && <>
            <p className="minutes-note">{doc.note}</p>
            {!doc.sections.some(s => s.items.length) &&
                <p className="muted">В записи не найдено высказываний для протокола.</p>}
            {doc.sections.filter(s => s.items.length).map((s, i) => <section key={s.id} className="minutes-section">
                <h4><small>{String(i + 1).padStart(2, '0')}</small>{s.title}</h4>
                <ul>{s.items.map((item, j) => <li key={`${item.segment_id}-${j}`}>{item.status &&
                    <b>{item.status}: </b>}{item.text}
                    <details>
                        <summary>Источник · {clock(item.start)}–{clock(item.end)}</summary>
                        <blockquote>{item.quote}</blockquote>
                    </details>
                </li>)}</ul>
                {s.limited && <small className="muted">Приведена выборка. Полный текст — в расшифровке.</small>}
            </section>)}
            <button className="ghost" onClick={() => refresh(n => n + 1)}>Обновить черновик</button>
        </>}
        {notice && <p role="status" className="muted">{notice}</p>}
    </section>
}
