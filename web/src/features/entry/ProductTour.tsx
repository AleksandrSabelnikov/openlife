import {useRef, useState} from 'react'
import {AudioLines, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Maximize2, X} from 'lucide-react'
import './tour.css'
import installers from './installers.json'
import notebookQR from './notebook-qr.svg'

export const desktopTag = import.meta.env.VITE_DESKTOP_TAG || ''

const screens = [
    {key:'home', label:'Кабинет', text:'Запишите разговор с микрофона или перетащите файл — последние встречи и избранное всегда под рукой'},
    {key:'record', label:'Диктофон', text:'Следите за предварительной расшифровкой и отмечайте важные моменты. Если откроете другой раздел, нажмите на таймер, чтобы вернуться к записи'},
    {key:'transcript', label:'Текст и звук', text:'Найдите фразу в расшифровке и перейдите к ней в записи'},
    {key:'protocol', label:'Итоги встречи', text:'Сверьте решения с репликами, отредактируйте формулировки и скачайте протокол в Word'},
    {key:'tasks', label:'Поручения', text:'Проверьте сроки и ответственных по всем встречам — обновите статус задачи или вернитесь к обсуждению'},
    {key:'timeline', label:'Хронология', text:'Соберите события за день, неделю или месяц в одной ленте. Нажмите на обещание, чтобы услышать его в записи'},
    {key:'people', label:'Люди и проекты', text:'Подготовьтесь к встрече: откройте историю договорённостей с участником, сверьте изменения и назначьте следующий разговор'},
    {key:'ask', label:'Спросить OpenLife', text:'Задайте вопрос голосом или текстом — OpenLife найдёт подтверждённые реплики и покажет, где именно об этом говорили'},
    {key:'models', label:'Модели AI', text:'Выберите модели для чата, анализа и расшифровки. Проверьте расход токенов и настройте разрешения на передачу данных'},
]
const images = import.meta.glob<string>('./tour/*.webp', {eager:true, import:'default'})

function Screen({index}: {index:number}) {
    const {key, label} = screens[index]
    return <picture key={key}>
        <source media="(max-width: 600px)" srcSet={images[`./tour/${key}-390.webp`]}/>
        <img loading="lazy" src={images[`./tour/${key}-1280.webp`]} alt={`OpenLife — ${label}`}/>
    </picture>
}

export function ProductTour() {
    const [index, setIndex] = useState(0)
    const modal = useRef<HTMLDialogElement>(null)
    function move(step: number) {
        setIndex(i => (i + step + screens.length) % screens.length)
    }
    return <section id="tour" className="site-chapter site-tour" aria-label="Обзор приложения">
        <div>
            <div className="site-index">03 / Внутри OpenLife</div>
            <h2>От записи <em>к памяти</em></h2>
            <div className="tour-options" role="group" aria-label="Экраны приложения">
                {screens.map((screen, i) => <button key={screen.key} aria-pressed={i === index}
                    onClick={() => setIndex(i)}>{screen.label}</button>)}
            </div>
            <p aria-live="polite">{screens[index].text}</p>
        </div>
        <button className="tour-art" aria-label="Увеличить снимок" onClick={() => modal.current?.showModal()}>
            <Screen index={index}/>
            <span><Maximize2 size={16}/></span>
        </button>
        <dialog ref={modal} className="tour-view" aria-label="Снимки интерфейса"
            onClick={e => { if (e.target === e.currentTarget) modal.current?.close() }}
            onKeyDown={e => {
                if (e.key === 'ArrowLeft') move(-1)
                if (e.key === 'ArrowRight') move(1)
            }}>
            <div className="tour-bar">
                <span aria-live="polite">{index+1} / {screens.length} · {screens[index].label}</span>
                <button aria-label="Предыдущий экран" onClick={() => move(-1)}><ChevronLeft size={18}/></button>
                <button aria-label="Следующий экран" onClick={() => move(1)}><ChevronRight size={18}/></button>
                <button aria-label="Закрыть обзор" onClick={() => modal.current?.close()}><X size={18}/></button>
            </div>
            <Screen index={index}/>
        </dialog>
    </section>
}

function Commands({code}: {code:string}) {
    const [result, setResult] = useState('')
    async function copy() {
        try {
            await navigator.clipboard.writeText(code)
            setResult('Скопировано')
        } catch {
            setResult('Выделите команды и скопируйте вручную')
        }
    }
    return <div className="site-code">
        <div>
            <span aria-live="polite">{result || 'Терминал'}</span>
            <button aria-label="Копировать команды" onClick={() => void copy()}>
                {result === 'Скопировано' ? <Check size={16}/> : <Copy size={16}/>}
            </button>
        </div>
        <pre><code>{code}</code></pre>
    </div>
}

