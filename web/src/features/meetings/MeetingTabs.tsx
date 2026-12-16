import {Icon} from '../../icons'
import {Selection} from '../../motion/Selection'

const tabs = [
    ['minutes', 'memory', 'Протокол', 'Протокол'],
    ['transcript', 'transcript', 'Расшифровка', 'Текст'],
    ['tasks', 'tasks', 'Задачи и моменты', 'Задачи'],
    ['speakers', 'speakers', 'Спикеры', 'Спикеры'],
    ['history', 'history', 'История', 'История'],
] as const
export type MeetingTab = typeof tabs[number][0]

export function initialMeetingTab(): MeetingTab {
    const requested = new URLSearchParams(location.search).get('tab')
    return tabs.find(([key]) => key === requested)?.[0] ?? 'minutes'
}

export function MeetingTabs({tab, select, taskCount}: {
    tab: MeetingTab; select: (key: MeetingTab) => void; taskCount: number
}) {
    return <div className="tabs" role="tablist" aria-label="Разделы разговора">
        {tabs.map(([key, icon, label, compact], index) => <button key={key} id={`tab-${key}`} role="tab"
            aria-label={`${label}${key === 'tasks' && taskCount > 0 ? ` · ${taskCount}` : ''}`}
            aria-selected={tab === key} aria-controls="meeting-panel" tabIndex={key === tab ? 0 : -1}
            onClick={() => select(key)} onKeyDown={e => {
                const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
                    : e.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : e.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : null
                if (next === null) return
                e.preventDefault()
                const value = tabs[next][0]
                select(value)
                document.getElementById(`tab-${value}`)?.focus()
            }}>
            <Selection group="meeting-tab" active={tab === key} line/>
            <Icon name={icon} size={16}/>
            <span className="tab-full">{label}{key === 'tasks' && taskCount > 0 ? ` · ${taskCount}` : ''}</span>
            <span className="tab-compact">{compact}</span>
        </button>)}
    </div>
}
