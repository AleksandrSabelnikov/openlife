// Design System Playground — an internal QA page (spec §36). Demo values live
// only here; the route is not advertised in the product navigation.

import {useEffect, useRef, useState} from 'react'
import {applyTheme, type Theme} from '../session'
import {Icon} from '../icons'
import {createVoiceWave, type VoiceWave} from '../motion/voice-wave'
import {createParticleOrb, type DotGeometry, type OrbState, type ParticleOrb as OrbApi} from '../motion/particles'
import {ProcessingTimeline} from '../motion/processing'
import {
    AudioPulseLoader, ConnectionIndicator, EmptyState, ErrorState,
    IndeterminateBar, InlineLoader, LoadingButton, PartialResult,
    ProgressBar, StreamingIndicator, WordLoader,
} from '../motion/components'
import {type Activity} from '../activity'

const TOKENS: Array<[string, string]> = [
    ['--bg', 'Фон'], ['--surface', 'Поверхность'], ['--fill', 'Повышенная'],
    ['--ink', 'Текст'], ['--muted', 'Вторичный'], ['--faint', 'Третий'],
    ['--accent', 'Акцент'], ['--surface-inverted', 'Инверсия'],
    ['--success', 'success'], ['--warning', 'warning'], ['--danger', 'danger'], ['--info', 'info'],
]

const TYPE_SCALE: Array<[string, string, number, string]> = [
    ['Greeting', 'Приветствие страницы', 38, '600'],
    ['Heading', 'Заголовок страницы', 28, '640'],
    ['Section', 'Заголовок раздела', 20, '640'],
    ['Card', 'Заголовок карточки', 17, '620'],
    ['Body', 'Основной текст', 15, '460'],
    ['Caption', 'Подпись', 12, '520'],
]

