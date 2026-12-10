// The single toast viewport: mounted once in main.tsx, above every route.
// Monochrome pill on the inverted surface (the same language as the active
// nav pill), docked at the center of the right panel, slide in on enter,
// fade out on leave, click to dismiss. Motion rules come from the shared
// CSS (reduced-motion aware).
import { useEffect, useState } from 'react'
import { Icon, type IconName } from './icons'
import { current, dismiss, subscribe, type ToastItem } from './toast-store'

const KIND_ICON: Record<ToastItem['kind'], IconName> = { success: 'check', error: 'close', info: 'bell' }

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(current)
  useEffect(() => subscribe(setList), [])
  if (!list.length) return null
  return (
    <div className="toasts" aria-label="Уведомления">
      {list.map(t => (
        <div key={t.id} role="status"
          className={'toast-item toast-' + t.kind + (t.leaving ? ' leaving' : '')}
          onClick={() => dismiss(t.id)} title="Скрыть">
          <Icon name={t.icon ?? KIND_ICON[t.kind]} size={15} />
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}
