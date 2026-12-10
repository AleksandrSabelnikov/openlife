import { getToken, subscribeAuth } from '../src/services/auth/auth'
import { v1 } from '../src/services/api/client'
import type { Profile } from '../src/services/api/types'
import { fetchProfile, refreshProfile } from '../src/services/profile'

jest.mock('../src/services/auth/auth', () => ({
  getToken: jest.fn().mockReturnValue(null),
  subscribeAuth: jest.fn(),
}))
jest.mock('../src/services/api/client', () => ({ v1: jest.fn() }))

const request = jest.mocked(v1)
const authChanged = jest.mocked(subscribeAuth).mock.calls[0][0]
const first = { name: 'First', onboarding: 4 } as Profile
const second = { name: 'Second', onboarding: 0 } as Profile

function session(token: string | null) {
  jest.mocked(getToken).mockReturnValue(token)
  authChanged()
}

beforeEach(() => {
  session(null)
  request.mockReset()
})

it('does not cache a late response from a previous session', async () => {
  session('session-a')
  let resolve!: (profile: Profile) => void
  request.mockReturnValueOnce(new Promise<Profile>(done => { resolve = done }))
  const stale = fetchProfile()
  session('session-b')
  request.mockResolvedValueOnce(second)
  await expect(fetchProfile()).resolves.toBe(second)
  resolve(first)
  await expect(stale).resolves.toBeNull()
  await expect(fetchProfile()).resolves.toBe(second)
})

it('retries a failure and keeps the last good profile during a failed refresh', async () => {
  session('session-a')
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(first)
  await expect(fetchProfile()).resolves.toBeNull()
  await expect(fetchProfile()).resolves.toBe(first)
  request.mockRejectedValueOnce(new Error('offline'))
  await expect(refreshProfile()).resolves.toBeNull()
  await expect(fetchProfile()).resolves.toBe(first)
})
