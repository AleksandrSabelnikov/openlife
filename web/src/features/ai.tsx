import {useEffect, useRef, useState, type FormEvent} from 'react'
import {
    fmtStamp,
    json,
    request,
    sseEvents,
    v2,
    type AgentEvent,
    type ChatClaim,
    type ChatResult,
    type ChatTurnRow,
    type Conversation
} from '../api'
import {ParticleOrb, type OrbState} from '../motion/ParticleOrb'
import {EmptyState, LoadingButton} from '../motion/components'

type GpuCfg = { provider: string; external_consent_scope: string | null; allowed: boolean }

// Real backend milestones (openlife/chat.py): retrieval → composing → verifying.
type StageInfo = { phase: string; sources_count: number | null }

// The backend avatar contract (GET /api/v2/avatar/contract) speaks uppercase
// states; the engine speaks lowercase. Unknown values fall back to the calm
// sphere — a state we cannot name must not be invented visually.
const AVATAR_TO_ORB: Record<string, OrbState> = {
    IDLE: 'idle', LISTENING: 'listening', THINKING: 'thinking',
    SPEAKING: 'speaking', SLEEPING: 'idle', ERROR: 'error', DISCONNECTED: 'error',
}

function stageToOrb(phase: string): OrbState {
    // retrieval = searching the recordings; composing/verifying = the answer
    // is being built and checked, which reads as "thinking".
    return phase === 'retrieval' ? 'searching' : 'thinking'
}

