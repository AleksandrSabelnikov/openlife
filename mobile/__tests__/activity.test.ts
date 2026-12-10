// Processing-activity: mergeSnapshot / describe / terminal (web-паритет).

import {
  STAGE_ORDER,
  describe as describeActivity,
  mergeSnapshot,
  terminal,
} from '../src/services/activity'
import type { ActivitySnapshot } from '../src/services/api/types'

function snap(over: Partial<ActivitySnapshot> = {}): ActivitySnapshot {
  return {
    record: {
      id: 'r1',
      status: 'queued',
      error_code: null,
      size_bytes: 0,
      created_at: '2026-12-01T10:00:00Z',
      recorded_at: '2026-12-01T09:58:00Z',
    },
    run_id: 'run-1',
    generation: 0,
    sequence: 0,
    cancel_requested: false,
    events: [],
    ...over,
  }
}

describe('terminal', () => {
  it('ready/cancelled/failed/upload_failed — терминальные', () => {
    expect(terminal('ready')).toBe(true)
    expect(terminal('cancelled')).toBe(true)
    expect(terminal('failed')).toBe(true)
    expect(terminal('upload_failed')).toBe(true)
  })
  it('остальные стадии — нет', () => {
    expect(terminal('queued')).toBe(false)
    expect(terminal('transcribing')).toBe(false)
  })
})

describe('describe (одна строка статуса)', () => {
  it('нет снапшота → «Запрашиваем состояние»', () => {
    expect(describeActivity(null)).toBe('Запрашиваем состояние')
    expect(describeActivity(undefined)).toBe('Запрашиваем состояние')
  })
  it('ready → «Результат готов»', () => {
    expect(describeActivity(snap({ record: { ...snap().record, status: 'ready' } }))).toBe('Результат готов')
  })
  it('failed → «Обработка не удалась»', () => {
    expect(describeActivity(snap({ record: { ...snap().record, status: 'failed' } }))).toBe('Обработка не удалась')
  })
  it('cancelled → «Обработка остановлена»', () => {
    expect(describeActivity(snap({ record: { ...snap().record, status: 'cancelled' } }))).toBe('Обработка остановлена')
  })
  it('cancel_requested → «Останавливаем после текущего этапа»', () => {
    expect(describeActivity(snap({ cancel_requested: true }))).toBe('Останавливаем после текущего этапа')
  })
  it('без событий → «Запись принята в очередь»', () => {
    expect(describeActivity(snap())).toBe('Запись принята в очередь')
  })
  it('по последнему событию — имя стадии', () => {
    const a = snap({ events: [{ sequence: 1, stage: 'transcribing', at: 'x', attempt: 0 }] })
    expect(describeActivity(a)).toBe('Распознаём речь')
  })
})

describe('mergeSnapshot', () => {
  it('первый снапшот — как есть', () => {
    const m = mergeSnapshot(undefined, snap().record, null)
    expect(m.record.id).toBe('r1')
    expect(m.sequence).toBe(0)
  })
  it('событие с большим sequence добавляется в лог', () => {
    const m = mergeSnapshot(snap(), snap().record, {
      sequence: 3,
      stage: 'transcribing',
      at: '2026-12-01T10:01:00Z',
      attempt: 0,
    })
    expect(m.sequence).toBe(3)
    expect(m.events).toHaveLength(1)
    expect(m.events[0].stage).toBe('transcribing')
  })
  it('событие с меньшим sequence — игнорируется', () => {
    const base = snap({ sequence: 5 })
    const m = mergeSnapshot(base, snap().record, {
      sequence: 4,
      stage: 'queued',
      at: 'x',
      attempt: 0,
    })
    expect(m.sequence).toBe(5)
    expect(m.events).toHaveLength(0)
  })
  it('дубль по sequence заменяется, а не копится', () => {
    const base = snap({ events: [{ sequence: 3, stage: 'queued', at: 'a', attempt: 0 }] })
    const m = mergeSnapshot(base, snap().record, {
      sequence: 3,
      stage: 'transcribing',
      at: 'b',
      attempt: 0,
    })
    expect(m.events).toHaveLength(1)
    expect(m.events[0].stage).toBe('transcribing')
  })
  it('лог не длиннее 16 событий', () => {
    let base = snap()
    for (let i = 1; i <= 20; i++) {
      base = mergeSnapshot(base, snap().record, {
        sequence: i,
        stage: 'queued',
        at: 'x',
        attempt: 0,
      })
    }
    expect(base.events).toHaveLength(16)
    expect(base.events[0].sequence).toBe(5)
  })
  it('stage ready/failed/cancelled переводит record.status', () => {
    const ready = mergeSnapshot(snap(), snap().record, { sequence: 2, stage: 'ready', at: 'x', attempt: 0 })
    expect(ready.record.status).toBe('ready')
    const failed = mergeSnapshot(snap(), snap().record, { sequence: 2, stage: 'failed', at: 'x', attempt: 0 })
    expect(failed.record.status).toBe('failed')
  })
})

describe('STAGE_ORDER (порядок пайплайна бэкенда)', () => {
  it('9 стадий, diarizing опциональная на месте', () => {
    expect(STAGE_ORDER).toEqual([
      'queued',
      'starting',
      'downloading',
      'normalizing',
      'transcribing',
      'diarizing',
      'extracting',
      'embedding',
      'saving',
    ])
  })
})
