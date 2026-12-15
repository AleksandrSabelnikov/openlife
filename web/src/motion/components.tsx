import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '../icons'

// Soft pulsing bars — audio-context activity (upload, processing).
export function AudioPulseLoader({ label }: { label?: string }) {
  return (
    <span className="audio-pulse" role="status" aria-label={label ?? 'Обработка'}>
      {[0, 1, 2, 3].map(i => <i key={i} style={{ animationDelay: `${i * 0.12}s` }} aria-hidden="true" />)}
    </span>
  )
}

// Live event stream is open (SSE) — a calm dot, not a spinner.
export function StreamingIndicator({ label = 'Живое обновление' }: { label?: string }) {
  return (
    <span className="streaming-ind" role="status" aria-label={label}>
      <i aria-hidden="true" />{label}
    </span>
  )
}

export function EmptyState({ icon, title, children, action }: {
  icon?: 'mic' | 'chat' | 'tasks' | 'memory'; title: string; children?: ReactNode; action?: ReactNode
}) {
  return (
    <div className="empty">
      {icon && <Icon name={icon} size={26} />}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ title, children, onRetry, style }: {
  title: string; children?: ReactNode; onRetry?: () => void; style?: CSSProperties
}) {
  return (
    <div className="error-state" role="alert" style={style}>
      <p className="error">{title}{children}</p>
      {onRetry && <button onClick={onRetry}>Повторить</button>}
    </div>
  )
}

export function SectionSkeleton({count = 3}: {count?: number}) {
  return <div role="status" aria-label="Загрузка раздела" className="section-skeleton">{Array.from({length: count}, (_, i) => <div key={i} aria-hidden="true" className="skel" />)}</div>
}
