import { useEffect, useState } from 'react'
import { v2, type Conversation } from '../api'
import { navigate } from '../router'
import { Icon } from '../icons'
import { ConversationCard } from './today'

export function ConversationsPage({ token }: { token: string }) {
  const [rows, setRows] = useState<Conversation[]>()
  const [bookmarks, setBookmarks] = useState<Conversation[]>()
  const [onlyBookmarked, setOnlyBookmarked] = useState(false)
  const [err, setErr] = useState('')
  const [ver, refresh] = useState(0)

  useEffect(() => {
    const c = new AbortController()
    setErr('')
    void v2<Conversation[]>(token, '/conversations?limit=100', { signal: c.signal })
      .then(setRows).catch(() => { if (!c.signal.aborted) setErr('Не удалось открыть разговоры.') })
    void v2<Conversation[]>(token, '/bookmarks', { signal: c.signal })
      .then(setBookmarks).catch(() => {})
    return () => c.abort()
  }, [token, ver])

  const shown = onlyBookmarked ? (bookmarks ?? []) : (rows ?? [])
  return (
    <>
      <div className="page-intro">
        <span className="kicker">АРХИВ</span>
        <h1>Разговоры<span className="dot">.</span></h1>
        <p className="muted">Все ваши записи с протоколами, расшифровками и задачами.</p>
        <div className="line-actions">
          <button className={onlyBookmarked ? 'solid' : 'ghost'} onClick={() => setOnlyBookmarked(v => !v)}>
            <Icon name={onlyBookmarked ? 'bookmark-filled' : 'bookmark'} size={16} />
            Закладки {bookmarks?.length ? `· ${bookmarks.length}` : ''}
          </button>
          <button className="solid" onClick={() => navigate('/app/record')}><Icon name="mic" size={16} /> Новый разговор</button>
        </div>
      </div>
      {err && <p role="alert" className="error">{err} <button onClick={() => refresh(n => n + 1)}>Повторить</button></p>}
      <div className="timeline">
        {!shown && <p className="muted">Загружаем список…</p>}
        {shown?.length === 0 && (
          <div className="empty">
            <Icon name="chat" size={28} />
            <h3>{onlyBookmarked ? 'Закладок пока нет' : 'Разговоров пока нет'}</h3>
            <p>{onlyBookmarked ? 'Пометьте важные разговоры закладкой — они соберутся здесь.' : 'Запишите первый разговор или загрузите аудиофайл.'}</p>
            <div className="line-actions">
              <button className="solid" onClick={() => navigate('/app/record')}>Записать</button>
              <button className="ghost" onClick={() => navigate('/app/upload')}>Загрузить файл</button>
            </div>
          </div>
        )}
        {shown?.map(c => <ConversationCard key={c.id} c={c} />)}
      </div>
    </>
  )
}
