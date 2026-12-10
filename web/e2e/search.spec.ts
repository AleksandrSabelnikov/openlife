import { expect, test } from '@playwright/test'
import { CORPUS, register, tokenOf, uploadAndOpen } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('global search (Ctrl+K) finds the uploaded conversation; a ready notification appears', async ({ page }) => {
  test.setTimeout(240000)
  await register(page)
  const id=await uploadAndOpen(page,`${CORPUS}en_meeting.wav`)
  const token=await tokenOf(page)
  // Ctrl+K opens global search; the transcript of this file mentions "library".
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: 'Глобальный поиск' })).toBeVisible()
  await page.getByPlaceholder('Поиск по разговорам, расшифровкам').fill('library')
  await expect(page.locator('.search-item').first()).toBeVisible({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Глобальный поиск' })).toHaveCount(0)

  // The worker posted a conversation.ready notification: the bell shows it.
  await page.getByRole('button', { name: /Уведомления/ }).click()
  await expect(page.getByText('Разговор обработан')).toBeVisible({ timeout: 30000 })

  await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${token}` } })
})
