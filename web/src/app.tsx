import { PageSkeleton } from './motion/Skeleton'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { AudioLines, Moon, Plus, Sun, Minimize2 } from 'lucide-react'
import {desktop, openMini, useMini} from './features/desktop/bridge'
import {CallHint} from './features/desktop/Background'
import {LockButton,useDesktopLock} from './features/desktop/Lock'
import './workspace.css'
import { fmtClock, request, v2, type NotificationItem, type Profile } from './api'
import { clearSession, loadSession, saveSession, watchSession } from './session'
import { match, navigate, usePath } from './router'
import { recorder } from './recorder'
import { Icon, type IconName } from './icons'
import { SearchModal } from './search'
import { LegalPage } from './features/entry/LegalPage'
import { AuthPage } from './features/entry/AuthPage'
import { ExamplePage } from './features/entry/ExamplePage'
import { Welcome } from './features/entry/Welcome'
import { toast } from './toast-store'
import {ReminderList, useReminders} from './features/meetings/Reminders'
const HomePage = lazy(() => import('./features/meetings/HomePage').then(m => ({ default: m.HomePage })))
const Mini = lazy(() => import('./features/desktop/Mini'))
const TasksPage = lazy(() => import('./features/meetings/TasksPage'))
const Connections = lazy(() => import('./features/meetings/Connections'))
const DayPage = lazy(() => import('./features/meetings/DayPage'))
const LifeTimeline = lazy(() => import('./features/meetings/LifeTimeline'))
const AskPage = lazy(() => import('./features/meetings/AskPage'))
const ConversationsPage = lazy(() => import('./features/meetings/ArchivePage').then(m => ({ default: m.ConversationsPage })))
const ConversationDetail = lazy(() => import('./features/meetings/DetailPage').then(m => ({ default: m.ConversationDetail })))
const UploadPage = lazy(() => import('./features/meetings/UploadPage').then(m => ({ default: m.UploadPage })))
const RecorderPage = lazy(() => import('./features/meetings/RecorderPage').then(m => ({ default: m.RecorderPage })))
const MemoryPage = lazy(() => import('./features/settings/MemoryPage').then(m => ({default:m.MemoryPage})))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then(m => ({ default: m.SettingsPage })))
const AdminPage = lazy(() => import('./features/admin').then(m => ({ default: m.AdminPage })))

