import { useCallback, useEffect, useState } from 'react'
import { request, v2, type NotificationItem, type Profile } from './api'
import { applyTheme, clearSession, loadSession, loadTheme, saveSession } from './session'
import { match, navigate, usePath } from './router'
import { OpMark, Wordmark } from './brand'
import { Icon } from './icons'
import { recorder } from './recorder'
import { SearchModal } from './search'
import { Landing, LegalPage } from './features/site'
import { ForgotPasswordPage, LoginPage, OnboardingPage, RegisterPage, ResetPasswordPage } from './features/auth'
import { TodayPage } from './features/today'
import { ConversationsPage } from './features/conversations'
import { ConversationDetail } from './features/detail'
import { UploadPage } from './features/upload'
import { RecorderPage } from './features/record'
import { MemoryPage } from './features/memory'
import { TasksPage } from './features/tasks'
import { AiPage } from './features/ai'
import { SettingsPage } from './features/settings'
import { AdminPage } from './features/admin'

const NAV = [
  { to: '/app', label: 'Сегодня' },
  { to: '/app/conversations', label: 'Разговоры' },
  { to: '/app/upload', label: 'Загрузка' },
  { to: '/app/record', label: 'Запись' },
  { to: '/app/memory', label: 'Память' },
  { to: '/app/tasks', label: 'Задачи' },
  { to: '/app/ai', label: 'Диалоги' },
  { to: '/app/settings', label: 'Настройки' },
]

export function App() {
  const path = usePath()
  const [token, setToken] = useState<string>(() => loadSession()?.token ?? '')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileVer, setProfileVer] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)

  useEffect(() => { applyTheme(loadTheme()) }, [])

  // Login events from the auth screens persist the token across refreshes.
  useEffect(() => {
    const onLogin = (e: Event) => {
      const t = (e as CustomEvent).detail as string
      saveSession(t); setToken(t)
    }
    window.addEventListener('openlife:login', onLogin)
    return () => window.removeEventListener('openlife:login', onLogin)
  }, [])

  const logout = useCallback(async () => {
    try { await request('/auth/logout', token, { method: 'POST' }) } catch { /* token is dropped anyway */ }
    clearSession(); setToken(''); setProfile(null); navigate('/')
  }, [token])

  // Profile drives the onboarding redirect and the admin link.
  useEffect(() => {
    if (!token) { setProfile(null); return }
    const c = new AbortController()
    void request<Profile>('/settings/profile', token, { signal: c.signal })
      .then(p => { if (!c.signal.aborted) setProfile(p) })
      .catch(() => { if (!c.signal.aborted) setProfile({ name: null, email: '', is_admin: false, onboarding: 4, email_verified: false }) })
    return () => c.abort()
  }, [token, profileVer])

  const onboardingDone = useCallback(() => {
    setProfile(p => (p ? { ...p, onboarding: 4 } : p))
    setProfileVer(n => n + 1)
  }, [])

  // Ctrl+K / Cmd+K opens global search; Esc closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (token) setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [token])

  // New users walk the four onboarding steps before the app.
  useEffect(() => {
    if (!token || !profile) return
    if (profile.onboarding >= 4) return
    if (path.startsWith('/onboarding')) return
    if (!path.startsWith('/app') && path !== '/admin') return
    navigate('/onboarding', true)
  }, [token, profile, path])

  const cleanPath = path.split('?')[0]
  const resetToken = new URLSearchParams(path.split('?')[1] ?? '').get('token')

  let page: React.ReactNode
  if (!token) {
    page =
      cleanPath === '/' ? <Landing />
      : cleanPath === '/login' ? <LoginPage />
      : cleanPath === '/register' ? <RegisterPage />
      : cleanPath === '/forgot-password' ? <ForgotPasswordPage />
      : cleanPath === '/reset-password' ? <ResetPasswordPage tokenFromUrl={resetToken} />
      : cleanPath === '/terms' ? <LegalPage kind="terms" />
      : cleanPath === '/privacy-policy' ? <LegalPage kind="privacy" />
      : cleanPath === '/contact' ? <LegalPage kind="contact" />
      : <Landing loggedIn={false} />
    return <>{page}</>
  }

  const wide = cleanPath.startsWith('/app/conversations/') || cleanPath.startsWith('/app/upload')
  page =
    cleanPath === '/' ? <Landing loggedIn />
    : cleanPath === '/onboarding' ? <OnboardingPage token={token} onComplete={onboardingDone} />
    : cleanPath === '/app' ? <TodayPage token={token} />
    : cleanPath === '/app/conversations' ? <ConversationsPage token={token} />
    : match('/app/conversations/:id', cleanPath) ? (
      <ConversationDetail key={match('/app/conversations/:id', cleanPath)!.id} token={token} id={match('/app/conversations/:id', cleanPath)!.id} />
    )
    : cleanPath === '/app/upload' ? <UploadPage token={token} onLogout={() => void logout()} />
    : cleanPath === '/app/record' ? <RecorderPage token={token} onOpenRecorded={id => navigate(`/app/conversations/${id}`)} />
    : cleanPath === '/app/memory' ? <MemoryPage token={token} />
    : cleanPath === '/app/tasks' ? <TasksPage token={token} />
    : cleanPath === '/app/ai' ? <AiPage token={token} />
    : cleanPath === '/app/settings' ? <SettingsPage token={token} onLogout={() => void logout()} onProfile={setProfile} />
    : cleanPath === '/admin' ? <AdminPage token={token} />
    : cleanPath === '/terms' ? <LegalPage kind="terms" />
    : cleanPath === '/privacy-policy' ? <LegalPage kind="privacy" />
    : cleanPath === '/contact' ? <LegalPage kind="contact" />
    : <NotFound />

  return (
    <>
      <div className="app-shell">
        <TopBar token={token} profile={profile} path={cleanPath}
          onSearch={() => setSearchOpen(true)} onLogout={() => void logout()} />
        <main className="content">
          <div className={wide ? 'wide' : undefined}>{page}</div>
        </main>
      </div>
      <SearchModal token={token} open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  )
}

