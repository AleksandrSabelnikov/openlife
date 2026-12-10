// Loading & status component library (spec §17/§18).
// One system, Soft Monochrome tokens, no duplicate spinners:
//   WordLoader — the brand boot reveal (the original "openlife" wordmark
//     uncovered left-to-right, same as the index.html boot scene),
//     rendered here for the design-system preview;
//   InlineLoader / AudioPulseLoader — small activity indicators;
//   ProgressBar — determinate (real measured values only);
//   IndeterminateBar — moving light sweep (unknown duration, no fake %);
//   StreamingIndicator — live event stream is open;
//   ConnectionIndicator — network state (offline ≠ backend stop);
//   LoadingButton — a button with a confirmed pending state;
//   EmptyState / ErrorState / PartialResult — result composition helpers.
import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '../icons'
import { ease, motionTokens } from './tokens'

// ---- Brand loader (Premium Typography Reveal, spec §17) ----

// The original brand wordmark, revealed left-to-right by the same mask
// edge the index.html boot scene uses. The wordmark SVGs are the brand
// source files, referenced verbatim — the geometry is untouched.
export function WordLoader({ width = 280 }: { width?: number }) {
  return (
    <div className="word-loader" style={{ width }} aria-hidden="true" role="presentation">
      <div className="word-reveal">
        <img src="/openlife-word-white.svg" alt="" className="theme-img theme-img--white" />
        <img src="/openlife-word-black.svg" alt="" className="theme-img theme-img--black" />
      </div>
    </div>
  )
}

// ---- Small indicators ----

// Rotating outline — the neutral "something is running" mark.
export function InlineLoader({ size = 16, label }: { size?: number; label?: string }) {
  return (
    <span className="inline-loader" role="status" aria-label={label ?? 'Загрузка'}>
      <span className="inline-loader-ring" style={{ width: size, height: size }} aria-hidden="true" />
    </span>
  )
}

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

// Network state. "offline" means the CLIENT lost the link: the last known
// backend state is preserved and re-synced on return (spec §15).
export function ConnectionIndicator({ state }: { state: 'connecting' | 'connected' | 'reconnecting' | 'offline' }) {
  if (state === 'connected') return null
  const text = state === 'offline' ? 'Нет связи с сервером — сохраняем последнее состояние'
    : state === 'reconnecting' ? 'Восстанавливаем соединение…'
    : 'Подключаемся…'
  return (
    <p className="conn-ind" role="status">
      <InlineLoader size={13} />{text}
    </p>
  )
}

// ---- Progress ----

// Determinate: only real measured values (sent bytes, known item counts).
export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
      aria-label={label ?? 'Прогресс'}>
      <div className="progress-track"><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
      <span className="progress-num">{pct}%</span>
    </div>
  )
}

// Indeterminate: unknown duration. A soft light sweep — never a fake %.
// (Spec §14: completed stages and elapsed time are NOT compute progress.)
export function IndeterminateBar({ label }: { label?: string }) {
  return (
    <div className="indeterminate" role="progressbar" aria-label={label ?? 'Выполняется'}>
      <div className="indeterminate-sweep" aria-hidden="true" />
    </div>
  )
}

// ---- Buttons & compositions ----

// A button with a confirmed pending state: the label stays, the spinner
// appears inside, the action cannot double-fire.
export function LoadingButton({ pending, children, ...rest }: {
  pending?: boolean; children: ReactNode
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className={(rest.className ?? '') + ' loading-btn' + (pending ? ' pending' : '')}
      aria-busy={pending || undefined} disabled={rest.disabled || pending || undefined}>
      {pending && <InlineLoader size={14} />}
      <span className="loading-btn-label">{children}</span>
    </button>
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

// A result that arrived while the rest is still processing (spec §16):
// available now, clearly not final.
export function PartialResult({ available, waiting, children }: {
  available: string; waiting: string; children: ReactNode
}) {
  return (
    <div className="partial-result">
      {children}
      <p className="partial-note" role="status">
        <AudioPulseLoader />
        <span>{available} готово. {waiting}…</span>
      </p>
    </div>
  )
}

export { ease, motionTokens }

export function SectionSkeleton({count = 3}: {count?: number}) {
  return <div role="status" aria-label="Загрузка раздела" className="section-skeleton">{Array.from({length: count}, (_, i) => <div key={i} aria-hidden="true" className="skel" />)}</div>
}
