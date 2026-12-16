import {useEffect, useRef, useState} from 'react'
import {ArrowRight, ArrowUpRight, AudioLines, Check, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, Menu, MessagesSquare, Pause, Pencil, Play, Users, X} from 'lucide-react'
import {navigate} from '../../router'
import {useAccess} from './useAccess'
import './landing.css'
import {AudioNotebook} from './AudioNotebook'
import {ProductTour, QuickStart} from './ProductTour'
import githubMark from './github.svg'
import {useSiteMotion} from './useSiteMotion'
import {destinations, drawSignal, ease} from '../../soundText'
import './story.css'
import '@fontsource-variable/geist'
import '@fontsource-variable/oswald'

const moments = [
    {time: '00:12', speaker: 'Аня', quote: 'Давайте откроем выставку в субботу, 18 мая, в полдень', label: 'Решение', text: 'Открытие выставки — 18 мая в 12:00'},
    {time: '01:24', speaker: 'Миша', quote: 'Я подготовлю афишу и отправлю её в печать до среды', label: 'Поручение', text: 'Миша отправит афишу в печать до среды'},
    {time: '02:36', speaker: 'Аня', quote: 'А кто встретит гостей у входа? Давайте решим завтра', label: 'Открытый вопрос', text: 'Кто встретит гостей у входа?'},
]

function MeetingExample({jump}: {jump?: {index:number}}) {
    const [transcript, setTranscript] = useState(false)
    const [active, setActive] = useState<number>()
    const [notes, setNotes] = useState(() => moments.map(m => m.text))
    const [draft, setDraft] = useState<string[]>()
    const sheet = useRef<HTMLElement>(null)

    useEffect(() => {
        if (!jump) return
        setActive(jump.index)
        setTranscript(true)
        const row = sheet.current?.querySelectorAll<HTMLButtonElement>('.sample-row button')[jump.index]
        row?.focus({preventScroll:true})
        row?.scrollIntoView({block:'center'})
    }, [jump])

    function download() {
        const content = moments.map((m, i) => `${m.label} · ${m.time}\n${notes[i]}\n${m.speaker}: «${m.quote}»`)
        const file = new Blob(['\uFEFFОткрытие выставки — пример OpenLife\n\n', content.join('\n\n')], {type:'text/plain;charset=utf-8'})
        const link = document.createElement('a')
        link.download = 'OpenLife — Открытие выставки.txt'
        link.href = URL.createObjectURL(file)
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }

    return <section ref={sheet} className="sample-sheet" id="example" aria-label="Пример встречи">
        <div className="sample-top">
            <div>
                <span className="sample-tag"><span/> Пример встречи</span>
                <h2>Открытие выставки</h2>
            </div>
            <span className="sample-meta"><Users size={16}/> Аня и Миша</span>
        </div>
        <div className="sample-switch" role="group" aria-label="Вид встречи">
            <button aria-pressed={!transcript} onClick={() => setTranscript(false)}><FileText size={17}/>Протокол</button>
            <button aria-pressed={transcript} onClick={() => setTranscript(true)}><MessagesSquare size={17}/>Расшифровка</button>
        </div>
        <div aria-live="polite">
            {moments.map((moment, index) => <div key={moment.time}
                className={'sample-row' + (active === index ? ' selected' : '')}>
                <button aria-label={`${transcript ? 'Пункт протокола' : 'Исходная реплика'} ${moment.time}`}
                    onClick={() => {setActive(index); setTranscript(!transcript)}}>{moment.time}</button>
                <div>
                    <strong>{transcript ? moment.speaker : moment.label}</strong>
                    {draft && !transcript
                        ? <textarea aria-label={moment.label} rows={2} maxLength={500} value={draft[index]}
                            onChange={e => setDraft(draft.map((text, i) => i === index ? e.target.value : text))}/>
                        : <p key={String(transcript)}>{transcript ? moment.quote : notes[index]}</p>}
                </div>
            </div>)}
        </div>
        <div className="sample-controls">
            {draft ? <>
                <button className="sample-primary" disabled={draft.some(text => !text.trim())}
                    onClick={() => {setNotes(draft.map(text => text.trim())); setDraft(undefined); setTranscript(false)}}>
                    <Check size={16}/>Применить
                </button>
                <button onClick={() => {setDraft(undefined); setTranscript(false)}}>Отменить</button>
            </> : <>
                <button className="sample-primary" onClick={() => {setTranscript(false); setDraft(notes)}}>
                    <Pencil size={15}/>Изменить протокол
                </button>
                <button onClick={download}><Download size={16}/>Скачать TXT</button>
            </>}
        </div>
        <p className="sample-hint">{draft ? 'Правки останутся в этой вкладке до перезагрузки — скачайте текст, чтобы сохранить их'
            : `Нажмите на время, чтобы ${transcript ? 'вернуться к пункту протокола' : 'увидеть исходную реплику'}`}</p>
    </section>
}

