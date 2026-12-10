// Global toast queue: a module-level store (same pattern as recorder.ts), so
// any code — recorder, api, a page — can surface a short notification with
// toast(), and one <Toaster /> mounted in main.tsx draws the stack at the
// center of the right panel (see .toasts in styles.css). Kept React-free on
// purpose: testable in plain node.
import type { IconName } from './icons'

export type ToastKind = 'success' | 'error' | 'info'

export type ToastItem = {
  id: number
  message: string
  kind: ToastKind
  icon?: IconName
  leaving?: boolean
}

export type ToastOptions = { kind?: ToastKind; icon?: IconName; duration?: number }

const DEFAULT_MS = 4200
const LEAVE_MS = 200
const MAX_STACK = 4

let items: ToastItem[] = []
let seq = 0
const listeners = new Set<(items: ToastItem[]) => void>()

function emit() {
  for (const l of [...listeners]) l(items)
}

// Push a toast. When the stack is full, the oldest non-leaving toast drops.
export function toast(message: string, opts: ToastOptions = {}): number {
  seq += 1
  const item: ToastItem = { id: seq, message, kind: opts.kind ?? 'info', icon: opts.icon }
  const active = items.filter(t => !t.leaving)
  const drop = active.length >= MAX_STACK ? active[0].id : null
  items = [...items.filter(t => t.id !== drop), item]
  emit()
  setTimeout(() => dismiss(item.id), opts.duration ?? DEFAULT_MS)
  return item.id
}

// Two-phase exit: mark the item leaving (the view fades it out), then remove.
export function dismiss(id: number) {
  const target = items.find(t => t.id === id)
  if (!target || target.leaving) return
  items = items.map(t => (t.id === id ? { ...t, leaving: true } : t))
  emit()
  setTimeout(() => {
    items = items.filter(t => t.id !== id)
    emit()
  }, LEAVE_MS)
}

export function subscribe(fn: (items: ToastItem[]) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function current(): ToastItem[] {
  return items
}

// Test hook: drop everything (timers included in the fade are left to expire).
export function _reset() {
  items = []
  seq = 0
  emit()
}
