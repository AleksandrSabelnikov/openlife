import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { CORPUS, register, tokenOf, uploadAndOpen } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('two users are fully isolated: lists, detail API, transcripts', async ({ browser }) => {
  test.setTimeout(420000)
  const file = `${CORPUS}en_meeting.wav`
  const ctxA = await browser.newContext(); const pageA = await ctxA.newPage()
  const ctxB = await browser.newContext(); const pageB = await ctxB.newPage()

  await register(pageA, `${randomUUID()}@iso-a.example.test`)
  const idA = await uploadAndOpen(pageA, file)

  await register(pageB, `${randomUUID()}@iso-b.example.test`)
  await pageA.goto(`${url}/app/conversations`)
  await pageB.goto(`${url}/app/conversations`)
  // B must not see A's conversation before uploading anything.
  await expect(pageA.locator('.conv-card')).toHaveCount(1)
  await expect(pageB.locator('.conv-card')).toHaveCount(0)

  const idB = await uploadAndOpen(pageB, file)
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
