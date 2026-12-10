// API client: URL-склейка, auth-заголовки, маппинг ошибок (detail-строки).

import { API_URL, REQUEST_TIMEOUT_MS } from '../src/config/env'
import { ApiError, setTokenProvider, setUnauthorizedHandler, v1, v2 } from '../src/services/api/client'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

describe('v1/v2', () => {
  const origFetch = global.fetch
  let fetchMock: jest.Mock
  let lastInit: any

  beforeEach(() => {
    fetchMock = jest.fn().mockImplementation(async (_url: string, init?: any) => {
      lastInit = init
      return jsonResponse({ ok: true })
    })
    global.fetch = fetchMock as unknown as typeof fetch
    setTokenProvider(() => 'tok-43-chars')
    setUnauthorizedHandler(() => {})
  })

  afterEach(() => {
    global.fetch = origFetch
    setTokenProvider(() => null)
    setUnauthorizedHandler(() => {})
  })

  it('v1 склеивает /api/v1 и шлёт Bearer', async () => {
    await v1<{ ok: boolean }>('/recordings/limits')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/v1/recordings/limits`)
    expect(lastInit.headers['Authorization']).toBe('Bearer tok-43-chars')
    expect(lastInit.headers['User-Agent']).toBe('openlife-mobile/0.1.0')
  })

  it('v2 склеивает /api/v2', async () => {
    await v2('/conversations?limit=100')
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/v2/conversations?limit=100`)
  })

  it('body → POST + Content-Type', async () => {
    await v1('/auth/login', { body: { email: 'a@b.c', password: 'x' } })
    expect(lastInit.method).toBe('POST')
    expect(lastInit.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(lastInit.body)).toEqual({ email: 'a@b.c', password: 'x' })
  })

  it('GET без body — method GET', async () => {
    await v1('/settings/profile')
    expect(lastInit.method).toBe('GET')
  })

  it('detail-строка бэкенда → ApiError.code', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'invalid_credentials' }, 401))
    const p = v1('/auth/login', { body: { email: 'a@b.c', password: 'x' } })
    await expect(p).rejects.toMatchObject({ code: 'invalid_credentials', status: 401 })
  })

  it('поздний 401 не завершает новую сессию', async () => {
    let response!: (value: Response) => void
    const expire = jest.fn()
    setUnauthorizedHandler(expire)
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { response = resolve }))
    const oldRequest = v1('/settings/profile')
    setTokenProvider(() => 'new-session')
    response(jsonResponse({ detail: 'authentication_required' }, 401))
    await expect(oldRequest).rejects.toMatchObject({ status: 401 })
    expect(expire).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'authentication_required' }, 401))
    await expect(v1('/settings/profile')).rejects.toMatchObject({ status: 401 })
    expect(expire).toHaveBeenCalledTimes(1)
  })

  it('не-JSON body → http_<status>', async () => {
    const bad: Response = {
      ok: false,
      status: 500,
      headers: { get: () => 'text/html' },
      json: async () => {
        throw new Error('no json')
      },
      text: async () => 'boom',
    } as unknown as Response
    fetchMock.mockResolvedValueOnce(bad)
    await expect(v2('/x')).rejects.toMatchObject({ code: 'http_500', status: 500 })
  })

  it('нет сети → ApiError network_error status 0', async () => {
    fetchMock.mockRejectedValueOnce(new Error('fetch failed'))
    const e = (await v1('/x').catch(err => err)) as ApiError
    expect(e).toBeInstanceOf(ApiError)
    expect(e.code).toBe('network_error')
    expect(e.isNetwork).toBe(true)
  })

  it('204 → undefined', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 204,
      headers: { get: () => null },
      json: async () => undefined,
      text: async () => '',
    } as unknown as Response)
    await expect(v1('/auth/logout', { method: 'POST' })).resolves.toBeUndefined()
  })

  it('таймаут по умолчанию задан (REQUEST_TIMEOUT_MS > 0)', () => {
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(0)
  })
})
