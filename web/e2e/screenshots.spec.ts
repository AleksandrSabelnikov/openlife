import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { CORPUS, register, tokenOf } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'
const ownerEmail = process.env.OPENLIFE_E2E_OWNER ?? 'owner@example.test'
const ownerPass = process.env.OPENLIFE_E2E_OWNER_PASSWORD ?? ''
test.skip(!ownerPass || process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS !== '1','Explicit disposable screenshot fixture required')

async function loginOwner(page: import('@playwright/test').Page) {
  await page.goto(`${url}/login`)
  await page.getByLabel('Электронная почта').fill(ownerEmail)
  await page.getByLabel('Пароль').fill(ownerPass)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
}

test('screenshots: public site, auth, onboarding, app, detail, admin', async ({ page, browser }) => {
  test.setTimeout(300000)
  // Screenshot a specific page (the test works with two browser pages).
  const shot = async (name: string, p: import('@playwright/test').Page = page) => {
    // Let the one-line boot scene (index.html) finish and remove itself
    // so it never lands in a docs screenshot.
    await p.waitForFunction(() => !document.getElementById('ol-boot'), null, { timeout: 5000 })
    await p.screenshot({ path: `../docs/iteration-004-ui/screenshots/${name}.png`, fullPage: false })
  }

  // Public site: the entry screen is the login card (desktop + mobile)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
  await shot('01-landing')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
  await shot('02-landing-mobile')

  // Login
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${url}/login`)
  await expect(page.getByRole('heading', { name: 'Войти в OpenLife' })).toBeVisible()
  await shot('03-login')

  // Onboarding (fresh user)
  const page2 = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await page2.goto(`${url}/register`)
  await page2.getByLabel('Электронная почта').fill(`${randomUUID()}@shots.example.test`)
  await page2.getByLabel('Пароль').fill(randomUUID())
  await page2.getByRole('button', { name: 'Создать аккаунт', exact: true }).click()
  await expect(page2.getByRole('heading', { name: 'Как вас зовут?' })).toBeVisible()
  await shot('04-onboarding-1', page2)
  await page2.getByLabel('Имя').fill('Скрин')
  await page2.getByRole('button', { name: 'Далее', exact: true }).click()
  await expect(page2.getByRole('heading', { name: 'Что умеет OpenLife' })).toBeVisible()
  await shot('05-onboarding-2', page2)
  await page2.getByRole('button', { name: 'Далее', exact: true }).click()
  await expect(page2.getByRole('heading', { name: 'Согласие на обработку' })).toBeVisible()
  await shot('06-onboarding-3', page2)
  await page2.getByRole('button', { name: 'Далее', exact: true }).click()
  await expect(page2.getByRole('heading', { name: 'Готово' })).toBeVisible()
  await shot('07-onboarding-4', page2)
  await page2.getByRole('button', { name: 'Открыть «Главную»' }).click()
  await expect(page2).toHaveURL(/\/app$/)
  await shot('08-today-empty', page2)

  // Upload a recording and wait for the conversation card
  const file = `${CORPUS}ru_meeting.wav`
  await page2.goto(`${url}/app/upload`)
  await page2.getByLabel('Аудиофайл').setInputFiles(file)
  // Consent was granted during onboarding, but the privacy state loads
  // asynchronously: the consent button can flash before unmounting. Wait for
  // the settled state — the upload button enabled.
  await expect(page2.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled({ timeout: 15000 })
  await page2.getByRole('button', { name: 'Загрузить', exact: true }).click()
  const doc = page2.getByRole('region', { name: 'Черновик протокола' })
  await expect(doc.getByRole('button', { name: 'Скачать DOCX' })).toBeEnabled({ timeout: 180000 })
  await shot('09-protocol', page2)
  const id = ((await (await page2.request.get(`${url}/api/v1/recordings`, { headers: { Authorization: `Bearer ${await tokenOf(page2)}` } })).json()) as { id: string }[])[0].id
  await page2.goto(`${url}/app/conversations/${id}`)
  await expect(page2.getByRole('tab', { name: 'Расшифровка' })).toBeVisible()
  await page2.getByRole('tab', { name: 'Расшифровка' }).click()
  await page2.waitForTimeout(1500)
  await shot('10-detail-transcript', page2)
  await page2.getByRole('tab', { name: /Протокол/ }).click()
  await page2.waitForTimeout(800)
  await shot('11-detail-minutes', page2)
  await page2.getByRole('tab', { name: /Задачи/ }).click()
  await page2.waitForTimeout(500)
  await shot('12-detail-tasks', page2)

  // App sections for the owner
  await loginOwner(page)
  await page.goto(`${url}/app/conversations`)
  await expect(page.getByRole('heading', { name: 'Разговоры.' })).toBeVisible()
  await shot('13-conversations')
  await page.goto(`${url}/app/tasks`)
  await expect(page.getByRole('heading', { name: 'Задачи.' })).toBeVisible()
  await shot('14-tasks')
  await page.goto(`${url}/app/ai`)
  await expect(page.getByRole('heading', { name: 'Спросите о разговорах.' })).toBeVisible()
  await shot('15-ai')
  await page.goto(`${url}/app/settings`)
  await expect(page.getByRole('heading', { name: 'Настройки.' })).toBeVisible()
  await shot('16-settings')
  await page.goto(`${url}/admin`)
  await expect(page.getByRole('heading', { name: 'Админ.' })).toBeVisible()
  await shot('17-admin')

  // Cleanup the shooting user's recording
  await page2.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${await tokenOf(page2)}` } })
  await page2.context().close()
})