export function AiPage({token}: { token: string }) {
    const [cfg, setCfg] = useState<GpuCfg>()
    const [convs, setConvs] = useState<Conversation[]>([])
    const [history, setHistory] = useState<ChatTurnRow[]>([])
    const [query, setQuery] = useState('')
    const [mode, setMode] = useState<'extractive' | 'llm'>('extractive')
    const [scope, setScope] = useState('')
    const [busy, setBusy] = useState(false)
    // The real milestone log of the current run (backend `stage` events);
    // nothing is shown until it actually happened.
    const [stages, setStages] = useState<StageInfo[]>([])
    const [turn, setTurn] = useState<{ q: string; res?: ChatResult } | null>(null)
    const [err, setErr] = useState('')
    const [orb, setOrb] = useState<OrbState>('idle')
    const [ver, refresh] = useState(0)

    // Success/error are transient: the field briefly gathers into a finished
    // form (or settles down) and returns to the calm sphere on its own.
    useEffect(() => {
        if (orb !== 'success' && orb !== 'error') return
        const t = window.setTimeout(() => setOrb('idle'), orb === 'success' ? 1600 : 2400)
        return () => window.clearTimeout(t)
    }, [orb])

    useEffect(() => {
        const c = new AbortController()
        void v2<GpuCfg>(token, '/chat/config', {signal: c.signal})
            .then(setCfg).catch(() => setErr('Не удалось открыть диалоги. Проверьте соединение.'))
        void v2<Conversation[]>(token, '/conversations?limit=50', {signal: c.signal})
            .then(setConvs).catch(() => {
            })
        void v2<ChatTurnRow[]>(token, '/chat/history?limit=20', {signal: c.signal})
            .then(setHistory).catch(() => {
            })
        return () => c.abort()
    }, [token, ver])

    async function consent() {
        if (!cfg?.external_consent_scope || busy) return
        setErr('');
        setBusy(true)
        try {
            setCfg(await v2<GpuCfg>(token, '/chat/consent', json('PUT', {
                accepted: true,
                scope: cfg.external_consent_scope
            })))
        } catch {
            setErr('Согласие не сохранено. Попробуйте ещё раз.')
        } finally {
            setBusy(false)
        }
    }

    const chatAbort = useRef<AbortController | null>(null)

    async function ask(e: FormEvent) {
        e.preventDefault()
        const q = query.trim()
        if (!q || busy || !cfg?.allowed) return
        setBusy(true);
        setErr('');
        setStages([]);
        setTurn({q});
        setOrb('thinking')
        const controller = new AbortController()
        chatAbort.current = controller
        let result: ChatResult | undefined
        try {
            const res = await fetch('/api/v2/chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                    Accept: 'text/event-stream'
                },
                body: JSON.stringify({query: q, mode, limit: 5, recording_id: scope || null}),
                signal: controller.signal,
            })
            if (!res.ok) {
                const body = await res.json().catch(() => null)
                throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
            }
            for await (const ev of sseEvents(res)) {
                if (controller.signal.aborted) break
                if (ev.event === 'avatar') {
                    const st = (ev.data as { state?: string } | null)?.state
                    if (st && st in AVATAR_TO_ORB) setOrb(AVATAR_TO_ORB[st])
                } else if (ev.event === 'stage' && typeof (ev.data as StageInfo)?.phase === 'string') {
                    const s = ev.data as StageInfo
                    setStages(prev => (prev.some(p => p.phase === s.phase) ? prev : [...prev, s]))
                    setOrb(prev => (prev === 'error' ? prev : stageToOrb(s.phase)))
                } else if (ev.event === 'answer') {
                    result = ev.data as ChatResult
                    setTurn({q, res: result})
                    setOrb(result.kind === 'grounded' ? 'success' : 'idle')
                }
            }
            if (result) {
                const done: ChatResult = result
                setHistory(h => [{
                    id: `local-${Date.now()}`, question: q, kind: done.kind, mode,
                    claims: done.claims, usage: null, created_at: new Date().toISOString(),
                }, ...h].slice(0, 20))
            }
        } catch (ex) {
            if (ex instanceof DOMException && ex.name === 'AbortError') {
                setOrb('idle');
                return
            }
            setErr(failText(ex, 'Не удалось получить ответ. Попробуйте ещё раз.'))
            setTurn(null)
            setOrb('error')
        } finally {
            setBusy(false);
            setStages([]);
            chatAbort.current = null
        }
    }

    function failText(e: unknown, fallback: string) {
        return e instanceof Error ? (e.message === 'llm_disabled' ? 'Режим модели отключён на сервере.' : e.message) : fallback
    }

    return (
        <section aria-label="Раздел «Диалоги»">
            <div className="page-intro ai-page-intro">
                <span className="kicker">ДИАЛОГИ</span>
                <h1>Спросите о разговорах<span className="dot">.</span></h1>
                <p className="muted">Ответы строятся по вашим записям — с выдержками и источниками.</p>
                {/* The assistant's presence: driven by the real avatar events from
            the backend (avatar → stage → answer), not by decoration. */}
                <ParticleOrb size={64} state={orb} className="ai-orb" label="Состояние ассистента"/>
            </div>

            {cfg && !cfg.allowed && (
                <div className="chat-block">
                    {cfg.provider === 'off' && <p className="muted">Диалоги отключены на сервере.</p>}
                    {cfg.provider === 'external' && <>
                        <p className="muted">Для выводов используется внешняя модель. Она получает только найденные
                            цитаты из ваших записей.</p>
                        <button className="solid" disabled={busy}
                                onClick={() => void consent()}>{busy ? 'Сохраняем…' : 'Разрешить диалоги'}</button>
                    </>}
                    {cfg.provider === 'local' && <p className="muted">Сначала разрешите обработку записей.</p>}
                </div>
            )}

            {cfg?.allowed && (
                <form className="chat-form" onSubmit={ask}>
          <textarea value={query} onChange={e => setQuery(e.target.value)} rows={2}
                    onKeyDown={e => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.form?.requestSubmit()
                        }
                    }}
                    placeholder="Например: о чём мы договорились по срокам?" aria-label="Вопрос" required minLength={1}
                    maxLength={500}/>
                    <div className="line-actions start" style={{display: 'grid', gap: '.5rem'}}>
                        <div className="line-actions start" style={{width: '100%'}}>
                            <label style={{
                                display: 'flex',
                                gap: '.5rem',
                                alignItems: 'center',
                                fontSize: '.85rem',
                                color: 'var(--muted)'
                            }}>
                                Режим
                                <select aria-label="Режим" value={mode}
                                        onChange={e => setMode(e.target.value as 'extractive' | 'llm')}>
                                    <option value="extractive">Только выдержки</option>
                                    <option value="llm">Выводы модели</option>
                                </select>
                            </label>
                            <label style={{
                                display: 'flex',
                                gap: '.5rem',
                                alignItems: 'center',
                                fontSize: '.85rem',
                                color: 'var(--muted)',
                                flex: 1,
                                minWidth: '12rem'
                            }}>
                                Где искать
                                <select aria-label="Область поиска" value={scope}
                                        onChange={e => setScope(e.target.value)} style={{flex: 1, maxWidth: '16rem'}}>
                                    <option value="">Все разговоры</option>
                                    {convs.filter(c => c.status === 'ready').map(c => (
                                        <option key={c.id} value={c.id}>{c.title}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        <div className="line-actions start">
                            <LoadingButton className="solid" pending={busy}
                                           disabled={!query.trim()}>Спросить</LoadingButton>
                            {busy && <button type="button" className="ghost"
                                             onClick={() => chatAbort.current?.abort()}>Завершить</button>}
                            <span className="composer-hint">Ctrl+Enter — отправить</span>
                        </div>
                    </div>
                    {err && <p role="alert" className="error">{err}</p>}
                </form>
            )}

            {busy && stages.length > 0 && (
                <div className="chat-progress" role="status" aria-live="polite">
                    <span className="chat-progress-title">Обрабатываем запрос</span>
                    <ol>
                        {stages.map((s, i) => (
                            <li key={s.phase} className={i === stages.length - 1 ? 'current' : 'done'}>
                                <span className="stage-dot" aria-hidden="true"/>
                                <span>{stageText(s.phase, mode)}</span>
                                {typeof s.sources_count === 'number' && s.sources_count > 0 && (
                                    <span className="chat-progress-count">найдено источников: {s.sources_count}</span>
                                )}
                            </li>
                        ))}
                    </ol>
                </div>
            )}

            {!busy && !turn && history.length === 0 && (
                <EmptyState icon="chat" title="Задайте первый вопрос">
                    Ответ строится по вашим записям — с цитатами и указанием источника для каждого утверждения.
                </EmptyState>
            )}

            {turn && (
                <article className="chat-turn">
                    <p className="chat-q">{turn.q}</p>
                    {!turn.res && <p className="muted">Ищем по вашим записям…</p>}
                    {turn.res && (turn.res.kind === 'grounded'
                        ? turn.res.claims.length ? turn.res.claims.map((c, j) => <Claim key={j} c={c}/>)
                            : <p className="muted">Ответ построен по вашим записям, но без конкретных выдержек.</p>
                        :
                        <p className="muted">{turn.res.kind === 'insufficient' ? 'По вашим записям не нашлось достоверных выдержек по этому вопросу.' : 'Диалоги сейчас недоступны. Попробуйте позже.'}</p>)}
                </article>
            )}

            <AgentSection token={token} convs={convs}/>

            {history.length > 0 && (
                <details className="history">
                    <summary>История вопросов <small>{history.length}</small></summary>
                    {history.map((h, i) => (
                        <button key={`${h.id}-${i}`} onClick={() => setQuery(h.question)}>
                            <span>{h.question}</span>
                            <span>{fmtStamp(h.created_at)}</span>
                        </button>
                    ))}
                </details>
            )}
        </section>
    )

    // Real backend phases (openlife/chat.py milestone()). Unknown phases are
    // shown as a neutral line — never invented.
    function stageText(phase: string, m: 'extractive' | 'llm') {
        switch (phase) {
            case 'retrieval':
                return 'Ищем цитаты в ваших записях'
            case 'composing':
                return m === 'llm' ? 'Модель формулирует выводы' : 'Собираем выдержки'
            case 'verifying':
                return 'Проверяем актуальность источников'
            default:
                return 'Обрабатываем запрос'
        }
    }
}