function NotFound() {
  return (
    <div className="empty" style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: '2rem' }}>404</h1>
      <p>Такой страницы нет.</p>
      <div className="line-actions"><button className="solid" onClick={() => navigate('/app')}>К «Сегодня»</button></div>
    </div>
  )
}

function TopBar({ token, profile, path, onSearch, onLogout }: {
  token: string; profile: Profile | null; path: string
  onSearch: () => void; onLogout: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifs, setNotifs] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [bellOpen, setBellOpen] = useState(false)
  const [rec, setRec] = useState(recorder.snapshot)

  useEffect(() => recorder.subscribe(setRec), [])

  useEffect(() => {
    if (!menuOpen && !bellOpen) return
    const close = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-pop]')) { setMenuOpen(false); setBellOpen(false) }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen, bellOpen])

  // Notifications: poll while the app is open, refetch on focus.
  useEffect(() => {
    const c = new AbortController()
    async function load() {
      try {
        const d = await v2<{ items: NotificationItem[]; unread: number }>(token, '/notifications?limit=30')
        setNotifs(d.items); setUnread(d.unread)
      } catch { /* offline or 404 */ }
    }
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, 30000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => { c.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener('focus', load) }
  }, [token])

  async function markAllRead() {
    try { await v2(token, '/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) }
    catch { /* best effort */ }
    setNotifs(rows => rows.map(r => ({ ...r, read: true })))
    setUnread(0)
  }

  const notifText = (n: NotificationItem) => {
    if (n.kind === 'conversation.ready') return 'Разговор обработан'
    if (n.kind === 'conversation.failed') return 'Разработка не удалась'
    if (n.kind === 'tasks.proposed') return `Предложено задач: ${String(n.payload?.count ?? n.payload?.tasks_proposed ?? '')}`
    return n.kind
  }

  const active = (to: string) => (to === '/app' ? path === '/app' : path.startsWith(to))

  return (
    <header className="topbar">
      <div className="topbar-grid">
        <div className="topbar-left">
          <button className="icon-btn" style={{ width: 'auto', padding: '0 .8rem', gap: '.5rem' }} onClick={onSearch} aria-label="Поиск (Ctrl+K)">
            <Icon name="search" size={16} />
            <span className="search-kbd" style={{ display: 'none' }}>Ctrl K</span>
          </button>
        </div>
        <button className="topbar-logo" onClick={() => navigate('/app')} aria-label="OpenLife, «Сегодня»">
          <OpMark size={26} /><Wordmark />
        </button>
        <div className="topbar-right">
          {rec.state !== 'idle' && (
            <button className="rec-pill" onClick={() => navigate('/app/record')} aria-label="Идёт запись, открыть">
              <span className={'rec-dot' + (rec.state === 'paused' ? ' paused' : '')} />
              {rec.state === 'uploading' ? `Передача${rec.progress != null ? ` ${rec.progress}%` : ''}` : fmtTimer(rec.seconds)}
            </button>
          )}
          <div data-pop style={{ position: 'relative' }}>
            <button className="icon-btn" aria-label={`Уведомления${unread ? `, непрочитанных: ${unread}` : ''}`}
              onClick={() => { setBellOpen(v => !v); setMenuOpen(false) }}>
              <Icon name="bell" size={19} />
              {unread > 0 && <span className="dot-badge">{unread > 9 ? '9+' : unread}</span>}
            </button>
            {bellOpen && (
              <div className="popover right" role="menu" aria-label="Уведомления">
                <header>УВЕДОМЛЕНИЯ</header>
                {notifs.length === 0 && <p className="muted" style={{ padding: '.6rem .7rem', fontSize: '.88rem' }}>Пока пусто.</p>}
                {notifs.map(n => (
                  <button key={n.id} role="menuitem" className={'pop-item notif-item' + (n.read ? ' read' : '')} onClick={() => { markAllRead(); setBellOpen(false) }}>
                    <span className="notif-dot" />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block' }}>{notifText(n)}</span>
                      <span className="pop-meta">{new Date(n.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                    </span>
                  </button>
                ))}
                {!notifs.every(n => n.read) && (
                  <><div className="pop-sep" /><button role="menuitem" className="pop-item" onClick={() => void markAllRead()}>Прочитать все</button></>
                )}
              </div>
            )}
          </div>
          <div data-pop style={{ position: 'relative' }}>
            <button className="avatar-btn" aria-label="Меню аккаунта" aria-expanded={menuOpen}
              onClick={() => { setMenuOpen(v => !v); setBellOpen(false) }}>
              {(profile?.name ?? profile?.email ?? '?').trim().slice(0, 1).toUpperCase()}
            </button>
            {menuOpen && (
              <div className="popover right" role="menu" aria-label="Меню аккаунта">
                <p className="pop-meta" style={{ padding: '.5rem .7rem .2rem' }}>{profile?.email}</p>
                <button role="menuitem" className="pop-item" onClick={() => { navigate('/app/settings'); setMenuOpen(false) }}>
                  <Icon name="user" size={17} /> Профиль и настройки
                </button>
                {profile?.is_admin && (
                  <button role="menuitem" className="pop-item" onClick={() => { navigate('/admin'); setMenuOpen(false) }}>
                    <Icon name="admin" size={17} /> Админ
                  </button>
                )}
                <div className="pop-sep" />
                <button role="menuitem" className="pop-item" onClick={() => { setMenuOpen(false); onLogout() }}>
                  <Icon name="close" size={17} /> Выйти
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <nav className="nav-row" aria-label="Разделы">
        {NAV.map(item => (
          <a key={item.to} href={item.to} aria-current={active(item.to) ? 'page' : undefined}
            onClick={e => { e.preventDefault(); navigate(item.to) }}>
            {item.label}
          </a>
        ))}
      </nav>
    </header>
  )
}

function fmtTimer(v: number) {
  const m = Math.floor(v / 60), s = v % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