export function ExamplePage({signedIn}: {signedIn: boolean}) {
    useInitialSection()
    return <main className="public-site standalone-example">
        <header className="site-header">
            <a className="site-logo" href="/"><AudioLines size={30}/>OpenLife</a>
            <a href={signedIn ? '/app' : '/'}>{signedIn ? 'В кабинет' : 'На главную'} <ArrowRight size={17}/></a>
        </header>
        <MeetingExample/>
        <AudioNotebook/>
    </main>
}

const highlights = ['Открытие — 18 мая','Афиша — до среды','Кто встретит гостей?']

function SoundText({index,source,running}:{index:number;source:boolean;running:boolean}) {
    const canvas=useRef<HTMLCanvasElement>(null)
    const phase=useRef(0)
    useEffect(()=>{
        const el=canvas.current!, ctx=el.getContext('2d')
        if(!ctx) return
        // Use the same timeline as the fragment controls, including pause/resume.
        const clock=el.parentElement?.querySelector('.scene-clock i')?.getAnimations()[0]
        let frame=0,last=0,width=0,height=0,disposed=false
        let targets:number[][]=[]
        function draw(now:number) {
            if(last && running) phase.current+=Math.min(.06,(now-last)/1000)
            last=now
            const progress=clock?.effect?.getComputedTiming().progress ?? 0
            const blend=clock ? (source?ease((progress-.42)/.55):1-ease((progress-.56)/.44)) : Number(!source)
            ctx!.clearRect(0,0,width,height)
            drawSignal(ctx!,width,height,phase.current,targets,blend)
            if(running) frame=requestAnimationFrame(draw)
        }
        function resize() {
            if(disposed) return
            width=el.clientWidth
            height=el.clientHeight
            if(!width || !height) return
            const ratio=Math.min(devicePixelRatio,2)
            el.width=width*ratio
            el.height=height*ratio
            ctx!.setTransform(ratio,0,0,ratio,0,0)
            targets=destinations(width,height,highlights[index])
            cancelAnimationFrame(frame)
            frame=requestAnimationFrame(draw)
        }
        const observer=new ResizeObserver(resize)
        observer.observe(el)
        void document.fonts.ready.then(resize)
        return ()=>{disposed=true;observer.disconnect();cancelAnimationFrame(frame)}
    },[index,source,running])
    return <canvas className="scene-signal" ref={canvas} aria-hidden="true"/>
}

