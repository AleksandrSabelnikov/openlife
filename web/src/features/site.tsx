import { OpMark } from '../brand'
import { navigate } from '../router'
import { Icon } from '../icons'

const FEATURES = [
  { icon: 'mic', title: 'Запись с микрофона', text: 'Прямая запись разговора с паузой и отметками важных моментов — без файлов и пересылок.' },
  { icon: 'upload', title: 'Загрузка аудио', text: 'WAV, MP3, M4A, FLAC, OGG, WebM. Повторная отправка того же файла не создаёт дубля.' },
  { icon: 'chat', title: 'Протокол и расшифровка', text: 'Из записи — черновик протокола, расшифровка с таймкодами и плеером, решения и поручения.' },
  { icon: 'memory', title: 'Память', text: 'Наблюдения из ваших разговоров, которые можно поправить, пометить и удалить.' },
  { icon: 'tasks', title: 'Задачи', text: 'Поручения из записей и свои задачи: статусы, дедлайны, исполнители, приоритеты.' },
  { icon: 'admin', title: 'Свой контур', text: 'Self-hosted: данные у вас, согласия явные, удаление полное, админка для оператора.' },
] as const

const FAQ = [
  { q: 'Где хранится аудио?', a: 'В вашем собственном контуре: объект-хранилище и база данных на вашей инфраструктуре. Срок хранения вы задаёте в настройках, отзыв согласия удаляет записи и память.' },
  { q: 'Кто слышит мои разговоры?', a: 'Никто, кроме вас. Обработка идёт в вашем контуре; внешняя модель (если включена) получает только найденные цитаты и только после отдельного согласия.' },
  { q: 'Что происходит с отметками важных моментов?', a: 'Отметки хранятся вместе с записью, показываются в плеере и экспортируются в протокол и JSON.' },
  { q: 'Можно ли выгрузить данные?', a: 'Да: протокол DOCX, расшифровка TXT, карточка разговора в Markdown и JSON.' },
] as const