export function PlaygroundPage() {
    const [theme, setThemeState] = useState<Theme>(() => document.documentElement.dataset.theme as Theme || 'system')
    const [toast, setToast] = useState('')
    const setTheme = (t: Theme) => {
        applyTheme(t);
        setThemeState(t)
    }

    return (
        <section aria-label="Design system playground">
            <div className="page-intro">
                <span className="kicker">PLAYGROUND · только для проверки</span>
                <h1>Дизайн-система<span className="dot">.</span></h1>
                <p className="muted">
                    Токены, поверхности, типографика, кнопки, формы, статусы и состояния.
                    Демонстрационные значения — только на этой странице.
                </p>
                <div className="line-actions">
          <span className="seg" role="group" aria-label="Тема">
            {([['light', 'Светлая'], ['dark', 'Тёмная'], ['system', 'Системная']] as [Theme, string][]).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={theme === v} className={theme === v ? 'on' : ''}
                        onClick={() => setTheme(v)}>{l}</button>
            ))}
          </span>
                    <button className="ghost" onClick={() => {
                        setToast('Уведомление доставлено');
                        window.setTimeout(() => setToast(''), 2200)
                    }}>
                        Показать уведомление
                    </button>
                </div>
            </div>

            {toast && <p role="status" className="toast">{toast}</p>}

            <div className="pg-grid">
                <div className="pg-block">
                    <h3>Цветовые токены</h3>
                    <div className="pg-tokens">
                        {TOKENS.map(([v, l]) => (
                            <div key={v} className="pg-swatch">
                                <i style={{background: `var(${v})`}}/>
                                <span>{l}</span>
                                <code>{v}</code>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="pg-block">
                    <h3>Типографика</h3>
                    {TYPE_SCALE.map(([name, desc, size, weight]) => (
                        <div key={name} className="pg-type-row">
                            <span style={{fontSize: `${size}px`, fontWeight: Number(weight)}}>{desc}</span>
                            <span className="faint">{name} · {size}px · {weight}</span>
                        </div>
                    ))}
                    <p className="num" style={{marginTop: '.8rem', fontSize: '1.6rem', fontWeight: 680}}>01:23:45 · 37
                        мин · 84%</p>
                </div>

                <div className="pg-block">
                    <h3>Поверхности</h3>
                    <div className="pg-surfaces">
                        <div className="card">
                            <b>Solid</b>
                            <p className="muted">Формы, транскрипции, списки — максимальная читаемость.</p>
                        </div>
                        <div className="card" style={{
                            background: 'color-mix(in srgb, var(--surface) 84%, transparent)',
                            backdropFilter: 'blur(18px)'
                        }}>
                            <b>Soft glass</b>
                            <p className="muted">Сайдбар, контекстные карточки, виджеты.</p>
                        </div>
                        <div className="card"
                             style={{background: 'var(--surface-inverted)', color: 'var(--inverted-ink)'}}>
                            <b>Inverted</b>
                            <p style={{color: 'color-mix(in srgb, var(--inverted-ink) 62%, transparent)'}}>Ключевые
                                метрики, важные блоки, основные действия.</p>
                        </div>
                    </div>
                </div>

                <div className="pg-block">
                    <h3>Кнопки</h3>
                    <div className="line-actions start" style={{display: 'grid', gap: '.6rem', maxWidth: 22}}>
                        <button className="solid">Основное действие</button>
                        <button>Нейтральное</button>
                        <button className="ghost">Призрачное</button>
                        <button className="solid" disabled>Disabled</button>
                        <div style={{display: 'flex', gap: '.5rem'}}>
                            <button className="rec-btn" aria-label="Пауза"><Icon name="pause" size={20}/></button>
                            <button className="rec-btn primary" aria-label="Стоп"><Icon name="stop" size={22}/></button>
                            <button className="icon-btn" aria-label="Уведомления"><Icon name="bell" size={19}/></button>
                        </div>
                    </div>
                </div>

                <div className="pg-block">
                    <h3>Формы</h3>
                    <div style={{display: 'grid', gap: '.6rem', maxWidth: 22}}>
                        <label>Текст
                            <input placeholder="Поле ввода" aria-label="Демо ввод"/>
                        </label>
                        <label>Многострочный
                            <textarea rows={2} aria-label="Демо textarea"/>
                        </label>
                        <div className="line-actions start">
                            <label>Выбор
                                <select aria-label="Демо select">
                                    <option>Вариант один</option>
                                    <option>Вариант два</option>
                                </select>
                            </label>
                            <label className="consent-check">
                                <input type="checkbox" defaultChecked/> Согласие
                            </label>
                        </div>
                    </div>
                </div>

                <div className="pg-block">
                    <h3>Статусы и метки</h3>
                    <div className="line-actions start" style={{flexWrap: 'wrap', gap: '.45rem'}}>
                        <span className="status-badge ready">Готов</span>
                        <span className="status-badge processing">Обработка</span>
                        <span className="status-badge failed">Ошибка</span>
                        <span className="badge">метка</span>
                        <span className="chip up"><Icon name="trend-up" size={11}/>+12%</span>
                        <span className="chip down"><Icon name="trend-down" size={11}/>−4%</span>
                        <span className="chip flat">±0</span>
                    </div>
                    <div className="skeleton" style={{height: 56, marginTop: '.8rem'}} aria-hidden/>
                    <div className="skeleton" style={{height: 20, width: '60%', marginTop: '.4rem'}} aria-hidden/>
                </div>

                <div className="pg-block">
                    <h3>Voice Wave · визуализация</h3>
                    <VoiceWaveDemo/>
                </div>

                <div className="pg-block">
                    <h3>Particle Engine · точечная графика</h3>
                    <ParticleLab/>
                </div>

                <div className="pg-block">
                    <h3>Processing Timeline · обработка</h3>
                    <TimelineDemo/>
                </div>

                <div className="pg-block">
                    <h3>Loading components · загрузка</h3>
                    <LoadingDemo/>
                </div>

                <div className="pg-block">
                    <h3>Пустое состояние</h3>
                    <div className="empty" style={{margin: 0}}>
                        <Icon name="mic" size={26}/>
                        <h3>Здесь будет контент</h3>
                        <p>Спокойное объяснение и одно основное действие — без стены нулей.</p>
                        <div className="line-actions">
                            <button className="solid solid-accent"><Icon name="mic" size={16}/> Начать</button>
                            <button className="ghost">Загрузить файл</button>
                        </div>
                    </div>
                </div>

                <div className="pg-block">
                    <h3>Радиусы</h3>
                    <div className="line-actions start" style={{flexWrap: 'wrap', gap: '.6rem'}}>
                        {['8px', '12px', '14px', '20px', '24px', '28px', '999px'].map(r => (
                            <span key={r} className="pg-radius" style={{borderRadius: r}}><span>{r}</span></span>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    )
}

// Voice Wave demo (spec §24): the SAME renderer the product uses, driven by
// a clearly-labeled synthetic signal. The product surfaces (record page,
// Today scene, top bar) always render the real microphone level.
function VoiceWaveDemo() {
    const ref = useRef<HTMLCanvasElement>(null)
    const waveRef = useRef<VoiceWave | null>(null)
    useEffect(() => {
        const el = ref.current
        if (!el) return
        const wave = createVoiceWave(el, {demo: true})
        waveRef.current = wave
        return () => {
            wave.destroy();
            waveRef.current = null
        }
    }, [])
    return (
        <div>
            <canvas ref={ref} className="pg-wave" aria-hidden="true"/>
            <p className="muted" style={{fontSize: '.85rem'}}>
                Синтетический сигнал — демонстрация рендера: 5 слоёв, пульсация от
                «речи», фаза со смещением, затухание по краям. В продукте волна
                управляется реальным сигналом микрофона (RMS, attack/release).
            </p>
        </div>
    )
}

// Timeline demo: a frozen in-progress activity, clearly labeled. No real
// recording, no real processing (spec §24).
function TimelineDemo() {
    const iso = (secAgo: number) => new Date(Date.now() - secAgo * 1000).toISOString()
    const demo: Activity = {
        record: {status: 'processing'},
        run_id: 'demo-run', generation: 1, sequence: 2, cancel_requested: false,
        events: [
            {sequence: 0, stage: 'queued', at: iso(52), attempt: 0},
            {sequence: 1, stage: 'starting', at: iso(41), attempt: 0},
            {sequence: 2, stage: 'downloading', at: iso(33), attempt: 0},
            {sequence: 3, stage: 'normalizing', at: iso(21), attempt: 0},
            {sequence: 4, stage: 'transcribing', at: iso(4), attempt: 1},
        ],
    } as unknown as Activity
    return (
        <div>
            <ProcessingTimeline activity={demo} variant="detailed"/>
            <p className="muted" style={{fontSize: '.85rem', marginTop: '.6rem'}}>
                Демо-данные (синтетическое время и события). В продукте этапы берутся
                из реального журнала обработки: SSE-события + polling-резерв,
                дедупликация по (run_id, sequence).
            </p>
        </div>
    )
}

// Loading component library: every primitive, plus a brand loader preview.
function LoadingDemo() {
    const [showLoader, setShowLoader] = useState(false)
    const [loaderRun, setLoaderRun] = useState(0)
    const [pending, setPending] = useState(false)
    useEffect(() => {
        if (!showLoader) return
        const t = window.setTimeout(() => setShowLoader(false), 3200)
        return () => window.clearTimeout(t)
    }, [showLoader])
    return (
        <div className="pg-loading">
            <div className="pg-loading-row">
                <InlineLoader size={16} label="Загрузка"/>
                <span>InlineLoader — нейтральное ожидание</span>
            </div>
            <div className="pg-loading-row">
                <AudioPulseLoader label="Обработка"/>
                <span>AudioPulseLoader — аудио-контекст (передача, обработка)</span>
            </div>
            <div className="pg-loading-row">
                <ProgressBar value={42} label="Прогресс"/>
                <span>ProgressBar — только реальные значения</span>
            </div>
            <div className="pg-loading-row">
                <IndeterminateBar label="Выполняется"/>
                <span>IndeterminateBar — длительность неизвестна, без фальшивых %</span>
            </div>
            <div className="pg-loading-row">
                <StreamingIndicator label="Живое обновление"/>
                <span>StreamingIndicator — открыт SSE-поток</span>
            </div>
            <div className="pg-loading-row">
                <ConnectionIndicator state="reconnecting"/>
                <span>ConnectionIndicator — связь, не остановка сервера</span>
            </div>
            <div className="pg-loading-row">
                <LoadingButton pending={pending} onClick={() => setPending(v => !v)} className="solid">
                    {pending ? 'Отправляем…' : 'Нажми, чтобы занять'}
                </LoadingButton>
                <span>LoadingButton — подтверждённый pending-состояние</span>
            </div>
            <div className="pg-loading-row" style={{flexDirection: 'column', alignItems: 'stretch', gap: '.6rem'}}>
                <EmptyState icon="mic" title="Пусто">
                    Спокойное объяснение, одно действие.
                </EmptyState>
                <ErrorState title="Ошибка демо" onRetry={() => {
                }}>
                    {' '}с повтором
                </ErrorState>
                <PartialResult available="Речь распознана" waiting="Остальные этапы идут">
                    <div className="card" style={{margin: 0}}><b>Доступный результат</b><p
                        className="muted">Показывается сразу, явно не финальный.</p></div>
                </PartialResult>
            </div>
            <div className="line-actions">
                <button className="ghost" onClick={() => {
                    setLoaderRun(n => n + 1);
                    setShowLoader(true)
                }}>
                    Показать бренд-лоадер
                </button>
            </div>
            {showLoader && (
                <div className="pg-loading-row" key={loaderRun}
                     style={{justifyContent: 'center', padding: '1.4rem 0', flexWrap: 'wrap'}}>
                    <WordLoader width={280}/>
                    <span>WordLoader — boot-сцена из index.html: фирменное написание, управляемая маска раскрытия</span>
                </div>
            )}
        </div>
    )
}

// Particle Lab (design system, Phase 5/16): the real engine on synthetic
// signal — every geometry and every assistant state, side by side. The same
// createParticleOrb the product runs on the main screen and in the dialog;
// here the signal is clearly synthetic, the state is chosen by hand.
const ORB_GEOS: Array<[DotGeometry, string]> = [
    ['sphere', 'Сфера'], ['wave', 'Волна'], ['ring', 'Кольцо'],
    ['cloud', 'Облако'], ['matrix', 'Матрица'], ['vortex', 'Вихрь'],
    ['orbit', 'Орбиты'], ['assembly', 'Сборка'], ['dissolve', 'Рассеивание'],
]
const ORB_STATES: Array<[OrbState, string]> = [
    ['idle', 'покой'], ['connecting', 'подключение'], ['listening', 'слушает'],
    ['recording', 'запись'], ['transcribing', 'распознаёт'], ['thinking', 'думает'],
    ['searching', 'ищет'], ['executing', 'выполняет'], ['speaking', 'говорит'],
    ['success', 'успех'], ['error', 'ошибка'], ['disabled', 'выкл.'],
]

function ParticleLab() {
    const [state, setState] = useState<OrbState>('recording')
    const [density, setDensity] = useState(1)
    const [size, setSize] = useState(148)
    const [demoSignal, setDemoSignal] = useState(true)
    const cellRefs = useRef<Array<HTMLCanvasElement | null>>([])
    const orbs = useRef<OrbApi[]>([])

    // (Re)build the field when the engine inputs change (demo/density).
    useEffect(() => {
        const list: OrbApi[] = []
        cellRefs.current.forEach((el, i) => {
            if (!el) return
            const orb = createParticleOrb(el, {demo: demoSignal, density})
            orb.setGeometry(ORB_GEOS[i][0])
            orb.setState(state)
            list.push(orb)
        })
        orbs.current = list
        return () => {
            list.forEach(o => o.destroy());
            orbs.current = []
        }
        // state is applied in the effect below; the rebuild re-applies the
        // closure's current value, so it is read but not a dependency.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [demoSignal, density])

    // State changes reach every cell without rebuilding the field.
    useEffect(() => {
        orbs.current.forEach(o => o.setState(state))
    }, [state])

    return (
        <div>
            <div className="line-actions start" style={{flexWrap: 'wrap', gap: '.5rem', marginBottom: '.9rem'}}>
        <span className="seg" role="group" aria-label="Состояние ассистента">
          {ORB_STATES.map(([v, l]) => (
              <button key={v} type="button" aria-pressed={state === v} className={state === v ? 'on' : ''}
                      onClick={() => setState(v)}>{l}</button>
          ))}
        </span>
                <label className="muted"
                       style={{display: 'flex', alignItems: 'center', gap: '.45rem', fontSize: '.85rem'}}>
                    Точек
                    <input type="range" min={0.4} max={2} step={0.2} value={density} aria-label="Плотность точек"
                           onChange={e => setDensity(Number(e.target.value))}/>
                    <span className="num">{density.toFixed(1)}×</span>
                </label>
                <label className="muted"
                       style={{display: 'flex', alignItems: 'center', gap: '.45rem', fontSize: '.85rem'}}>
                    Размер
                    <input type="range" min={96} max={220} step={8} value={size} aria-label="Размер сцены"
                           onChange={e => setSize(Number(e.target.value))}/>
                    <span className="num">{size}px</span>
                </label>
                <label className="consent-check">
                    <input type="checkbox" checked={demoSignal} onChange={e => setDemoSignal(e.target.checked)}/>
                    Синтетический сигнал
                </label>
            </div>
            <div className="pg-orb-grid">
                {ORB_GEOS.map(([g, l], i) => (
                    <figure key={g} className="pg-orb-cell">
                        <canvas
                            ref={el => {
                                cellRefs.current[i] = el
                            }}
                            style={{width: size, height: size}}
                            aria-hidden="true"
                        />
                        <figcaption>{l}</figcaption>
                    </figure>
                ))}
            </div>
            <p className="muted" style={{fontSize: '.85rem', marginTop: '.8rem'}}>
                Одна сцена = одна геометрия; состояние применяется ко всем. В продукте
                геометрию выбирает состояние ассистента, а деформация сферы — реальный
                уровень микрофона (RMS → адаптивная чувствительность → attack/release),
                тот же Audio Signal Controller, что и у Voice Wave.
            </p>
        </div>
    )
}
