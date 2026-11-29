import { OpMark } from '../brand'
import { navigate } from '../router'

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
          <OpMark size={56} />
          <div className="line-actions">
            <button className="solid" onClick={() => navigate(loggedIn ? '/app' : '/register')}>
              {loggedIn ? 'Перейти в приложение' : 'Создать аккаунт'}
            </button>
            <button className="ghost" onClick={() => navigate('/login')}>У меня есть аккаунт</button>
          </div>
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
