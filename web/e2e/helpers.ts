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

// Register a fresh user in local test mode. Mailbox acceptance lives in first-meeting.spec.ts.
export async function register(page: Page, email?: string) {
  await page.goto(`${url}/register`)
  const password = `A1-${randomUUID()}`
  await page.getByLabel('Ваш e-mail', {exact: true}).fill(email ?? `${randomUUID()}@minimal.example.test`)
  await page.getByLabel('Пароль', {exact: true}).fill(password)
  await page.getByRole('checkbox').check()
  const receipt = page.waitForResponse(r=>r.url().endsWith('/auth/otp'))
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click()
  await page.getByLabel('Код из письма').fill((await (await receipt).json()).code)
  await page.getByRole('button', { name: 'Подтвердить и войти' }).click()
  await expectPage(page)
  await page.getByRole('button', {name:'Открыть кабинет',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'Добро пожаловать в OpenLife'})).toBeHidden()
}

import { expect } from '@playwright/test'
async function expectPage(page: Page) {
  await expect(page).toHaveURL(/\/app$/)
}

export async function uploadAndOpen(page:Page,file:string,title='Тестовая встреча') {
  await page.goto(`${url}/app/upload`)
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button',{name:'Настроить',exact:true}).click()
  await page.getByLabel('Название').fill(title)
  for(let i=0;i<2;i++)await page.getByRole('button',{name:'Далее',exact:true}).click()
  const consent=page.getByRole('button',{name:'Разрешить обработку'})
  const submit=page.getByRole('button',{name:'Начать обработку'})
  await expect.poll(async()=>await consent.isVisible()||await submit.isEnabled()).toBe(true)
  if(await consent.isVisible())await consent.click()
  const response=page.waitForResponse(r=>r.url().endsWith('/api/v2/meetings/upload'))
  await submit.click(); const r=await response;expect(r.status()).toBe(201)
  const data=await r.json();if(!data.reused)await page.getByRole('button',{name:'Открыть карточку разговора'}).click({timeout:180000})
  await expect(page.getByRole('heading',{name:/Протокол · /})).toBeVisible();return data.id as string
}