function Scene({onJump}: {onJump:(index:number) => void}) {
    const scene = useRef<HTMLElement>(null)
    const [step, setStep] = useState(0)
    const [manual, setManual] = useState(false)
    const [paused, setPaused] = useState(false)
    const [visible, setVisible] = useState(false)
    const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    const autoplay = !manual && !reduced
    const index = Math.floor(step / 2)
    const source = step % 2 === 0 && (manual || !reduced)
    const moment = moments[index]
    useEffect(() => {
        const media = matchMedia('(prefers-reduced-motion: reduce)')
        const update = () => setReduced(media.matches)
        media.addEventListener('change', update)
        let inView = false
        const sync = () => setVisible(inView && !document.hidden)
        const observer = new IntersectionObserver(([entry]) => {
            inView = entry.intersectionRatio >= .33
            sync()
        }, {threshold:[0,.33]})
        observer.observe(scene.current!)
        document.addEventListener('visibilitychange', sync)
        return () => {
            observer.disconnect()
            document.removeEventListener('visibilitychange', sync)
            media.removeEventListener('change', update)
        }
    }, [])

    function select(i: number, quote = manual && source) {
        setManual(true)
        setStep(i * 2 + (quote ? 0 : 1))
    }

    function toggle() {
        if (manual) {
            setStep(index * 2)
            setManual(false)
            setPaused(false)
        } else setPaused(!paused)
    }

    return <section ref={scene} className="site-scene" aria-label="Фрагменты встречи"
        data-running={autoplay && visible && !paused} data-auto={autoplay} data-source={source}>
        <SoundText index={index} source={source} running={autoplay && visible && !paused}/>
        <div className="scene-panel">
            <div className="scene-caption">
                <span key={step}>{source ? `${moment.speaker} · Реплика` : moment.label}</span>
                <a href="#example" aria-label={`Открыть в расшифровке ${moment.time}`} onClick={e => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                    e.preventDefault()
                    if (location.hash !== '#example') history.pushState(null, '', '#example')
                    setPaused(true)
                    onJump(index)
                }}><time key={index}>{moment.time}</time><ArrowUpRight size={13}/></a>
            </div>
            <div className="scene-text" aria-live={autoplay ? 'off' : 'polite'}>
                <p key={`${step}-${source}`}>{source
                    ? `«${moment.quote}»`.split(' ').map((word,i) => <span key={i}
                        style={{animationDelay:`${.12 + i*.12}s`}}>{i > 0 && ' '}{word}</span>)
                    : moment.text}</p>
            </div>
            <div className="scene-track">
                {moments.map((m, i) => <button key={m.time} aria-pressed={i === index}
                    aria-label={`Фрагмент ${m.time}`} onClick={() => select(i)}>
                    <span className="scene-clock" aria-hidden="true">
                        {autoplay && i === index && <i key={step} onAnimationEnd={e => {
                            if (e.animationName === 'scene-progress') setStep((step+1) % (moments.length*2))
                        }}/>}
                    </span>
                </button>)}
            </div>
            <div className="scene-tools">
                <button onClick={() => select(index,!source)}>{source ? 'К протоколу' : 'Исходная реплика'} <ArrowRight size={14}/></button>
                <button aria-label="Предыдущий фрагмент" onClick={() => select((index + moments.length - 1) % moments.length)}><ChevronLeft size={17}/></button>
                {!reduced && <button className="story-toggle" aria-label={manual || paused ? 'Продолжить показ' : 'Приостановить показ'}
                    onClick={toggle}>{manual || paused ? <Play size={14}/> : <Pause size={14}/>}</button>}
                <button aria-label="Следующий фрагмент" onClick={() => select((index + 1) % moments.length)}><ChevronRight size={17}/></button>
            </div>
        </div>
    </section>
}

const repository = 'https://github.com/NESHTAT/openlife'

function useInitialSection() {
    useEffect(() => {
        const id = location.hash.slice(1)
        if (!id) return
        const section = document.getElementById(id)
        if (!section?.closest('.public-site')) return
        let cancelled = false
        void document.fonts.ready.then(() => {
            if (!cancelled && location.hash === `#${id}`) section.scrollIntoView({behavior:'instant'})
        })
        return () => { cancelled = true }
    }, [])
}

export function Landing() {
    const access = useAccess()
    return <PublicSite access={access}/>
}

const demo = import.meta.env.MODE === 'demo'