// The left sidebar carries every section; it collapses to an icon rail on
// desktop (preference persisted). Upload and record stay reachable as
// functional actions (Today page, conversation archive).
const NAV: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/app', label: 'Главная', icon: 'home' },
  { to: '/app/day', label: 'Мой день', icon: 'calendar' },
  { to: '/app/conversations', label: 'Разговоры', icon: 'chat' },
  { to: '/app/tasks', label: 'Задачи', icon: 'tasks' },
  { to: '/app/timeline', label: 'Хронология', icon: 'history' },
  { to: '/app/people', label: 'Люди', icon: 'speakers' },
  { to: '/app/projects', label: 'Проекты', icon: 'archive' },
  { to: '/app/ask', label: 'Спросить OpenLife', icon: 'spark' },
  { to: '/app/favorites', label: 'Избранное', icon: 'bookmark' },
]
const recordTab = {to:'/app/record', label:'Запись', icon:'mic'} as const
const MOBILE_NAV = [NAV[0], recordTab, NAV[2], NAV[3]]
const MOBILE_SECTIONS = [
  NAV[0], NAV[1], recordTab, ...NAV.slice(2),
  {to:'/app/settings/memory', label:'Память', icon:'memory'},
  {to:'/app/settings', label:'Настройки', icon:'settings'},
] as const
export function App() {
  const [picked, setPicked] = useState<File[]>([])
  const [draft, setDraft] = useState('')
  const path = usePath()
  const startUpload = useCallback((files: File[]) => { setPicked(files); navigate('/app/upload') }, [])
  const openRecorded = useCallback((id: string) => navigate(`/app/conversations/${id}`), [])
  const [token, setToken] = useState<string>(() => loadSession()?.token ?? '')
  const {blocked,screen} = useDesktopLock(token)
  const {mini,expand} = useMini(token,blocked)
  useLayoutEffect(() => {
    if (token) document.documentElement.dataset.workspace = localStorage.getItem('openlife.theme') || 'light'
    return () => { delete document.documentElement.dataset.workspace }
  }, [token])
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileFailed, setProfileFailed] = useState(false)
  const [profileVersion, refreshProfile] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(() => localStorage.getItem('openlife.sidebar') === 'collapsed')
  const [isDesktop, setIsDesktop] = useState<boolean>(() => matchMedia('(min-width: 901px)').matches)

  // The sidebar collapse preference persists across refreshes.
  useEffect(() => { localStorage.setItem('openlife.sidebar', collapsed ? 'collapsed' : 'expanded') }, [collapsed])

  const [phone, setPhone] = useState(() => matchMedia('(max-width: 700px)').matches)
  useEffect(() => {
    const mq = matchMedia('(min-width: 901px)')
    const narrow = matchMedia('(max-width: 700px)')
    const onChange = () => {
      setNavOpen(false)
      setIsDesktop(mq.matches)
      setPhone(narrow.matches)
    }
    mq.addEventListener('change', onChange)
    narrow.addEventListener('change', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
      narrow.removeEventListener('change', onChange)
    }
  }, [])

  const enter = (value: string) => {
    saveSession(value); setToken(value)
    if (!path.startsWith('/app') && path !== '/admin') navigate('/app', true)
  }

  const leave = useCallback((expired: boolean) => {
    recorder.endSession()
    setToken('')
    setProfile(null)
    setSearchOpen(false)
    setPicked([])
    setDraft('')
    navigate('/login', true)
    if (expired) toast('Сессия истекла — войдите снова')
  }, [])

  useEffect(() => {
    if (token) return watchSession(token, leave)
  }, [token, leave])

  const logout = useCallback(() => {
    clearSession(token)
    leave(false)
    void request('/auth/logout', token, { method: 'POST', keepalive: true })
      .catch(() => toast('Вы вышли на этом устройстве — сервер не подтвердил завершение сессии'))
  }, [token, leave])

  // Profile supplies the account menu and operator navigation.
  useEffect(() => {
    setProfileFailed(false)
    if (!token || blocked) { setProfile(null); return }
    const c = new AbortController()
    void request<Profile>('/settings/profile', token, { signal: c.signal })
      .then(p => { if (!c.signal.aborted) setProfile(p) })
      .catch(() => { if (!c.signal.aborted) setProfileFailed(true) })
    return () => c.abort()
  }, [token, profileVersion, blocked])

  // Ctrl+K / Cmd+K opens global search; Esc closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyK' || e.key.toLowerCase() === 'k') && !e.repeat) {
        e.preventDefault()
        if (token && !blocked) setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [token,blocked])

  const cleanPath = path.split('?')[0]

  useEffect(() => { if (cleanPath !== '/app/upload') setPicked([]) }, [cleanPath])
  useEffect(() => { if (cleanPath !== '/app/ask') setDraft('') }, [cleanPath])

  useEffect(() => {
    if (token && cleanPath === '/app/live') navigate('/app/record', true)
    else if (token && cleanPath === '/app/devices') navigate(phone ? '/app/settings?section=account' : '/app/settings', true)
    else if (token && ['/', '/onboarding', '/login', '/register', '/forgot-password'].includes(cleanPath)) navigate('/app', true)
  }, [token, cleanPath, phone])

  useEffect(() => { setNavOpen(false) }, [cleanPath, searchOpen])
  useLayoutEffect(() => {
    window.scrollTo({top:0, behavior:'instant'})
    document.querySelector('.app-main .content')?.scrollTo({top:0, behavior:'instant'})
  }, [cleanPath])
  useEffect(() => {
    if (!navOpen) return
    if (!phone) document.querySelector<HTMLButtonElement>('.sidebar-close')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setNavOpen(false)
      if (phone) document.querySelector<HTMLButtonElement>('.mobile-more')?.focus({preventScroll:true})
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
      if (!phone) document.querySelector<HTMLButtonElement>('.topbar-menu')?.focus({preventScroll:true})
    }
  }, [navOpen, phone])

  let page: React.ReactNode
  if (blocked) return <div data-desktop-mode={mini?'mini':'main'}>{screen}</div>
  if (cleanPath === '/welcome') return <Welcome done={() => navigate(token ? '/app' : '/', true)} />
  if (cleanPath === '/example') return <ExamplePage signedIn={!!token}/>
  if (!token) {
    if (cleanPath === '/terms') page = <LegalPage kind="terms" />
    else if (cleanPath === '/privacy-policy') page = <LegalPage kind="privacy" />
    else if (cleanPath === '/contact') page = <LegalPage kind="contact" />
    else page = <AuthPage done={enter} />
    return <>{page}</>
  }

  const workspace = cleanPath !== '/app/ask' && (cleanPath.startsWith('/app') || cleanPath === '/admin' || cleanPath === '/')
  const conversationMatch = match('/app/conversations/:id', cleanPath)
  page =
    cleanPath === '/' || cleanPath === '/app' ? <HomePage key={token} name={profile?.name} onFiles={startUpload} token={token} />
    : cleanPath === '/app/conversations' ? <ConversationsPage token={token} />
    : cleanPath === '/app/tasks' ? <TasksPage token={token} />
    : cleanPath === '/app/day' ? <DayPage token={token} onDraft={setDraft} />
    : cleanPath === '/app/people' || cleanPath === '/app/projects' ? <Connections key={token+cleanPath} token={token} kind={cleanPath === '/app/people' ? 'people' : 'projects'}/>
    : cleanPath === '/app/ask' ? <AskPage key={token+path} token={token} draft={draft} voiceEnabled={!mini} />
    : cleanPath === '/app/favorites' ? <ConversationsPage key="favorites" token={token} favorites />
    : conversationMatch ? (
      <ConversationDetail key={path} token={token} id={conversationMatch.id} />
    )
    : cleanPath === '/app/upload' ? <UploadPage initialFiles={picked} token={token} />
    : cleanPath === '/app/record' ? <RecorderPage token={token} onOpenRecorded={openRecorded} />
    : cleanPath === '/app/timeline' ? <LifeTimeline token={token}/>
    : cleanPath === '/app/settings' ? <SettingsPage phone={phone} token={token} onLogout={logout} profile={profile} onProfile={setProfile}
        profileFailed={profileFailed} retryProfile={() => refreshProfile(v => v + 1)} />
    : cleanPath === '/app/settings/memory' ? <MemoryPage token={token}/>
    : cleanPath === '/admin' ? <AdminPage token={token} />
    : cleanPath === '/terms' ? <LegalPage kind="terms" />
    : cleanPath === '/privacy-policy' ? <LegalPage kind="privacy" />
    : cleanPath === '/contact' ? <LegalPage kind="contact" />
    : <NotFound />

  return (
    <>
      {desktop && profile?.id && <CallHint key={profile.id} owner={profile.id}/>}
      {mini && <Suspense fallback={null}><Mini key={token} token={token} name={profile?.name} expand={expand}/></Suspense>}
      <div inert={mini} style={mini?{display:'none'}:undefined} className={'app-shell' + (navOpen && !phone ? ' sidebar-open' : '')}>
        {!phone && <Sidebar
          path={cleanPath} profile={profile} navOpen={navOpen}
          collapsed={collapsed} isDesktop={isDesktop}
          onToggle={() => setCollapsed(v => !v)}
          onNavigate={() => setNavOpen(false)}
          onSearch={() => {setNavOpen(false); setSearchOpen(true)}}
          onLogout={() => void logout()} />}
        <div className="app-main" inert={navOpen}>
          <TopBar key={token} token={token} path={cleanPath} onSearch={() => setSearchOpen(true)} onMenu={() => setNavOpen(v => !v)} navOpen={navOpen}
            searchOpen={searchOpen}
            settingsBack={phone && cleanPath==='/app/settings' && !!new URLSearchParams(location.search).get('section')}
            account={phone ? <PhoneAccount profile={profile} path={cleanPath} onLogout={logout}/> : null}/>
          <main key={cleanPath} className={workspace ? 'content workspace-content' : 'content'} onClick={followWorkspaceLink}>
            <div className={workspace || cleanPath === '/app/ask' ? 'wide' : undefined}>
              <div key={cleanPath} className="route-view"><Suspense fallback={<PageSkeleton path={cleanPath}/>}>{page}</Suspense></div>
            </div>
          </main>
        </div>
      </div>
      {!mini && phone && <MobileNav path={cleanPath} open={navOpen} setOpen={setNavOpen}/>}
      <SearchModal token={token} open={!mini && searchOpen} onClose={() => setSearchOpen(false)} />
      {!mini && cleanPath === '/app' && profile?.onboarding === 0 && <Welcome token={token} done={() => {
        setProfile(p => p && {...p, onboarding: 4})
      }}/>}
    </>
  )
}

