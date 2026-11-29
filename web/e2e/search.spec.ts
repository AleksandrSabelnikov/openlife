import { expect, test } from '@playwright/test'
import { CORPUS, register, tokenOf } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('global search (Ctrl+K) finds the uploaded conversation; a ready notification appears', async ({ page }) => {
  test.setTimeout(240000)
  await register(page)
  await page.goto(`${url}/app/upload`)
  await page.getByLabel('Аудиофайл').setInputFiles(`${CORPUS}en_meeting.wav`)
  // Consent is granted during onboarding; wait for the settled upload state.
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled({ timeout: 15000 })
  const receipt = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/v1/recordings'))
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  expect((await receipt).status()).toBe(202)
  const token = await tokenOf(page)
  const id = ((await (await page.request.get(`${url}/api/v1/recordings`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string }[])[0].id
  // Wait until the pipeline is ready, so the transcript is searchable.
  const doc = page.getByRole('region', { name: 'Черновик протокола' })
  await expect(doc.getByRole('button', { name: 'Скачать DOCX' })).toBeEnabled({ timeout: 165000 })

  // Ctrl+K opens global search; the transcript of this file mentions "library".
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: 'Глобальный поиск' })).toBeVisible()
  await page.getByPlaceholder('Поиск по разговорам, расшифровкам, задачам и памяти').fill('library')
  await expect(page.locator('.search-item').first()).toBeVisible({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Глобальный поиск' })).toHaveCount(0)

  // The worker posted a conversation.ready notification: the bell shows it.
  await page.getByRole('button', { name: /Уведомления/ }).click()
  await expect(page.getByText('Разговор обработан')).toBeVisible({ timeout: 30000 })

  await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${token}` } })
})