function device(): keyof typeof installers | 'mobile' | null {
    const {userAgent, platform, maxTouchPoints} = navigator
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(`${platform} ${userAgent}`) ||
        (/Mac/.test(platform) && maxTouchPoints > 1)) return 'mobile'
    if (/CrOS/.test(userAgent)) return null
    // macOS browsers can report MacIntel even on Apple Silicon. Always show the architecture.
    if (/Mac/.test(platform)) return 'macOS Apple Silicon'
    if (/ARM|aarch64|i[3-6]86/i.test(`${platform} ${userAgent}`)) return null
    if (/Win/.test(platform)) return 'Windows x64'
    if (/Linux/.test(platform)) return 'Linux x64'
    return null
}

export function QuickStart({repository}: {repository:string}) {
    const [server, setServer] = useState(false)
    const detected = device()
    const mobile = detected === 'mobile'
    const platform = mobile ? null : detected
    const [system, architecture] = platform?.split(/ (.+)/) ?? []
    const release = `${repository}/releases/download/${desktopTag}`
    const clone = `git clone ${repository}.git\ncd openlife\n`
    const browser = <article className="install-card install-browser">
        <h3>В браузере</h3>
        <p>Откройте аудиофайл и добавьте заметки с таймкодами без регистрации</p>
        {!mobile && <img src={notebookQR} alt="QR-код для открытия аудиоблокнота на телефоне" width="136" height="136"/>}
        <a className={`install-action${mobile ? ' recommended' : ''}`} href="#notebook">Открыть аудиоблокнот</a>
    </article>
    return <section id="install" className="site-install" aria-label="Установка OpenLife">
        <div className="install-intro">
            <AudioLines aria-hidden="true" size={56} strokeWidth={2.5}/>
            <h2>Начните<br/> с OpenLife</h2>
            <p>{mobile ? 'Делайте заметки на телефоне или скачайте приложение для компьютера' :
                'Записывайте разговоры и превращайте речь в текст прямо на компьютере'}</p>
            {desktopTag && <a href={`${repository}/releases/tag/${desktopTag}`}>OpenLife {desktopTag.slice(1)} <ChevronRight size={14}/></a>}
        </div>
        {mobile && browser}
        <article className="install-card install-desktop">
            <h3>На компьютере</h3>
            <p>Диктофон Mini и локальная расшифровка с Whisper без интернета</p>
            {desktopTag ? <>
                {platform && <a className="install-action recommended" href={`${release}/${installers[platform]}`}>
                    <Download size={17} aria-hidden="true"/>Скачать для {system}
                </a>}
                {platform && <small>{architecture} · .{installers[platform].split('.').pop()}</small>}
                <div className="install-others">
                    {Object.entries(installers).filter(([os])=>os!==platform).map(([os,file])=>
                        <a key={file} href={`${release}/${file}`} aria-label={`Скачать для ${os}`}>
                            {os}<Download size={16} aria-hidden="true"/>
                        </a>)}
                </div>
                <a className="install-checksum" href={`${release}/SHA256SUMS`}>Контрольные суммы SHA-256</a>
            </> : <>
                <a className="install-action recommended" href={`${repository}/actions/workflows/native.yml`}>Тестовые сборки на GitHub</a>
                <small>Нужен аккаунт GitHub</small>
            </>}
        </article>
        {!mobile && browser}
        <details className="install-guide">
            <summary>Команды запуска <ChevronDown size={16} aria-hidden="true"/></summary>
            <div>
                <div className="tour-options" role="group" aria-label="Способ установки">
                    <button aria-pressed={!server} onClick={() => setServer(false)}>Демо</button>
                    <button aria-pressed={server} onClick={() => setServer(true)}>Свой сервер</button>
                </div>
                <p>{server ? 'Для установки нужны Git, Python 3 и Docker Compose' :
                    'Достаточно Git и Node.js 22 с npm — без регистрации и ключей моделей'}</p>
                {server ? <div key="server">
                    <Commands code={clone+'python3 scripts/configure.py'}/>
                    <p>Укажите в <code>.env</code> настройки распознавания речи и языковой модели, затем запустите приложение</p>
                    <Commands code="docker compose up -d --build --wait"/>
                    <p>Откройте <code>http://localhost:8080</code> на этом компьютере</p>
                </div> : <div key="demo">
                    <Commands code={clone+'npm --prefix web ci\nnpm --prefix web run demo'}/>
                    <p>Откройте локальный адрес из терминала</p>
                </div>}
            </div>
        </details>
    </section>
}