// A document reload would stop the microphone and discard in-memory drafts.
function followWorkspaceLink(e:React.MouseEvent<HTMLElement>) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const link = (e.target as Element).closest<HTMLAnchorElement>('a[href]')
  if (!link || link.target || link.hasAttribute('download') || link.hash ||
      link.origin !== location.origin || !/^\/app(?:\/|$)/.test(link.pathname)) return
  e.preventDefault()
  navigate(link.pathname + link.search)
}

function NotFound() {
  return (
    <div className="empty" style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: '2rem' }}>404</h1>
      <p>Такой страницы нет</p>
      <div className="line-actions"><button className="solid" onClick={() => navigate('/app')}>К «Главная»</button></div>
    </div>
  )
}

function RecordingReturn() {
  const [snap, setSnap] = useState(recorder.snapshot)
  useEffect(() => recorder.subscribe(setSnap), [])
  if (snap.state !== 'recording' && snap.state !== 'paused') return null
  const paused = snap.state === 'paused'
  return <button className="rec-bar recording-return" onClick={()=>navigate('/app/record')}
    aria-label={paused ? 'Пауза · Вернуться к записи' : 'Запись идёт · Вернуться к записи'}>
    <span className={paused ? 'rec-dot paused' : 'rec-dot'}/>
    <span>{paused ? 'Пауза' : 'Запись'}</span> {fmtClock(snap.seconds)}
  </button>
}

