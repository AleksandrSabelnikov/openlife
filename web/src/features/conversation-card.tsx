import {fmtRelDate, type Conversation} from '../api'
import {Icon} from '../icons'
import {navigate} from '../router'
import {stageName} from '../activity'

export function fmtDurH(sec: number): string {
    const s = Math.round(sec)
    if (s < 60) return `${s} сек`
    const m = Math.round(s / 60)
    if (m < 60) return `${m} мин`
    const h = Math.floor(m / 60)
    const rm = m % 60
    return rm ? `${h} ч ${rm} мин` : `${h} ч`
}

export function ConversationCard({c, tone = 'light'}: { c: Conversation; tone?: 'light' | 'inverted' }) {
    const state: Record<string, string> = {
        ready: 'ready',
        queued: !c.phase || c.phase === 'queued' ? 'queued' : 'processing',
        uploading: 'processing',
        cancelled: 'stopped',
        failed: 'failed',
        upload_failed: 'failed'
    }
    const url = `/app/conversations/${c.id}`
    return (
        <div className={`conv-card${tone === 'inverted' ? ' inverted' : ''}`} onClick={() => navigate(url)}>
            <div className="conv-main">
                <a className="conv-title" href={url} onClick={e => {
                    e.preventDefault();
                    navigate(url)
                }}>{c.title}</a>
                <span className="conv-meta">
          <span>{fmtRelDate(c.recorded_at)}</span>
                    {c.duration_seconds ? <span>{fmtDurH(c.duration_seconds)}</span> : null}
                    {c.speakers ? <span>{c.speakers} спик.</span> : null}
                    {c.tasks ? <span>{c.tasks} задач</span> : null}
        </span>
            </div>
            <div className="conv-side">
        <span className={`status-badge ${state[c.status] ?? 'processing'}`}>
          {c.phase ? stageName[c.phase] ?? 'Обработка' : ({
              ready: 'Готов',
              failed: 'Ошибка обработки',
              upload_failed: 'Ошибка загрузки',
              cancelled: 'Остановлено',
              queued: 'В очереди',
              uploading: 'Загружается'
          } as Record<string, string>)[c.status] ?? 'Обработка'}
        </span>
                {c.status === 'ready' && (
                    <span className="conv-quick" onClick={e => e.stopPropagation()}>
            <button className="icon-btn" aria-label="Прослушать" title="Прослушать"
                    onClick={() => navigate(`${url}?tab=transcript`)}><Icon name="play" size={14}/></button>
            <button className="icon-btn" aria-label="Протокол" title="Протокол"
                    onClick={() => navigate(`${url}?tab=minutes`)}><Icon name="memory" size={14}/></button>
            <button className="icon-btn" aria-label="Задачи" title="Задачи"
                    onClick={() => navigate(`${url}?tab=tasks`)}><Icon name="tasks" size={14}/></button>
          </span>
                )}
                {c.bookmarked && <Icon name="bookmark-filled" size={16}/>}
            </div>
        </div>
    )
}
