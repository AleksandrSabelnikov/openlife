import { File } from 'expo-file-system'
import { ApiError, uploadRecording } from '../src/services/api/client'
import { retryPending, savePendingTake } from '../src/services/recorder'

jest.mock('expo-file-system', () => {
  const files = new Map<string, string>()
  return {
    Paths: { document: 'file:///document' },
    File: class {
      uri: string
      constructor(...parts: string[]) { this.uri = parts.join('/') }
      get exists() { return files.has(this.uri) }
      writeSync(content: string) { files.set(this.uri, content) }
      textSync() { return files.get(this.uri) }
      delete() { files.delete(this.uri) }
    },
  }
})
jest.mock('../src/services/api/client', () => ({
  ...jest.requireActual('../src/services/api/client'),
  uploadRecording: jest.fn(),
}))
jest.mock('../src/components/ui/controls', () => ({ toast: jest.fn() }))

it('keeps the queued file and key through a failure and clears them only on server acknowledgement', async () => {
  const file = new File('file:///document/recording.m4a')
  file.writeSync('audio')
  const upload = jest.mocked(uploadRecording)
  upload.mockRejectedValueOnce(new ApiError('network_error', 0))
  const at = '2026-12-02T10:00:00.000Z'

  expect(savePendingTake(file.uri, 5, 'original-key', at)).toBe(true)
  expect(savePendingTake(file.uri, 5, 'other-key', at)).toBe(false)
  await expect(retryPending(false)).resolves.toBeNull()
  expect(file.exists).toBe(true)
  expect(upload).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: 'original-key' }))

  upload.mockResolvedValueOnce({
    view: { id: 'recording', status: 'queued', error_code: null, size_bytes: 5, created_at: at, recorded_at: at },
    reused: true,
  })
  await expect(retryPending(false)).resolves.toEqual({ id: 'recording', reused: true })
  expect(upload).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: 'original-key' }))
  expect(file.exists).toBe(false)
  await expect(retryPending(false)).resolves.toBeNull()
})
