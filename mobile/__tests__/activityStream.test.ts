import { act, renderHook, waitFor } from '@testing-library/react-native'
import { useActivity } from '../src/services/activity'
import { openSse, v2, type SseOptions } from '../src/services/api/client'
import type { ActivitySnapshot } from '../src/services/api/types'

jest.mock('../src/services/api/client', () => ({ openSse: jest.fn(), v2: jest.fn() }))

const queued: ActivitySnapshot = {
  record: { id: 'r', status: 'queued', error_code: null, size_bytes: 10, created_at: '', recorded_at: '' },
  run_id: 'server-run', generation: 1, sequence: 3, cancel_requested: false,
  events: [{ stage: 'transcribing', sequence: 3, attempt: 1, at: '' }],
}

it('retains the server stage and run id, then shows the ready event without a second upload', async () => {
  jest.mocked(v2).mockResolvedValueOnce(queued)
  let stream!: SseOptions
  const abort = jest.fn()
  jest.mocked(openSse).mockImplementation(options => { stream = options; return { abort } })
  const hook = await renderHook(() => useActivity('r'))
  await waitFor(() => expect(hook.result.current.snapshot?.events[0]?.stage).toBe('transcribing'))
  expect(hook.result.current.snapshot?.run_id).toBe('server-run')
  await act(() => stream.onEvent?.('activity', JSON.stringify({
    sequence: 4, occurred_at: '', type: 'processing.ready', payload: { status: 'ready' },
  })))
  expect(hook.result.current.snapshot?.record.status).toBe('ready')
  await hook.unmount()
  expect(abort).toHaveBeenCalled()
})
