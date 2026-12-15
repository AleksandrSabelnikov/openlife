import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cards, dateKey, pendingName, serverOrigin, shiftDay } from '../src/day.ts'

test('only HTTPS origins can receive credentials', () => {
  assert.equal(serverOrigin('https://EXAMPLE.org:8443/'), 'https://example.org:8443')
  for (const url of [
    'http://example.org',
    'https://user@example.org',
    'https://example.org/api',
    'https://example.org/?foo=1',
  ]) {
    assert.throws(() => serverOrigin(url))
  }
})

test('local dates cross year and leap-day boundaries', () => {
  assert.equal(dateKey(shiftDay(new Date(2026, 0, 1), -1)), '2025-12-31')
  assert.equal(dateKey(shiftDay(new Date(2024, 2, 1), -1)), '2024-02-29')
})

test('retrying a queued file keeps the date and idempotency key of its draft', () => {
  const suffix = '1785000000000-57048030-d612-429f-928e-b316a63b47e0.m4a'
  const draft = pendingName('draft-' + suffix)!
  const queued = pendingName('send-' + suffix)!
  assert.equal(draft.queued, false)
  assert.equal(queued.queued, true)
  assert.equal(draft.key, queued.key)
  assert.equal(Date.parse(queued.recordedAt), 1785000000000)
  assert.equal(pendingName('other-' + suffix), null)
})

test('points never move between conversations, even at matching timestamps', () => {
  const feed = cards({
    date: '2026-01-01',
    stats: { audio_seconds: 10, tasks_suggested: 0, tasks_confirmed: 0 },
    conversations: ['a', 'b'].map((id) => ({
      id,
      title: 'Разговор',
      status: 'ready',
      duration_seconds: 5,
      recorded_at: '',
      tasks: 0,
      bookmarked: false,
    })),
    highlights: ['b', 'a', 'a', 'missing'].map((recording_id, i) => ({
      id: String(i),
      recording_id,
      segment_id: String(i),
      start: i === 1 ? 4 : 1,
      label: '',
      quote: '',
      kind: 'decision',
      status: 'decision',
    })),
  })
  assert.deepEqual(
    feed.map((c) => c.points.map((p) => p.id)),
    [['2', '1'], ['0']],
  )
})
