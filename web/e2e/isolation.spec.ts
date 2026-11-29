import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { CORPUS, register, tokenOf } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

async function uploadAndWait(page: import('@playwright/test').Page, file: string): Promise<string> {
  await page.goto(`${url}/app/upload`)
  await page.getByLabel('Аудиофайл').setInputFiles(file)
  // Consent is granted during onboarding; the privacy state loads asynchronously,
  // so wait for the settled state — the upload button enabled.
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled({ timeout: 15000 })
  const receipt = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/v1/recordings'))
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  expect((await receipt).status()).toBe(202)
  const token = await tokenOf(page)
  const id = ((await (await page.request.get(`${url}/api/v1/recordings`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string }[])[0].id
  const doc = page.getByRole('region', { name: 'Черновик протокола' })
  await expect(doc.getByRole('button', { name: 'Скачать DOCX' })).toBeEnabled({ timeout: 165000 })
  return id
}

test('two users are fully isolated: lists, detail API, transcripts', async ({ browser }) => {
  test.setTimeout(420000)
  const file = `${CORPUS}en_meeting.wav`
  const ctxA = await browser.newContext(); const pageA = await ctxA.newPage()
  const ctxB = await browser.newContext(); const pageB = await ctxB.newPage()

  await register(pageA, `${randomUUID()}@iso-a.example.test`)
  const idA = await uploadAndWait(pageA, file)

  await register(pageB, `${randomUUID()}@iso-b.example.test`)
  await pageA.goto(`${url}/app/conversations`)
  await pageB.goto(`${url}/app/conversations`)
  // B must not see A's conversation before uploading anything.
  await expect(pageA.locator('.conv-card')).toHaveCount(1)
  await expect(pageB.locator('.conv-card')).toHaveCount(0)

  const idB = await uploadAndWait(pageB, file)
  const tokenB = await tokenOf(pageB)

  // B's list shows exactly one conversation; A's detail is unreachable for B.
  await pageB.goto(`${url}/app/conversations`)
  await expect(pageB.locator('.conv-card')).toHaveCount(1)
  const detailAAsB = await pageB.request.get(`${url}/api/v2/conversations/${idA}`, { headers: { Authorization: `Bearer ${tokenB}` } })
  expect(detailAAsB.status()).toBe(404)
  const transcriptAAsB = await pageB.request.get(`${url}/api/v1/recordings/${idA}/transcript`, { headers: { Authorization: `Bearer ${tokenB}` } })
  expect(transcriptAAsB.status()).toBe(404)

  try {
    await pageA.request.delete(`${url}/api/v1/recordings/${idA}`, { headers: { Authorization: `Bearer ${await tokenOf(pageA)}` } })
    await pageB.request.delete(`${url}/api/v1/recordings/${idB}`, { headers: { Authorization: `Bearer ${tokenB}` } })
  } finally {
    await ctxA.close(); await ctxB.close()
  }
})
