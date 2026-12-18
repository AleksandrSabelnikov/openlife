import {useEffect, useRef, useState} from 'react'
import {ArrowRight, AudioLines, Check, ChevronDown, ChevronLeft, ChevronRight, Menu, Pause, Play, X} from 'lucide-react'
import {MeetingExample, moments, useInitialSection} from './ExamplePage'
import {AudioNotebook} from './AudioNotebook'
import {desktopTag, ProductTour, QuickStart} from './ProductTour'
import githubMark from './github.svg'
import {useSiteMotion} from './useSiteMotion'
import {destinations, drawSignal, ease} from '../../soundText'
import './story.css'
import '@fontsource-variable/geist'
import '@fontsource-variable/oswald'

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
                }}><time key={index}>{moment.time}</time></a>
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

export function PublicSite() {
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
                <a href="#install">{desktopTag ? 'Скачать' : 'Установка'}</a>
                <a className="mobile-repo" href={repository}><img src={githubMark} width="18" height="18" alt=""/>GitHub</a>
            </nav>
            <a href={repository}><img src={githubMark} width="18" height="18" alt=""/>GitHub</a>
            <button ref={menu} className="site-menu" aria-label="Меню сайта" aria-expanded={expanded} aria-controls="site-nav"
                onClick={() => setExpanded(!expanded)}>{expanded ? <X size={20}/> : <Menu size={20}/>}</button>
        </header>
        <main id="main">
            <section className="site-hero">
                <div className="hero-copy">
                <a className="site-release" href={`${repository}/releases/tag/${desktopTag || 'v0.4.0'}`}>
                    <strong>OpenLife {desktopTag ? desktopTag.slice(1) : '0.4.0'}</strong> Что нового <ChevronRight size={15}/>
                </a>
                <h1><span>Из разговора</span> <span>в протокол</span></h1>
                <p>Следите за расшифровкой во время встречи, а&nbsp;после — найдите решения и&nbsp;задачи по&nbsp;исходным репликам</p>
                <div className="site-actions">
                    {example}
                    <a href="#notebook">Открыть своё аудио <AudioLines size={17}/></a>
                </div>
                <small>Демо без регистрации · Аудио и заметки остаются в браузере</small>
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
                    <p>Для автоматической расшифровки установите OpenLife на свой сервер и подключите модель</p>
                </div>
                <AudioNotebook/>
            </div>
            <ProductTour/>
            <QuickStart repository={repository}/>
            <section id="questions" className="site-questions">
                <div><div className="site-index">05 / Справка</div><h2>Частые <em>вопросы</em></h2></div>
                <div>
                {desktopTag ? <details><summary>Что умеет OpenLife для компьютера?<ChevronDown/></summary>
                    <p>Записывайте разговоры в Mini через меню macOS или системный трей. Для расшифровки без интернета уже установлена Whisper Tiny</p>
                    <p>В настройках можно скачать другие модели Whisper и включить разделение голосов. Приложение для macOS, Windows и Linux работает без Docker</p>
                </details> : <details><summary>Что появилось в OpenLife 0.4.0?<ChevronDown/></summary>
                    <p>Спросите «Что мне сегодня нужно сделать?» — увидите задачи, обещания и ближайшие встречи. В чате можно сравнить несколько разговоров и проверить, как менялись сроки</p>
                    <p>На GitHub доступны архивы для macOS, Windows и Linux. Для запуска нужен Docker с Compose v2</p></details>}
                <details><summary>Как подключить свою модель?<ChevronDown/></summary>
                    <p>После установки откройте «Настройки → Модели AI». Добавьте ключ Groq, OpenAI, Gemini или OpenRouter либо выберите настроенную администратором Ollama</p>
                    <p>Для облачной расшифровки через Groq отдельно разрешите передачу аудио. Для поиска по памяти в режиме «Без AI» ключ не нужен</p></details>
                <details><summary>Как OpenLife запоминает разговоры?<ChevronDown/></summary>
                    <p>Вы выбираете реплики для памяти и можете удалить их позже. Локальная модель на вашем сервере помогает находить похожие по смыслу фразы</p>
                    <p>Календарь напомнит о следующей встрече, а в карточке человека или проекта можно сверить прошлые решения с записью</p></details>
                <details><summary>Как получить протокол на своём сервере?<ChevronDown/></summary>
                    <p>Предупредите участников о записи, затем включите микрофон или прикрепите файл в кабинете</p>
                    <p>Выберите шаблон и разрешите обработку записи</p>
                    <p>Для автоматического протокола нужны настроенная модель и ваше согласие на передачу текста</p></details>
                <details><summary>Можно ли исправить результат?<ChevronDown/></summary>
                    <p>Да — сверьте решения и сроки с записью по таймкодам, отредактируйте протокол и скачайте его в формате Word</p></details>
                <details><summary>Куда попадает запись?<ChevronDown/></summary>
                    <p>В демо запись и правки остаются в браузере</p>
                    <p>В полной версии сервер оператора хранит запись и передаёт аудио настроенному сервису распознавания</p>
                    <p>Срок хранения можно изменить в кабинете</p>
                </details>
                <details><summary>Как установить OpenLife у себя?<ChevronDown/></summary>
                    <p>{desktopTag ? 'Скачайте приложение для компьютера или разверните OpenLife на сервере через Docker' : 'Установите OpenLife через Docker и подключите модели для расшифровки и протокола'}</p>
                    <p><a href={`${repository}#readme`}>Инструкция на GitHub</a></p></details>
                </div>
            </section>
        </main>
        <footer className="site-footer">
            <span><Check size={16}/>OpenLife · Apache 2.0</span>
            <a href="#questions">Вопросы</a>
            <a href={`${repository}/blob/main/CONTRIBUTING.md`}>Разработка</a>
            <a href={`${repository}/issues`}>Обратная связь</a>
        </footer>
    </div>
}
