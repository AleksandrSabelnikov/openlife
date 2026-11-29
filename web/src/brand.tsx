// Hand-drawn OP ligature: the O (ink) and the P (brand accent) share one stem.

export function OpMark({ size = 26, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`op-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <circle className="op-o" cx="13" cy="19" r="7.5" stroke="currentColor" strokeWidth="2.6" />
      <path
        className="op-p"
        d="M20.5 5.5v21M20.5 5.5c4.5 0 7 2 7 5.2s-2.5 5.3-7 5.3"
        stroke="var(--accent)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function Wordmark({ size = '1.22rem' }: { size?: string }) {
  return (
    <span className="wordmark" style={{ fontSize: size }}>
      openlife<span className="dot">.</span>
    </span>
  )
}

export function Brand({ mark = 26 }: { mark?: number }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '.45rem' }}>
      <OpMark size={mark} />
      <Wordmark />
    </span>
  )
}
