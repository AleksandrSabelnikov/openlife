import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { CORPUS, register, tokenOf } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('login → upload → protocol → Word → transcript → reuse identical audio', async ({ page }) => {
  test.setTimeout(210000)
  await page.goto(`${url}/login`)
  await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toHaveCount(0)
  await register(page)
  await page.goto(`${url}/app/upload`)
  await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toBeVisible()
  const file = `${CORPUS}en_meeting.wav`
  await page.getByLabel('Аудиофайл').setInputFiles(file)
  let id: string | undefined
  try {
    await expect(page.getByText('en_meeting.wav', { exact: true })).toBeVisible()
    // Onboarding step 3 already granted consent; the privacy state loads
    // asynchronously, so wait for the settled state — the upload button enabled.
    await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled({ timeout: 15000 })
    const receipt = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/v1/recordings'))
    await page.getByRole('button', { name: 'Загрузить', exact: true }).click()
    const created = await receipt
    expect(created.status()).toBe(202)
    const token = await tokenOf(page)
    id = ((await (await page.request.get(`${url}/api/v1/recordings`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string }[])[0].id
    const doc = page.getByRole('region', { name: 'Черновик протокола' })
    await expect(doc.getByRole('button', { name: 'Скачать DOCX' })).toBeEnabled({ timeout: 165000 })
    const dl = page.waitForEvent('download')
    await doc.getByRole('button', { name: 'Скачать DOCX' }).click()
    expect((await readFile((await (await dl).path())!)).subarray(0, 2).toString()).toBe('PK')
    await page.getByText('Расшифровка', { exact: true }).click()
    await expect(page.locator('.transcript-fold').getByText(/library/i).first()).toBeVisible()
    await page.getByLabel('Аудиофайл').setInputFiles(file)
    await page.getByRole('button', { name: 'Загрузить', exact: true }).click()
    await expect(page.getByText('Этот файл уже обработан. Открыт сохранённый протокол.')).toBeVisible()
    await expect(doc.getByRole('button', { name: 'Скачать DOCX' })).toBeEnabled()
  } finally {
    if (id) await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${await tokenOf(page)}` } })
  }
})

test('login card hides functionality until registration, then borderless upload works', async ({ page }) => {
  await page.goto(`${url}/login`)
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await register(page)
  await page.goto(`${url}/app/upload`)
  await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toBeVisible()
  expect(await page.locator('.file-area').evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px')
  const picker = page.getByRole('button', { name: /Выбрать аудиофайл/ })
  await picker.focus()
  const dialog = page.waitForEvent('filechooser')
  await page.keyboard.press('Enter'); await (await dialog).setFiles([])
  const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File([], 'пустой.wav')); return d })
  await page.getByRole('region', { name: 'Загрузка аудио' }).dispatchEvent('drop', { dataTransfer: dt })
  await expect(page.getByRole('alert')).toContainText('Файл пустой')
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeDisabled()
})

test('before login: only the auth card is visible, no navigation or sections', async ({ page }) => {
  await page.goto(`${url}/login`)
  await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  for (const heading of ['Память.', 'Задачи.', 'Настройки.', 'Диалоги.']) {
    await expect(page.getByRole('heading', { name: heading })).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: 'Выбрать аудиофайл' })).toHaveCount(0)
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})