export function PublicSite({access}: {access?: ReturnType<typeof useAccess>}) {
    useInitialSection()
    const site = useSiteMotion()
    const [jump, setJump] = useState<{index:number}>()
    const example = <a href="#example">Посмотреть пример <ArrowRight size={18}/></a>
    const [expanded, setExpanded] = useState(false)
    const menu = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (!expanded) return
        document.querySelector<HTMLAnchorElement>('#site-nav a')?.focus({preventScroll:true})
        const close = (e: PointerEvent) => {
            if (!(e.target instanceof Element && e.target.closest('.site-header'))) setExpanded(false)
        }
        const escape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setExpanded(false)
                menu.current?.focus()
            }
        }
        document.addEventListener('pointerdown', close)
        document.addEventListener('keydown', escape)
        return () => {
            document.removeEventListener('pointerdown', close)
            document.removeEventListener('keydown', escape)
        }
    }, [expanded])
    return <div className="public-site mini-site" ref={site} id="top">
        <a className="site-skip" href="#main">К содержанию</a>
        <header className="site-header">
            <div className="site-logo">
                <a href="#top"><AudioLines size={30} strokeWidth={2.6} aria-hidden="true"/>OpenLife</a>
                <X size={16} strokeWidth={1.5} aria-hidden="true"/>
                <a href="https://neshtat.ru/ru/" className="site-company">НЕШТАТ</a>
            </div>
            <nav id="site-nav" data-open={expanded} aria-label="О сервисе" onClick={() => setExpanded(false)}>
                <a href="#example">Пример</a>
                <a href="#notebook">Аудиоблокнот</a>
                <a href="#tour">Обзор</a>
                <a href="#install">Установка</a>
                <a className="mobile-repo" href={repository}><img src={githubMark} width="18" height="18" alt=""/>GitHub</a>
            </nav>
            <a href={repository}><img src={githubMark} width="18" height="18" alt=""/>GitHub</a>
            {!demo && <button onClick={() => navigate('/login')}>Войти <ArrowRight size={17}/></button>}
            <button ref={menu} className="site-menu" aria-label="Меню сайта" aria-expanded={expanded} aria-controls="site-nav"
                onClick={() => setExpanded(!expanded)}>{expanded ? <X size={20}/> : <Menu size={20}/>}</button>
        </header>
        <main id="main">
            <section className="site-hero">
                <div className="hero-copy">
                <h1><span>Из разговора</span> <span>в протокол</span></h1>
                <p>OpenLife расшифрует встречу, выделит решения и&nbsp;задачи — каждый пункт можно сверить с&nbsp;записью</p>
                <div className="site-actions">
                    {!demo && access?.registration && <button onClick={() => navigate('/register')}>Создать аккаунт <ArrowRight size={18}/></button>}
                    {example}
                    {demo && <a href="#notebook">Открыть своё аудио <AudioLines size={17}/></a>}
                    {!demo && access === null && <button onClick={() => location.reload()}>Повторить подключение</button>}
                    {!demo && access?.registration === false && <a href="/contact">Как получить доступ <ArrowRight size={18}/></a>}
                </div>
                {demo && <small>Демо без регистрации · Аудио и заметки остаются в браузере</small>}
                {!demo && access?.registration === false && <small>Регистрация на этом сервере закрыта</small>}
                {!demo && access === null && <small role="status">Сервер недоступен — пример встречи работает без подключения</small>}
                </div>
                <Scene onJump={index => setJump({index})}/>
            </section>
            <div className="site-chapter">
                <div><div className="site-index">01 / Пример встречи</div>
                    <h2>Кто что <em>сказал?</em></h2>
                    <p>Нажмите на время рядом с решением, чтобы увидеть исходную реплику — исправьте текст и скачайте протокол</p>
                </div>
                <MeetingExample jump={jump}/>
            </div>
            <div className="site-chapter">
                <div><div className="site-index">02 / Аудиоблокнот</div>
                    <h2>Заметки <em>к записи</em></h2>
                    <p>Начните печатать заметку, и блокнот запомнит точную секунду записи</p>
                    {demo && <p>Для автоматической расшифровки установите OpenLife на свой сервер и подключите модель</p>}
                </div>
                <AudioNotebook/>
            </div>
            <ProductTour/>
            <QuickStart repository={repository}/>
            <section id="questions" className="site-questions">
                <div><div className="site-index">05 / Справка</div><h2>Частые <em>вопросы</em></h2></div>
                <div>
                <details><summary>{demo ? 'Как получить протокол на своём сервере?' : 'Как получить первый протокол?'}<ChevronDown/></summary>
                    <p>Предупредите участников о записи, затем включите микрофон или прикрепите файл в кабинете</p>
                    <p>Выберите шаблон и разрешите обработку записи</p>
                    <p>Для автоматического протокола нужны настроенная модель и ваше согласие на передачу текста</p></details>
                <details><summary>Можно ли исправить результат?<ChevronDown/></summary>
                    <p>Да — сверьте решения и сроки с записью по таймкодам, отредактируйте протокол и скачайте его в формате Word</p></details>
                <details><summary>Куда попадает запись?<ChevronDown/></summary>
                    <p>В демо запись и правки остаются в браузере</p>
                    <p>В полной версии сервер оператора хранит запись и передаёт аудио настроенному сервису распознавания</p>
                    <p>Срок хранения можно изменить в кабинете</p>
                    {!demo && <p><a href="/privacy-policy">Подробнее об обработке данных</a></p>}</details>
                <details><summary>Как установить OpenLife у себя?<ChevronDown/></summary>
                    <p>Установите OpenLife через Docker и подключите модели для расшифровки и протокола</p>
                    <p><a href={`${repository}#readme`}>Инструкция на GitHub</a></p></details>
                </div>
            </section>
        </main>
        <footer className="site-footer">
            <span><Check size={16}/>OpenLife · Apache 2.0</span>
            <a href="#questions">Вопросы</a>
            {demo ? <>
                <a href={`${repository}/blob/main/CONTRIBUTING.md`}>Разработка</a>
                <a href={`${repository}/issues`}>Обратная связь</a>
            </> : <>
                <a href="/terms">Условия использования</a>
                <a href="/privacy-policy">Конфиденциальность</a>
                <a href="/contact">Контакты</a>
            </>}
        </footer>
    </div>
}
