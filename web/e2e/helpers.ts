import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

// Anchor the test corpus to this file, not the process cwd.
export const CORPUS = fileURLToPath(new URL('../../.local/phase002/corpus/', import.meta.url))

// The session token persists in localStorage; read it for direct API calls.
export async function tokenOf(page: Page): Promise<string> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem('openlife.session') ?? 'null') ?? {}).token ?? '')
}

// Register a fresh user and walk the four onboarding steps to /app.
export async function register(page: Page, email?: string) {
  await page.goto(`${url}/register`)
  await page.getByLabel('Электронная почта').fill(email ?? `${randomUUID()}@minimal.example.test`)
  await page.getByLabel('Пароль').fill(randomUUID())
  await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click()
  await page.getByRole('heading', { name: 'Как вас зовут?' }).waitFor()
  await page.getByLabel('Имя').fill('Тест')
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  await page.getByRole('heading', { name: 'Что умеет OpenLife' }).waitFor()
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  await page.getByRole('heading', { name: 'Согласие на обработку' }).waitFor()
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  await page.getByRole('heading', { name: 'Готово' }).waitFor()
  await page.getByRole('button', { name: 'Открыть «Сегодня»' }).click()
  await expectPage(page)
}

import { expect } from '@playwright/test'
async function expectPage(page: Page) {
  await expect(page).toHaveURL(/\/app$/)
}
