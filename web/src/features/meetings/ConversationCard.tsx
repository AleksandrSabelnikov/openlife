import {useState} from 'react'
import {AudioLines, Clock3, Users, ListChecks} from 'lucide-react'
import {fmtRelDate, v2, type Conversation} from '../../api'
import {toast} from '../../toast-store'
import {Icon} from '../../icons'
import {navigate} from '../../router'
import {stageName} from '../../activity'

export function fmtDurH(sec: number): string {
    const s = Math.round(sec)
    if (s < 60) return `${s} сек`
    const m = Math.round(s / 60)
    if (m < 60) return `${m} мин`
    const h = Math.floor(m / 60)
    const rm = m % 60
    return rm ? `${h} ч ${rm} мин` : `${h} ч`
}

export function ConversationCard({c, token, onBookmark}: {
    c: Conversation; token: string; onBookmark: (bookmarked: boolean) => void
}) {
    const [saving, setSaving] = useState(false)
    async function toggle() {
        setSaving(true)
        try {
            await v2(token, `/conversations/${c.id}/bookmark`, {method: c.bookmarked ? 'DELETE' : 'POST'})
            onBookmark(!c.bookmarked)
            toast(c.bookmarked ? 'Удалено из избранного' : 'Добавлено в избранное')
        } catch {
            toast('Не удалось обновить избранное', {kind:'error'})
        } finally {
            setSaving(false)
        }
    }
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
        <div className="conv-card">
            <span className="conv-symbol" aria-hidden="true"><AudioLines size={21}/></span>
            <div className="conv-main">
                <a className="conv-title" href={url} onClick={e => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                    e.preventDefault();
                    navigate(url)
                }}>{c.title}</a>
                <span className="conv-meta">
          <span>{fmtRelDate(c.recorded_at)}</span>
                    {c.duration_seconds ? <span><Clock3 size={13}/>{fmtDurH(c.duration_seconds)}</span> : null}
                    {c.speakers ? <span aria-label={`Спикеров: ${c.speakers}`}><Users size={13}/>{c.speakers}</span> : null}
                    {c.tasks ? <span aria-label={`Задач: ${c.tasks}`}><ListChecks size={14}/>{c.tasks}</span> : null}
        </span>
            </div>
            <div className="conv-side">
        <span className={`status-badge ${state[c.status] ?? 'processing'}`}>
          {c.phase ? stageName[c.phase] ?? 'Обработка' : ({
              ready: 'Готово',
              failed: 'Ошибка обработки',
              upload_failed: 'Ошибка загрузки',
              cancelled: 'Остановлено',
              queued: 'В очереди',
              uploading: 'Загружается'
          } as Record<string, string>)[c.status] ?? 'Обработка'}
        </span>
                {c.status === 'ready' && (
                    <span className="conv-quick">
            <button className="icon-btn" aria-label="Расшифровка" title="Расшифровка и аудио"
                    onClick={() => navigate(`${url}?tab=transcript`)}><Icon name="play" size={14}/></button>
            <button className="icon-btn" aria-label="Протокол" title="Протокол"
                    onClick={() => navigate(`${url}?tab=minutes`)}><Icon name="memory" size={14}/></button>
            <button className="icon-btn" aria-label="Задачи" title="Задачи"
                    onClick={() => navigate(`${url}?tab=tasks`)}><Icon name="tasks" size={14}/></button>
          </span>
                )}
                {c.status === 'ready' && <button className="icon-btn conv-bookmark" aria-pressed={c.bookmarked}
                    aria-label={`${c.bookmarked ? 'Убрать из избранного' : 'В избранное'}: ${c.title}`}
                    title={c.bookmarked ? 'Убрать из избранного' : 'В избранное'} disabled={saving} onClick={toggle}>
                    <Icon name={c.bookmarked ? 'bookmark-filled' : 'bookmark'} size={18}/>
                </button>}
            </div>
        </div>
    )
}