export function Landing({ loggedIn = false }: { loggedIn?: boolean }) {
  return (
    <div className="landing">
      <header className="topbar">
        <div className="topbar-grid" style={{ gridTemplateColumns: '1fr auto 1fr' }}>
          <span />
          <a className="topbar-logo" href="/" aria-label="OpenLife">
            <OpMark size={26} /><span className="wordmark" style={{ fontSize: '1.22rem' }}>openlife<span className="dot">.</span></span>
          </a>
          <span className="topbar-right">
            {loggedIn
              ? <button className="nav-row nav-cta" style={{ borderRadius: 100 }} onClick={() => navigate('/app')}>Открыть</button>
              : <button className="nav-row nav-cta" style={{ borderRadius: 100 }} onClick={() => navigate('/login')}>Войти</button>}
          </span>
        </div>
      </header>
      <main>
        <section className="hero">
          <OpMark size={74} />
          <h1>Память о ваших <span className="grad">разговорах</span>.</h1>
          <p className="tagline">
            OpenLife превращает аудио в то, что нужно: протокол встречи, решения,
            поручения и вопросы, которые нельзя потерять.
          </p>
          <div className="line-actions">
            <button className="solid" onClick={() => navigate(loggedIn ? '/app' : '/register')}>
              {loggedIn ? 'Перейти в приложение' : 'Создать аккаунт'}
            </button>
            <button className="ghost" onClick={() => navigate('/login')}>У меня есть аккаунт</button>
          </div>
          <p className="hero-note">Запись · расшифровка · протокол · задачи · память</p>
          <div className="demo-strip" aria-label="Как это работает">
            <span className="demo-title">ОДНА ЗАПИСЬ → ТРИ РЕЗУЛЬТАТА</span>
            <p className="demo-line"><b>Протокол</b> черновик встречи с решениями, поручениями и цитатами</p>
            <p className="demo-line"><b>Расшифровка</b> текст с таймкодами, спикерами и синхронным плеером</p>
            <p className="demo-line"><b>Память</b> наблюдения, задачи и ответы на вопросы «а что мы договаривались?»</p>
          </div>
        </section>

        <section className="section">
          <h2>Всё, что нужно после встречи</h2>
          <p className="section-sub">Без копипасты из расшифровки и заметок на салфетках.</p>
          <div className="grid-3">
            {FEATURES.map(f => (
              <article key={f.title} className="feature">
                <Icon name={f.icon} size={22} />
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="section">
          <h2>Четыре шага</h2>
          <p className="section-sub">От записи до готовности.</p>
          <div className="steps">
            <div><h3>Запишите или загрузите</h3><p>Микрофон в браузере или аудиофайл. Важные моменты можно отметить прямо во время разговора.</p></div>
            <div><h3>Получите расшифровку</h3><p>Речь распознаётся, голоса разделяются, текст получает таймкоды.</p></div>
            <div><h3>Прочитайте протокол</h3><p>Решения, договорённости, сроки и открытые вопросы — с цитатами-источниками.</p></div>
            <div><h3>Сделайте дело</h3><p>Поручения становятся задачами. Вопросы — в диалог с памятью.</p></div>
          </div>
        </section>

        <section className="section faq">
          <h2>Частые вопросы</h2>
          {FAQ.map(item => (
            <details key={item.q}>
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer className="footer">
        <span>OpenLife · self-hosted</span>
        <nav aria-label="Правовая информация">
          <a href="/terms">Условия</a>
          <a href="/privacy-policy">Конфиденциальность</a>
          <a href="/contact">Контакты</a>
        </nav>
      </footer>
    </div>
  )
}

export function LegalPage({ kind }: { kind: 'terms' | 'privacy' | 'contact' }) {
  if (kind === 'contact') {
    return (
      <div className="legal-page">
        <span className="kicker">СВЯЗЬ</span>
        <h1>Контакты</h1>
        <p>
          OpenLife работает как self-hosted приложение: поддержка идёт через оператора вашего контура.
          Для вопросов по развёртыванию и интеграциям — <a href="mailto:admin@openlife.local">admin@openlife.local</a>.
        </p>
        <h2>Проверки состояния</h2>
        <p>Здоровость сервиса: <code>/readyz</code>. Админский обзор моделей и хранилища — в разделе «Админ» приложения для оператора.</p>
      </div>
    )
  }
  if (kind === 'terms') {
    return (
      <div className="legal-page">
        <span className="draft-note">Черновик · будет утверждена</span>
        <span className="kicker" style={{ display: 'block', marginTop: '.6rem' }}>ДОКУМЕНТ</span>
        <h1>Условия использования</h1>
        <h2>1. Сервис</h2>
        <p>OpenLife — приложение для записи, расшифровки и структурирования аудиозаписей. Оно развёрнуто оператором на собственной инфраструктуре пользователя.</p>
        <h2>2. Учётная запись</h2>
        <p>Доступ к записям защищён личной учётной записью. Первое зарегистрированное лицо в контуре получает права оператора.</p>
        <h2>3. Данные</h2>
        <p>Записи хранятся на срок, заданный пользователем в настройках. Отзыв согласия удаляет записи, память и производные данные.</p>
        <h2>4. Ответственность</h2>
        <p>Распознавание речи может содержать ошибки; протокол — черновик для проверки человеком.</p>
      </div>
    )
  }
  return (
    <div className="legal-page">
      <span className="draft-note">Черновик · будет утверждена</span>
      <span className="kicker" style={{ display: 'block', marginTop: '.6rem' }}>ДОКУМЕНТ</span>
      <h1>Политика конфиденциальности</h1>
      <h2>1. Что мы обрабатываем</h2>
      <p>Аудиозаписи, их расшифровки, извлечённые наблюдения, задачи и настройки согласия — только данные вашей учётной записи.</p>
      <h2>2. Как</h2>
      <p>Обработка (распознавание речи, эмбеддинги) выполняется в контуре оператора. Внешние модели участвуют только при явном отдельном согласии и получают лишь найденные цитаты.</p>
      <h2>3. Хранение и удаление</h2>
      <p>Срок хранения задаётся пользователем. Удаление аккаунта удаляет все производные данные; физические объекты удаляются фоновым процессом.</p>
    </div>
  )
}
