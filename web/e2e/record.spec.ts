import { chromium, expect, test } from '@playwright/test'
import { register, tokenOf } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('microphone: start, pause, moment mark, stop → auto-upload, mark visible in the card', async () => {
  test.setTimeout(300000)
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  })
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  try {
    await register(page)
    await page.goto(`${url}/app/record`)
    await expect(page.getByRole('heading', { name: 'Записать разговор.' })).toBeVisible()

    await page.getByRole('button', { name: 'Начать запись' }).click()
    // Timer counts while recording.
    await expect(page.getByRole('status')).toContainText(/\d+:\d{2}/)
    await page.waitForTimeout(4000)

    // A moment mark with a label, made on the fly.
    await page.getByLabel('Подпись к отметке (необязательно)').fill('договорились о сроках')
    await page.getByRole('button', { name: 'Отметить момент' }).click()
    await expect(page.getByText('договорились о сроках')).toBeVisible()

    // Pause does not lose the take; resume continues the timer.
    await page.getByRole('button', { name: 'Пауза' }).click()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: 'Продолжить' }).click()
    await page.waitForTimeout(2500)

    // Stop → the take uploads by itself and the app opens the conversation card.
    await page.getByRole('button', { name: 'Остановить и загрузить' }).click()
    await expect(page).toHaveURL(/\/app\/conversations\/[0-9a-f-]+/, { timeout: 30000 })

    // The mark is the user's timeline data: it appears as soon as the card loads,
    // no need to wait for the whole pipeline.
    await page.getByRole('tab', { name: /Задачи и моменты/ }).click()
    await expect(page.getByText('договорились о сроках')).toBeVisible({ timeout: 20000 })
  } finally {
    const id = page.url().includes('/app/conversations/') ? new URL(page.url()).pathname.split('/').pop() : null
    if (id) await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${await tokenOf(page)}` } })
    await browser.close()
  }
})
