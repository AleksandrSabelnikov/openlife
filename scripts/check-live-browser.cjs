// Check the browser archive and session for a recording created by the wire probe.
const { chromium, expect } = require('../web/node_modules/@playwright/test')
const token = require('node:fs').readFileSync(0, 'utf8')
const origin = process.argv[2]
if (new URL(origin).hostname !== '127.0.0.1') throw Error('Use isolated loopback runner')
async function main() {
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext()
    await ctx.addInitScript(
      (t) => localStorage.setItem('openlife.session', JSON.stringify({ token: t })),
      token,
    )
    const page = await ctx.newPage()
    const detail = '/app/conversations/' + process.argv[3]
    await page.goto(origin + '/app/conversations')
    await page.locator(`.conv-title[href="${detail}"]`).click()
    await expect(page).toHaveURL(origin + detail)
    console.log('browser: recording received by the wire probe opens from the archive')
    await page.goto(origin + '/app/settings')
    await page.getByLabel('Это устройство').fill('Квалификация Web')
    await page.getByLabel('Это устройство').locator('xpath=ancestor::form').getByRole('button', { name: 'Сохранить', exact: true }).click()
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
