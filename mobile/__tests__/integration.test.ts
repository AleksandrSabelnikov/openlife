// Интеграция с живым бэкендом (read-only smoke).
//
// Без явного адреса тесты пропускаются. С адресом недоступность API — ошибка.
//   OPENLIFE_API_URL=http://127.0.0.1:8000 npx jest __tests__/integration.test.ts
// Тесты не создают и не меняют данные: только healthz и ожидаемые 401-коды.

const base = process.env.OPENLIFE_API_URL
const integration = base ? describe : describe.skip
integration('integration: живой бэкенд (read-only)', () => {
  it('GET /healthz → alive', async () => {
    const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2500) })
    expect(res.ok).toBe(true)
    const body = (await res.json()) as { status: string }
    expect(body.status).toBe('alive')
  })

  it('POST /auth/login без учётки → 401 invalid_credentials', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      signal: AbortSignal.timeout(3000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `integration-probe-${Date.now()}@openlife.invalid`,
        password: 'x'.repeat(12),
      }),
    })
    expect(res.status).toBe(401)
    const body = (await res.json()) as { detail: string }
    expect(body.detail).toBe('invalid_credentials')
  })

  it('GET /api/v1/settings/privacy без токена → 401 authentication_required', async () => {
    const res = await fetch(`${base}/api/v1/settings/privacy`, { signal: AbortSignal.timeout(3000) })
    expect(res.status).toBe(401)
    const body = (await res.json()) as { detail: string }
    expect(body.detail).toBe('authentication_required')
  })

  it('GET /api/v2/conversations без токена → 401', async () => {
    const res = await fetch(`${base}/api/v2/conversations?limit=1`, { signal: AbortSignal.timeout(3000) })
    expect(res.status).toBe(401)
  })

  it('GET /api/v2/activity/<uuid> с мусорным токеном → 401/404, не 500', async () => {
    const res = await fetch(`${base}/api/v2/activity/00000000-0000-4000-8000-000000000000`, {
      signal: AbortSignal.timeout(3000),
      headers: { Authorization: 'Bearer not-a-real-token-000000000000000000000' },
    })
    expect([401, 404]).toContain(res.status)
  })
})
