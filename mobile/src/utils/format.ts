// Formatting utilities — EXACT ports of web/src/api.ts formatters (spec 0.2),
// so mobile shows identical strings to the web.
//
// Hermes ships full ICU (Intl available). dateStyle/timeStyle are not used
// directly: Hermes' ICU may not implement the shorthand options, so
// fmtStamp uses the explicit longhand that renders the same ru pattern
// ("14 нояб. 2026 г., 14:05").

/** 1234567 → "1.2 МиБ" (web fmtBytes — megabytes, ru number format). */
export function fmtBytes(n: number): string {
  return new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(n / 1048576) + ' МиБ'
}

/** 95 → "1:35" (web fmtClock — MM:SS; the record timer and all timecodes). */
export function fmtClock(v: number): string {
  return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`
}

/** ISO → "14 нояб. 2026 г., 14:05" (web fmtStamp: dateStyle medium, timeStyle short). */
export function fmtStamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** ISO → "14 декабря" (web fmtDate). */
export function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

/**
 * Human-relative date (web fmtRelDate):
 *  - today   → `сегодня, 14:05`
 *  - yesterday → `вчера, 14:05`
 *  - else    → `14.11, 14:05` (current year) / `14.11.25, 14:05` (other year)
 */
export function fmtRelDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) return `сегодня, ${time}`
  const yest = new Date(now)
  yest.setDate(now.getDate() - 1)
  const isYesterday =
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate()
  if (isYesterday) return `вчера, ${time}`
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const base =
    d.getFullYear() === now.getFullYear()
      ? `${dd}.${mm}`
      : `${dd}.${mm}.${String(d.getFullYear()).slice(2)}`
  return `${base}, ${time}`
}

/** "13 сек" / "43 мин" / "1 ч 23 мин" (web today.tsx fmtDurH). */
export function fmtDurH(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s} сек`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} мин`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return rm ? `${h} ч ${rm} мин` : `${h} ч`
}

/** Local YYYY-MM-DD for the /api/v2/day endpoint. */
export function todayIso(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** IANA timezone of this device. */
export function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Capitalize the first letter (web `cap`, Today h1). */
export function cap(s: string): string {
  if (!s) return s
  return s.charAt(0).toUpperCase() + s.slice(1)
}
