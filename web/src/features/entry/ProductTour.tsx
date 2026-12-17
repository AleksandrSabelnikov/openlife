import {useRef, useState} from 'react'
import {Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Maximize2, X} from 'lucide-react'
import './tour.css'
import installers from './installers.json'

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

export function QuickStart({repository}: {repository:string}) {
    const [server, setServer] = useState(false)
    const platform = /Android|iPhone|iPad/.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)
        ? '' : /Mac/.test(navigator.platform) ? 'macOS Apple Silicon'
        : /Win/.test(navigator.platform) ? 'Windows x64'
        : /Linux/.test(navigator.platform) ? 'Linux x64' : ''
    const downloads = Object.entries(installers).sort(([a],[b])=>Number(b===platform)-Number(a===platform))
    const release = `${repository}/releases/download/${desktopTag}`
    const clone = `git clone ${repository}.git\ncd openlife\n`
    return <section id="install" className="site-chapter site-install" aria-label="Установка OpenLife">
        <div>
            <div className="site-index">04 / Установка</div>
            <h2>Запустите <em>у себя</em></h2>
            <p>Desktop и Mini для macOS, Windows и Linux — запись из меню и локальная расшифровка без Docker</p>
            {desktopTag ? <div className="desktop-downloads">
                {downloads.map(([os,file])=><a key={file} href={`${release}/${file}`} className={os===platform?'recommended':undefined}>
                    Скачать для {os}
                </a>)}
                <a href={`${release}/SHA256SUMS`}>Контрольные суммы SHA-256</a>
            </div> : <>
                <a className="install-docs" href={`${repository}/actions/workflows/native.yml`}>Тестовая версия{platform && ` для ${platform}`}</a>
                <p>Для скачивания тестовых сборок нужен аккаунт GitHub</p>
            </>}
        </div>
        <div className="install-guide">
            <div className="tour-options" role="group" aria-label="Способ установки">
                <button aria-pressed={!server} onClick={() => setServer(false)}>Демо</button>
                <button aria-pressed={server} onClick={() => setServer(true)}>Свой сервер</button>
            </div>
            <p>{server ? 'Для установки нужны Git, Python 3 и Docker Compose' :
                'Достаточно Git и Node.js 22 с npm — без регистрации и ключей моделей'}</p>
            <details>
                <summary>Команды запуска <ChevronDown size={16} aria-hidden="true"/></summary>
                {server ? <div key="server">
                    <Commands code={clone+'python3 scripts/configure.py'}/>
                    <p>Укажите в <code>.env</code> настройки распознавания речи и языковой модели, затем запустите приложение</p>
                    <Commands code="docker compose up -d --build --wait"/>
                    <p>Откройте <code>http://localhost:8080</code> на этом компьютере</p>
                </div> : <div key="demo">
                    <Commands code={clone+'npm --prefix web ci\nnpm --prefix web run demo'}/>
                    <p>Откройте локальный адрес из терминала</p>
                </div>}
            </details>
        </div>
    </section>
}
