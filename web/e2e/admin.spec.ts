import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'
const ownerEmail = process.env.OPENLIFE_E2E_OWNER ?? 'owner@example.test'
const ownerPass = process.env.OPENLIFE_E2E_OWNER_PASSWORD ?? 'OL-2ra1_y2txyXY'

test('operator sees the admin console; a fresh user is denied', async ({ browser }) => {
  test.setTimeout(120000)
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`${url}/login`)
  await page.getByLabel('Электронная почта').fill(ownerEmail)
  await page.getByLabel('Пароль').fill(ownerPass)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  await page.goto(`${url}/admin`)
  await expect(page.getByRole('heading', { name: 'Админ.' })).toBeVisible()
  await expect(page.getByRole('table').first()).toBeVisible()
  await expect(page.getByText('оператор').first()).toBeVisible()
  await ctx.close()

  const ctx2 = await browser.newContext()
  const page2 = await ctx2.newPage()
  await page2.goto(`${url}/register`)
  await page2.getByLabel('Электронная почта').fill(`${randomUUID()}@iso-admin.example.test`)
  await page2.getByLabel('Пароль').fill(randomUUID())
  await page2.getByRole('button', { name: 'Создать аккаунт', exact: true }).click()
  // The register form also has an «Имя» field: wait for the onboarding heading first.
  await page2.getByRole('heading', { name: 'Как вас зовут?' }).waitFor()
  await page2.getByLabel('Имя').fill('Новый')
  for (let i = 0; i < 3; i++) await page2.getByRole('button', { name: 'Далее', exact: true }).click()
  await page2.getByRole('button', { name: 'Открыть «Сегодня»' }).click()
  await expect(page2).toHaveURL(/\/app$/)
  await page2.goto(`${url}/admin`)
  await expect(page2.getByRole('heading', { name: 'Нужны права оператора' })).toBeVisible()
  await ctx2.close()
})
