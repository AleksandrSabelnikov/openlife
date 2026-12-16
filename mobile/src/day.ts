export type Clip = {
  id: string
  title: string
  recorded_at: string
  duration_seconds: number | null
  status: string
  tasks: number
  bookmarked: boolean
}

export type Highlight = {
  id: string
  recording_id: string
  segment_id: string
  start: number
  label: string
  quote: string
  kind: 'task' | 'decision'
  status: string
}

export type Day = {
  date: string
  conversations: Clip[]
  stats: { audio_seconds: number; tasks_suggested: number; tasks_confirmed: number }
  highlights?: Highlight[]
}

export function serverOrigin(address: string) {
  const url = new URL(address.trim())
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('invalid_server')
  }
  return url.origin
}

export function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

export function shiftDay(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount, 12)
}

export function duration(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
}

export function cards(day: Day) {
  const grouped = new Map<string, Highlight[]>()
  for (const point of day.highlights ?? []) {
    const items = grouped.get(point.recording_id) ?? []
    items.push(point)
    grouped.set(point.recording_id, items)
  }
  return day.conversations.map((clip) => ({
    ...clip,
    points: (grouped.get(clip.id) ?? []).sort((a, b) => a.start - b.start),
  }))
}

// State transitions rename a file without changing the upload key or original date.
export function pendingName(name: string) {
  const parts = /^(draft|send)-(\d{13})-([a-f0-9-]{36})\.m4a$/.exec(name)
  if (!parts) return null
  return {
    name,
    queued: parts[1] === 'send',
    recordedAt: new Date(Number(parts[2])).toISOString(),
    key: parts[3],
  }
}
