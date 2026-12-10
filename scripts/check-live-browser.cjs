// Real Web -> WS -> FastAPI -> PostgreSQL/S3. Chromium supplies a synthetic microphone.
const { chromium, expect } = require('../web/node_modules/@playwright/test')
const token = require('node:fs').readFileSync(0, 'utf8')
const origin = process.argv[2]
if (new URL(origin).hostname !== '127.0.0.1') throw Error('Use isolated loopback runner')
async function main() {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const ctx = await browser.newContext({ permissions: ['microphone'] })
    await ctx.addInitScript(
      (t) => localStorage.setItem('openlife.session', JSON.stringify({ token: t })),
      token,
    )
    const page = await ctx.newPage()
    await page.goto(origin + '/app/live')
    await page.getByRole('button', { name: 'Начать запись', exact: true }).click()
    await expect(page.getByRole('status')).toContainText(/Идёт запись · [1-9]/, { timeout: 15000 })
    await page.getByRole('button', { name: 'Остановить', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Аудио принято сервером.')
    await page.reload()
    await page.getByRole('button', { name: 'Начать запись', exact: true }).click()
    await expect(page.getByRole('status')).toContainText(/Идёт запись · [2-9]/, { timeout: 15000 })
    await page.reload()
    await page.getByRole('button', { name: 'Повторить отправку' }).click()
    await expect(page.getByRole('status')).toContainText('Аудио принято сервером.')
    await page.goto(origin + '/app/timeline')
    await expect(page.getByRole('heading', { name: 'Хронология' })).toBeVisible()
    await page
      .getByRole('button', { name: /Разговоры.*Разговор/ })
      .first()
      .click()
    await expect(page).toHaveURL(/\/app\/conversations\/[a-f0-9-]+/)
    console.log(
      'browser: mic, PCM worklet, receipt, reload during second capture, encrypted recovery/replay, timeline → conversation OK',
    )
    if (process.env.OPENLIFE_MOBILE_QA_DIST) {
      await require('./check-mobile-browser.cjs').mobileBrowser(
        browser,
        origin,
        token,
        process.env.OPENLIFE_MOBILE_QA_DIST,
      )
    }
    await page.goto(origin + '/app/devices')
    await page.getByLabel('Это устройство').fill('Квалификация Web')
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Квалификация Web' })).toBeVisible()
    page.once('dialog', (d) => d.accept())
    await page.getByRole('button', { name: 'Отозвать доступ' }).click()
    await expect
      .poll(async () =>
        (
          await ctx.request.get(origin + '/api/v2/devices', { headers: { authorization: 'Bearer ' + token } })
        ).status(),
      )
      .toBe(401)
    console.log('browser: device enrollment + real session revocation OK')
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
