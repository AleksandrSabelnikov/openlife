// Expo web export against disposable *real* API. Only the missing browser
// SecureStore reader is substituted. Unlike visual-matrix.cjs, no API fixtures.
const fs = require('node:fs'),
  path = require('node:path'),
  http = require('node:http')
const { expect } = require('../web/node_modules/@playwright/test')
async function mobileBrowser(browser, apiOrigin, token, dist) {
  if (new URL(apiOrigin).hostname !== '127.0.0.1') throw Error('Isolated loopback API required')
  const server = http.createServer((req, res) => {
    const root = path.resolve(dist)
    let file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname)
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      file = path.join(root, 'index.html')
    const ext = path.extname(file)
    res.setHeader(
      'content-type',
      {
        '.js': 'application/javascript',
        '.html': 'text/html',
        '.css': 'text/css',
        '.ttf': 'font/ttf',
        '.png': 'image/png',
      }[ext] || 'application/octet-stream',
    )
    if (ext !== '.js') return fs.createReadStream(file).pipe(res)
    res.end(
      fs
        .readFileSync(file, 'utf8')
        .replace(
          /await (\w+)\.default\.getValueWithKeyAsync\((\w+),(\w+)\)/g,
          '($2==="openlife.token"?globalThis.__qaSession:null)',
        ),
    )
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const ui = `http://127.0.0.1:${server.address().port}`
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } })
  try {
    await ctx.addInitScript((t) => {
      globalThis.__qaSession = t
    }, token)
    await ctx.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url())
      if (!url.pathname.startsWith('/api/')) return url.origin === ui ? r.continue() : r.abort()
      const cors = {
        'access-control-allow-origin': ui,
        'access-control-allow-methods': 'GET,PUT,POST,OPTIONS',
        'access-control-allow-headers': '*',
      }
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
      const response = await ctx.request.fetch(apiOrigin + url.pathname + url.search, {
        method: req.method(),
        headers: {
          authorization: req.headers().authorization || '',
          'content-type': req.headers()['content-type'] || 'application/json',
        },
        data: req.postDataBuffer() ?? undefined,
      })
      return r.fulfill({ response, headers: { ...response.headers(), ...cors } })
    })
    const p = await ctx.newPage()
    await p.goto(ui + '/devices')
    await p.getByLabel('Название этого устройства').fill('Квалификация Mobile')
    await p.getByRole('button', { name: 'Сохранить устройство' }).click()
    await expect(p.getByText('Квалификация Mobile', { exact: true })).toBeVisible()
    const devices = await ctx.request.get(apiOrigin + '/api/v2/devices', {
      headers: { authorization: 'Bearer ' + token },
    })
    if (!(await devices.json()).some((d) => d.label === 'Квалификация Mobile' && d.current))
      throw Error('Device not registered')
    await p.goto(ui + '/live')
    await expect(p.getByText('На этом узле нет подключённого сеанса.')).toBeVisible()
    await p.goto(ui + '/timeline')
    await expect(p.getByText('Хронология', { exact: true })).toBeVisible()
    await p.getByRole('button', { name: 'Разговор', exact: true }).first().click()
    await expect(p).toHaveURL(/\/conversation\/[a-f0-9-]+/)
    console.log(
      'Expo web: register device in PostgreSQL, live observer, timeline → conversation OK; OS keyboard/audio not exercised',
    )
  } finally {
    await ctx.close()
    server.close()
  }
}
module.exports = { mobileBrowser }