function Claim({c}: { c: ChatClaim }) {
    return (
        <p className="chat-a">{c.text}
            <details>
                <summary>Источник · {fmtClock(c.source.start)}–{fmtClock(c.source.end)}</summary>
                <blockquote>{c.source.quote}</blockquote>
            </details>
            <button className="chat-copy" onClick={() => void navigator.clipboard?.writeText(c.text)}>Копировать
            </button>
        </p>
    )
}

function fmtClock(v: number) {
    return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`
}

// ============ Agent: bounded tool loop over the owner's data ============

function AgentSection({token, convs}: { token: string; convs: Conversation[] }) {
    const [instruction, setInstruction] = useState('')
    const [running, setRunning] = useState(false)
    const [events, setEvents] = useState<AgentEvent[]>([])
    const [err, setErr] = useState('')
    const abort = useRef<AbortController | null>(null)
    void convs

    async function run(e: FormEvent) {
        e.preventDefault()
        const text = instruction.trim()
        if (!text || running) return
        setRunning(true);
        setErr('');
        setEvents([])
        const controller = new AbortController()
        abort.current = controller
        try {
            const res = await fetch('/api/v2/agents/run', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                    Accept: 'text/event-stream'
                },
                body: JSON.stringify({instruction: text}),
                signal: controller.signal,
            })
            if (!res.ok) {
                const body = await res.json().catch(() => null)
                throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
            }
            for await (const ev of sseEvents(res)) {
                if (controller.signal.aborted) break
                const data = ev.data as AgentEvent
                if (data?.type) setEvents(prev => [...prev, data])
            }
            setInstruction('')
        } catch (ex) {
            if (ex instanceof DOMException && ex.name === 'AbortError') return
            setErr('Поручение не выполнено. Попробуйте ещё раз.')
        } finally {
            setRunning(false);
            abort.current = null
        }
    }

    const done = events.at(-1)?.type === 'agent.completed'
    const failed = events.at(-1)?.type === 'agent.failed'
    return (
        <div className="card" style={{marginTop: '1.6rem'}}>
            <h3 style={{fontSize: '1.05rem'}}>Агент</h3>
            <p className="muted" style={{fontSize: '.88rem', margin: '.4rem 0 .8rem'}}>
                Выполняет поручение по вашим данным: ищет разговоры, читает протоколы, предлагает задачи (вы
                подтверждаете).
            </p>
            <form className="chat-form" onSubmit={run} style={{marginTop: 0}}>
                <input value={instruction} onChange={e => setInstruction(e.target.value)} required minLength={3}
                       maxLength={500}
                       placeholder="Например: найди, что мы обсуждали по релизу, и предложи задачу-напоминание"
                       aria-label="Поручение агенту"/>
                <div className="line-actions start">
                    <button className="solid"
                            disabled={running || !instruction.trim()}>{running ? 'Работает…' : 'Запустить'}</button>
                    {running && <button type="button" className="ghost"
                                        onClick={() => abort.current?.abort()}>Остановить</button>}
                </div>
            </form>
            {err && <p role="alert" className="error">{err}</p>}
            {events.length > 0 && (
                <ol style={{listStyle: 'none', padding: 0, margin: '1rem 0 0', display: 'grid', gap: '.4rem'}}>
                    {events.map(ev => (
                        <li key={ev.event_id} className="muted" style={{fontSize: '.85rem'}}>
                            {agentLine(ev)}
                        </li>
                    ))}
                    {done && <li className="success"
                                 style={{fontSize: '.9rem'}}>{String(events.at(-1)?.payload?.summary ?? 'Готово.')}</li>}
                    {failed && <li className="error"
                                   style={{fontSize: '.9rem'}}>{String(events.at(-1)?.payload?.reason ?? 'Не удалось выполнить.')}</li>}
                </ol>
            )}
        </div>
    )
}

function agentLine(ev: AgentEvent) {
    const p = ev.payload
    switch (ev.type) {
        case 'agent.tool.started':
            return `Вызываю инструмент: ${String(p.tool)}`
        case 'agent.tool.completed':
            return p.error
                ? `Инструмент ${String(p.tool)}: ${String(p.error)}`
                : `Инструмент ${String(p.tool)}: результат получен`
        default:
            return ev.type
    }
}
