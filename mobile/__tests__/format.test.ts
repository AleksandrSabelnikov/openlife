// Spec §0.2 — точные строки форматирования (web-паритет).

import {
  cap,
  fmtBytes,
  fmtClock,
  fmtDate,
  fmtDurH,
  fmtRelDate,
  fmtStamp,
  todayIso,
} from '../src/utils/format'

describe('fmtBytes (web: MiB + ru-числа)', () => {
  it('1234567 → «1,2 МиБ»', () => {
    expect(fmtBytes(1234567)).toBe('1,2 МиБ')
  })
  it('1048576 → «1 МиБ»', () => {
    expect(fmtBytes(1048576)).toBe('1 МиБ')
  })
  it('524288 → «0,5 МиБ»', () => {
    expect(fmtBytes(524288)).toBe('0,5 МиБ')
  })
  it('0 → «0 МиБ»', () => {
    expect(fmtBytes(0)).toBe('0 МиБ')
  })
})

describe('fmtClock (MM:SS — таймер записи и все таймкоды)', () => {
  it('95 → 1:35', () => expect(fmtClock(95)).toBe('1:35'))
  it('0 → 0:00', () => expect(fmtClock(0)).toBe('0:00'))
  it('59 → 0:59', () => expect(fmtClock(59)).toBe('0:59'))
  it('3599 → 59:59', () => expect(fmtClock(3599)).toBe('59:59'))
  it('3600 → 60:00', () => expect(fmtClock(3600)).toBe('60:00'))
})

describe('fmtStamp (web: dateStyle medium + timeStyle short)', () => {
  it('даёт ru-дату с годом и временем', () => {
    const s = fmtStamp('2026-11-14T14:05:00Z')
    expect(s).toMatch(/\d{1,2} [а-я]+\.\s*\d{4}\s*г\.,?\s*\d{2}:\d{2}/)
  })
  it('невалидный ISO → пусто', () => {
    expect(fmtStamp('not-a-date')).toBe('')
  })
})

describe('fmtDate (день + месяц long)', () => {
  it('14 декабря', () => {
    expect(fmtDate('2026-12-14T12:00:00Z')).toBe('14 декабря')
  })
  it('14 мая', () => {
    expect(fmtDate('2026-05-14T12:00:00Z')).toBe('14 мая')
  })
})

describe('fmtRelDate (сегодня/вчера/dd.mm(,yy), HH:MM)', () => {
  const at = (offsetDays: number, h: number, m: number) => {
    const d = new Date()
    d.setDate(d.getDate() - offsetDays)
    d.setHours(h, m, 0, 0)
    return d.toISOString()
  }
  it('сегодня, HH:MM', () => {
    const s = fmtRelDate(at(0, 14, 5))
    expect(s.startsWith('сегодня, ')).toBe(true)
  })
  it('вчера, HH:MM', () => {
    const s = fmtRelDate(at(1, 9, 30))
    expect(s.startsWith('вчера, ')).toBe(true)
  })
  it('dd.mm, HH:MM для текущего года', () => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    d.setHours(10, 0, 0, 0)
    const s = fmtRelDate(d.toISOString())
    expect(s).toMatch(/^\d{2}\.\d{2}, \d{2}:\d{2}$/)
  })
  it('dd.mm.yy, HH:MM для другого года', () => {
    const s = fmtRelDate('2025-01-02T10:00:00Z')
    expect(s).toMatch(/^\d{2}\.\d{2}\.\d{2}, \d{2}:\d{2}$/)
  })
})

describe('fmtDurH (13 сек / 43 мин / 1 ч 23 мин)', () => {
  it('13 → «13 сек»', () => expect(fmtDurH(13)).toBe('13 сек'))
  it('43*60 → «43 мин»', () => expect(fmtDurH(43 * 60)).toBe('43 мин'))
  it('83*60 → «1 ч 23 мин»', () => expect(fmtDurH(83 * 60)).toBe('1 ч 23 мин'))
  it('120*60 → «2 ч»', () => expect(fmtDurH(120 * 60)).toBe('2 ч'))
  it('59 → «59 сек»', () => expect(fmtDurH(59)).toBe('59 сек'))
})

describe('todayIso / cap', () => {
  it('todayIso → YYYY-MM-DD', () => {
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
  it('cap капитализирует первый символ', () => {
    expect(cap('пятница, 12 декабря')).toBe('Пятница, 12 декабря')
    expect(cap('')).toBe('')
  })
})