function TopBar({ token, path, onSearch, onMenu, navOpen, account, settingsBack, searchOpen }: {
  searchOpen: boolean
  account: React.ReactNode
  settingsBack: boolean
  token: string
  path: string
  onSearch: () => void; onMenu: () => void
  navOpen: boolean
}) {
  const [notifs, setNotifs] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [bellOpen, setBellOpen] = useState(false)
  const bell = useRef<HTMLButtonElement>(null)
  useEffect(()=>setBellOpen(false), [path, searchOpen, navOpen])
  const reminders = useReminders(token,bellOpen)
  const badge = unread + reminders.rows.length
  useEffect(() => {
    if (!bellOpen) return
    const close = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-pop]')) setBellOpen(false)
    }
    document.addEventListener('pointerdown', close)
    const escape = (e:KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setBellOpen(false)
      bell.current?.focus({preventScroll:true})
    }
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [bellOpen])

  // Notifications: poll while the app is open, refetch on focus.
  useEffect(() => {
    const c = new AbortController()
    let loading = false
    async function load() {
      if (document.hidden || loading) return
      loading = true
      try {
        const d = await v2<{ items: NotificationItem[]; unread: number }>(token, '/notifications?limit=30', {signal: c.signal})
        if (!c.signal.aborted) { setNotifs(d.items); setUnread(d.unread) }
      } catch { /* offline */ } finally { loading = false }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => { c.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener('focus', load) }
  }, [token])

  async function markAllRead() {
    try { await v2(token, '/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) }
    catch { toast('Не удалось отметить уведомления прочитанными', {kind: 'error'}); return }
    setNotifs(rows => rows.map(r => ({ ...r, read: true })))
    setUnread(0)
  }

  const notifText = (n: NotificationItem) => {
    if (n.kind === 'conversation.ready') return 'Разговор обработан'
    if (n.kind === 'conversation.failed') return 'Не удалось обработать разговор'
    if (n.kind === 'tasks.proposed') return `Предложено задач: ${String(n.payload?.count ?? n.payload?.tasks_proposed ?? '')}`
    if (n.kind === 'calendar.upcoming') return 'Скоро встреча · Открыть календарь'
    return n.kind
  }

  return (
    <header className="topbar">
      <div className="topbar-grid">
        <div className="topbar-left">
          {!account && <button className="icon-btn topbar-menu" onClick={onMenu} aria-label="Меню разделов" aria-expanded={navOpen} aria-controls="app-sidebar">
            <Icon name="menu" size={20} />
          </button>}
          {path !== '/app/record' && <RecordingReturn/>}
          {settingsBack ? <button className="settings-back" onClick={()=>{
            if (history.state?.fromSettings) history.back()
            else navigate('/app/settings',true)
          }}>
            <Icon name="left" size={19}/> Настройки
          </button> : <div className="topbar-title">
            <span className="topbar-h1">{sectionTitle(path)}</span>
            <span className="topbar-date">{new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })}</span>
          </div>}
        </div>
        <div className="topbar-right">
          {desktop && <LockButton/>}
          {desktop && <button className="icon-btn" onClick={openMini} aria-label="Mini OpenLife" title="Mini OpenLife"><Minimize2 size={18}/></button>}
          {path !== '/app' && path !== '/app/ask' && path !== '/app/favorites' && path !== '/app/upload' && path !== '/app/record' && !path.startsWith('/app/conversations') && !path.startsWith('/app/settings') && <button className="solid add-new" aria-label="Прикрепить файл" onClick={() => navigate('/app/upload')}>
            <Icon name="upload" size={15} />
            <span className="add-new-label">Прикрепить файл</span>
          </button>}
          <button className="icon-btn" onClick={onSearch} aria-label="Поиск (Ctrl+K)" title={`Поиск (${shortcut})`}>
            <Icon name="search" size={19} />
          </button>
          <div data-pop style={{ position: 'relative' }}>
            <button className="icon-btn" aria-expanded={bellOpen} aria-label={`Уведомления${unread ? `, непрочитанных: ${unread}` : ''}${reminders.rows.length ? `, напоминаний: ${reminders.rows.length}` : ''}`}
              ref={bell} onClick={() => setBellOpen(v => !v)}>
              <Icon name="bell" size={19} />
              {badge > 0 && <span key={Math.min(badge,10)} className="dot-badge">{badge > 9 ? '9+' : badge}</span>}
            </button>
            {bellOpen && (
              <motion.div layoutScroll className="popover right bell-panel" role="menu" aria-label="Уведомления">
                <ReminderList state={reminders} close={()=>setBellOpen(false)}/>
                <motion.div layout="position" layoutDependency={reminders.rows.length} transition={{duration:.2, ease:'easeOut'}}>
                  {!!notifs.length && <header>УВЕДОМЛЕНИЯ</header>}
                  {!notifs.length && !reminders.rows.length && <p className="muted" style={{ padding: '.6rem .7rem', fontSize: '.88rem' }}>Пока пусто</p>}
                  {notifs.map(n => (
                    <button key={n.id} role="menuitem" className={'pop-item notif-item' + (n.read ? ' read' : '')} onClick={() => { markAllRead(); setBellOpen(false); if(n.kind==='calendar.upcoming') navigate('/app/day?calendar=1') }}>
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
                </motion.div>
              </motion.div>
            )}
          </div>
          {account}
        </div>
      </div>
    </header>
  )
}

// Left sidebar: brand, search, every section and the account at the bottom.
// Desktop: collapsible into an icon rail (toggle next to the brand).
// Mobile: slide-in drawer opened from the top bar.
const shortcut = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'

function Sidebar({ path, profile, collapsed, isDesktop, navOpen, onToggle, onNavigate, onSearch, onLogout }: {
  path: string; profile: Profile | null
  collapsed: boolean; isDesktop: boolean; navOpen: boolean
  onToggle: () => void; onNavigate: () => void
  onSearch: () => void; onLogout: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    if (!menuOpen) return
    const close = () => setMenuOpen(false)
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [menuOpen])
  const active = (to: string) => (to === '/app' ? path === '/app' : path.startsWith(to))
  const go = (to: string) => (e: React.MouseEvent) => { e.preventDefault(); navigate(to); onNavigate() }

  // Close the account popover on outside click.
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-pop]')) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])

  const displayName = profile?.name?.trim() || profile?.email || 'Пользователь'
  const initial = displayName.trim().slice(0, 1).toUpperCase()

  return (
    <aside id="app-sidebar" className="sidebar" inert={!isDesktop && !navOpen} {...(isDesktop && collapsed ? { 'data-collapsed': '' } : {})}>
      <div className="sidebar-head">
        {/* In the rail the logo itself is the expand button; expanded it
            navigates home. The toggle chevron stays beside it only when open. */}
        <button className={'sidebar-brand' + (isDesktop && collapsed ? ' is-rail' : '')}
          onClick={isDesktop && collapsed ? onToggle : () => { navigate('/app'); onNavigate() }}
          aria-label={isDesktop && collapsed ? 'Развернуть меню' : 'OpenLife, «Главная»'}
          title={isDesktop && collapsed ? 'Развернуть меню' : 'Главная'}>
          <span className="brand-mark" aria-hidden="true">
            <AudioLines size={22} />
          </span>
          <span className="brand-word" aria-hidden="true">OpenLife</span>
        </button>
        <div className="sidebar-head-actions">
          <button className="icon-btn sidebar-toggle" onClick={onToggle}
            aria-label="Свернуть меню" aria-expanded={!collapsed}
            title="Свернуть меню">
            <Icon name="panel" size={18} />
          </button>
          <button className="icon-btn sidebar-close" onClick={onNavigate} aria-label="Закрыть меню">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <button className="sidebar-search" onClick={onSearch} aria-label="Поиск (Ctrl+K)" title={`Поиск (${shortcut})`}>
        <Icon name="search" size={16} />
        <span className="sidebar-search-label">Поиск…</span>
        <span className="search-kbd">{shortcut}</span>
      </button>
      <div className="sidebar-label">Разделы</div>
      <nav className="sidebar-nav" aria-label="Разделы">
        {NAV.map(item => {
          const isActive = active(item.to)
          return (
            <a key={item.to} href={item.to} className="side-item" title={item.label}
              aria-current={isActive ? 'page' : undefined} onClick={go(item.to)}>
              {isActive && (
                <motion.div className="side-active-pill" layoutId="nav-pill" initial={false}
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
              )}
              <Icon name={item.icon} size={18} /><span>{item.label}</span>
            </a>
          )
        })}
      </nav>
      <div className="sidebar-foot">
        <div className="sidebar-sep" aria-hidden />
        <div data-pop className="sidebar-user">
          <button className="su-btn" aria-label="Меню аккаунта" aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={() => { if (isDesktop && collapsed) onToggle(); setMenuOpen(v => !v) }}>
            <span className="su-avatar">{initial}</span>
            <span className="su-text">
              <span className="su-name">{displayName}</span>
              {profile?.name?.trim() && profile?.email && <span className="su-sub">{profile.email}</span>}
            </span>
            <Icon name="down" size={16} className={'su-chev' + (menuOpen ? ' open' : '')} />
          </button>
        {menuOpen && (
          <div data-pop className="popover account-menu" role="menu" aria-label="Меню аккаунта">
            <p className="pop-meta" style={{ padding: '.5rem .7rem .2rem' }}>{profile?.email || displayName}</p>
            <AccountActions profile={profile} close={()=>setMenuOpen(false)} onNavigate={onNavigate} onLogout={onLogout}/>
          </div>
        )}
        </div>
      </div>
    </aside>
  )
}

function MobileNav({path,open,setOpen}: {path:string; open:boolean; setOpen:(open:boolean)=>void}) {
  const active = path.startsWith('/app/conversations/') ? '/app/conversations'
    : path === '/app/upload' ? '/app/record' : path
  const index = MOBILE_NAV.findIndex(tab=>tab.to===active)
  const go = (to:string) => (e:React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setOpen(false)
    navigate(to)
  }
  return <>
    <div className="mobile-shade" aria-hidden="true" data-open={open} onClick={()=>setOpen(false)}/>
    <nav className="mobile-nav" aria-label="Быстрая навигация" data-open={open} data-secondary={index < 0}>
      <div className="mobile-panel">
        <div className="mobile-tabs" inert={open}>
          {index >= 0 && <span className="mobile-active-pill" aria-hidden="true"
            style={{transform:`translateX(${index * 100}%)`}}/>}
          {MOBILE_NAV.map(({to,label,icon})=>
            <a key={to} href={to} aria-label={label} title={label} aria-current={active===to?'page':undefined} onClick={go(to)}>
              <Icon name={icon} size={24}/>
            </a>)}
        </div>
        <div className="mobile-sections" id="mobile-sections" inert={!open}>
          {MOBILE_SECTIONS.map(({to,label,icon})=>
            <a key={to} href={to} aria-current={active===to?'page':undefined} onClick={go(to)} aria-label={label}>
              <Icon name={icon} size={21}/>{to==='/app/ask'?'Спросить':label}
            </a>)}
        </div>
      </div>
      <button className="mobile-more" aria-label={open?'Закрыть разделы':'Все разделы'}
        aria-description={index < 0 ? sectionTitle(path) : undefined}
        aria-expanded={open} aria-controls="mobile-sections" onClick={()=>setOpen(!open)}>
        <Plus size={26} aria-hidden="true"/>
      </button>
    </nav>
  </>
}

function PhoneAccount({profile,path,onLogout}: {profile:Profile|null; path:string; onLogout:()=>void}) {
  const sheet = useRef<HTMLDialogElement>(null)
  const name = profile?.name?.trim() || profile?.email || 'Пользователь'
  const close = () => sheet.current?.close()
  useEffect(() => { sheet.current?.close() }, [path])
  return <>
    <button className="phone-avatar" aria-label="Меню аккаунта" aria-haspopup="dialog" onClick={()=>sheet.current?.showModal()}>
      <span className="su-avatar">{name[0].toUpperCase()}</span>
    </button>
    <dialog ref={sheet} className="popover phone-sheet" aria-label="Аккаунт"
      onClick={e=>{ if(e.target === e.currentTarget) close() }}>
      <div>
        <div className="phone-sheet-head"><strong>{name}</strong>
          <button className="icon-btn" aria-label="Закрыть меню" onClick={close}><Icon name="close" size={18}/></button>
        </div>
        <div className="pop-sep"/>
        <div role="menu" aria-label="Меню аккаунта">
          <AccountActions profile={profile} close={close} onLogout={onLogout}/>
        </div>
      </div>
    </dialog>
  </>
}

function AccountActions({profile,close,onNavigate,onLogout}: {
  profile:Profile|null; close:()=>void; onNavigate?:()=>void; onLogout:()=>void
}) {
  function go(path:string) {
    close()
    navigate(path)
    onNavigate?.()
  }
  return <>
    {profile?.is_admin && <button role="menuitem" className="pop-item" onClick={() => go('/admin')}>
      <Icon name="panel" size={17} /> Администрирование
    </button>}
    <button role="menuitem" className="pop-item" onClick={() => go('/app/settings/memory')}>
      <Icon name="memory" size={17} /> Персональная память
    </button>
    <button role="menuitem" className="pop-item" onClick={() => go('/app/settings')}>
      <Icon name="user" size={17} /> Профиль и настройки
    </button>
    <button role="menuitem" className="pop-item" onClick={() => {
      const theme = document.documentElement.dataset.workspace === 'dark' ? 'light' : 'dark'
      document.documentElement.dataset.workspace = theme
      localStorage.setItem('openlife.theme', theme)
      close()
    }}>
      {document.documentElement.dataset.workspace === 'dark' ? <><Sun size={17}/> Светлая тема</> : <><Moon size={17}/> Тёмная тема</>}
    </button>
    <div className="pop-sep" />
    <button role="menuitem" className="pop-item" onClick={() => { close(); onLogout() }}>
      <Icon name="close" size={17} /> Выйти
    </button>
  </>
}

// Section context shown in the compact header (name + date on the left).
function sectionTitle(path: string): string {
  if (path === '/app/people') return 'Люди'
  if (path === '/app/projects') return 'Проекты'
  if (path === '/app') return 'Главная'
  if (path.startsWith('/app/conversations')) return 'Разговоры'
  if (path === '/app/favorites') return 'Избранное'
  if (path === '/app/tasks') return 'Задачи'
  if (path === '/app/day') return 'Мой день'
  if (path === '/app/ask') return 'Спросить OpenLife'
  if (path === '/app/record') return 'Запись разговора'
  if (path === '/app/timeline') return 'Хронология'
  if (path === '/app/settings/memory') return 'Персональная память'
  if (path.startsWith('/app/upload')) return 'Загрузка'
  if (path.startsWith('/app/settings')) return 'Настройки'
  if (path.startsWith('/admin')) return 'Админ'
  return 'OpenLife'
}
