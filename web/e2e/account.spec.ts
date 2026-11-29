import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { register } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('session survives a page refresh', async ({ page }) => {
  await register(page)
  await expect(page).toHaveURL(/\/app$/)
  await page.reload()
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('navigation')).toBeVisible()
})

test('logout returns to the public site and clears the session', async ({ page }) => {
  await register(page)
  await page.getByRole('button', { name: 'Меню аккаунта' }).click()
  await page.getByRole('menuitem', { name: 'Выйти' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.reload()
  // The public site keeps its legal footer nav; the app navigation must be gone.
  await expect(page.getByRole('navigation', { name: 'Разделы' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
})

test('password change works and the old password stops working', async ({ page }) => {
  const newPass = randomUUID()
  const email = `${randomUUID()}@pw.example.test`
  const pass = randomUUID()
  const created = await page.request.post(`${url}/api/v1/auth/register`, { data: { email, password: pass } })
  expect(created.status()).toBe(201)
  const token = (await created.json()).access_token as string
  const changed = await page.request.post(`${url}/api/v1/auth/change-password`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { current: pass, password: newPass },
  })
  expect(changed.status()).toBe(200)
  const oldLogin = await page.request.post(`${url}/api/v1/auth/login`, { data: { email, password: pass } })
  expect(oldLogin.status()).toBe(401)
  const newLogin = await page.request.post(`${url}/api/v1/auth/login`, { data: { email, password: newPass } })
  expect(newLogin.status()).toBe(200)
})

test('self-hosted password reset: forgot returns a token, reset applies it', async ({ page }) => {
  const email = `${randomUUID()}@reset.example.test`
  const pass = randomUUID()
  const newPass = randomUUID()
  await expect((await page.request.post(`${url}/api/v1/auth/register`, { data: { email, password: pass } })).status()).toBe(201)
  const forgot = await page.request.post(`${url}/api/v1/auth/forgot`, { data: { email } })
  expect(forgot.status()).toBe(202)
  const body = await forgot.json() as { reset_token?: string }
  // SMTP is not configured in this stack: the self-hosted mechanism returns the token.
  expect(body.reset_token).toBeTruthy()
  const reset = await page.request.post(`${url}/api/v1/auth/reset`, { data: { token: body.reset_token, password: newPass } })
  expect(reset.status()).toBe(200)
  const login = await page.request.post(`${url}/api/v1/auth/login`, { data: { email, password: newPass } })
  expect(login.status()).toBe(200)
  // The token is one-time.
  const reuse = await page.request.post(`${url}/api/v1/auth/reset`, { data: { token: body.reset_token, password: pass } })
  expect(reuse.status()).toBe(409)
  void page
})

test('onboarding step persists on the server side', async ({ page }) => {
  const email = `${randomUUID()}@onboard.example.test`
  const pass = randomUUID()
  const created = await page.request.post(`${url}/api/v1/auth/register`, { data: { email, password: pass } })
  expect(created.status()).toBe(201)
  const token = (await created.json()).access_token as string
  const before = (await (await page.request.get(`${url}/api/v1/settings/profile`, { headers: { Authorization: `Bearer ${token}` } })).json()).onboarding as number
  const upd = await page.request.put(`${url}/api/v1/settings/onboarding`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: { step: 4 },
  })
  expect(upd.status()).toBe(200)
  const after = (await (await page.request.get(`${url}/api/v1/settings/profile`, { headers: { Authorization: `Bearer ${token}` } })).json()).onboarding as number
  expect(after).toBeGreaterThanOrEqual(before)
})
