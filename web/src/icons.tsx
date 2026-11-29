export type IconName =
  | 'upload' | 'download' | 'home' | 'chat' | 'memory' | 'tasks' | 'settings'
  | 'mic' | 'stop' | 'pause' | 'play' | 'bookmark' | 'bookmark-filled'
  | 'search' | 'bell' | 'check' | 'close' | 'left' | 'right' | 'flag' | 'user' | 'admin'

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  switch (name) {
    case 'upload':
      return <svg {...common}><path d="M12 16V4m0 0 5 5m-5-5L7 9" /><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
    case 'download':
      return <svg {...common}><path d="M12 4v12m0 0 5-5m-5 5-5-5" /><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
    case 'home':
      return <svg {...common}><path d="m3 10.6 9-7.3 9 7.3" /><path d="M5.5 9.2V20a1 1 0 0 0 1 1H10v-6.4h4V21h3.5a1 1 0 0 0 1-1V9.2" /></svg>
    case 'chat':
      return <svg {...common}><path d="M12 20a8 8 0 1 0-7.1-4.3L3.6 20.4l4.5-.9A8 8 0 0 0 12 20Z" /></svg>
    case 'memory':
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v14.5H6.5A2.5 2.5 0 0 0 4 20V5.5Z" /><path d="M4 20a2.5 2.5 0 0 1 2.5-2.5H20V21H6.5" /><path d="M9 7.5h7" /></svg>
    case 'tasks':
      return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="4.5" /><path d="m8.7 12.4 2.4 2.4 4.6-4.8" /></svg>
    case 'mic':
      return <svg {...common}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" /><path d="M12 18v3" /></svg>
    case 'stop':
      return <svg {...common}><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" /></svg>
    case 'pause':
      return <svg {...common}><path d="M9 5.5v13M15 5.5v13" /></svg>
    case 'play':
      return <svg {...common}><path d="M8 5.8v12.4a.6.6 0 0 0 .9.5l10-6.2a.6.6 0 0 0 0-1L8.9 5.3a.6.6 0 0 0-.9.5Z" fill="currentColor" stroke="none" /></svg>
    case 'bookmark':
      return <svg {...common}><path d="M6.5 4.5h11V21l-5.5-3.8L6.5 21V4.5Z" /></svg>
    case 'bookmark-filled':
      return <svg {...common}><path d="M6.5 4.5h11V21l-5.5-3.8L6.5 21V4.5Z" fill="currentColor" /></svg>
    case 'search':
      return <svg {...common}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
    case 'bell':
      return <svg {...common}><path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2.5H4.5L6 16Z" /><path d="M10 21a2.2 2.2 0 0 0 4 0" /></svg>
    case 'check':
      return <svg {...common}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
    case 'close':
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>
    case 'left':
      return <svg {...common}><path d="m14.5 5.5-6.5 6.5 6.5 6.5" /></svg>
    case 'right':
      return <svg {...common}><path d="m9.5 5.5 6.5 6.5-6.5 6.5" /></svg>
    case 'flag':
      return <svg {...common}><path d="M6 21V4" /><path d="M6 5h11.5l-2.7 3.5L17.5 12H6" /></svg>
    case 'user':
      return <svg {...common}><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></svg>
    case 'admin':
      return <svg {...common}><path d="M12 3 4.5 6.5v5c0 4.6 3.2 7.8 7.5 9.5 4.3-1.7 7.5-4.9 7.5-9.5v-5L12 3Z" /><path d="m9 12 2.2 2.2L15.5 9.7" /></svg>
    default:
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /></svg>
  }
}
