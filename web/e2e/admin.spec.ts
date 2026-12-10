import { expect, test } from '@playwright/test'
import {register} from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'
const ownerEmail = process.env.OPENLIFE_E2E_OWNER ?? 'owner@example.test'
const ownerPass = process.env.OPENLIFE_E2E_OWNER_PASSWORD

test('operator sees the admin console; a fresh user is denied', async ({ browser }) => {
  test.skip(!ownerPass, 'Requires an explicitly provisioned test operator')
  test.setTimeout(120000)
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`${url}/login`)
  await page.getByLabel('Ваш e-mail', {exact:true}).fill(ownerEmail)
  await page.getByLabel('Пароль', {exact:true}).fill(ownerPass!)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  await page.goto(`${url}/admin`)
  await expect(page.getByRole('heading', { name: 'Админ.' })).toBeVisible()
  await expect(page.getByRole('table').first()).toBeVisible()
  await expect(page.getByText('оператор').first()).toBeVisible()
  await ctx.close()

  const ctx2 = await browser.newContext()
  const page2 = await ctx2.newPage()
  await register(page2)
  await page2.goto(`${url}/admin`)
  await expect(page2.getByRole('heading', { name: 'Нужны права оператора' })).toBeVisible()
  await ctx2.close()
})
