import {chromium, expect} from '@playwright/test'
import {readFile, readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

// Serve the published artifact under a project subpath, with no network fallback.
const root = new URL('../dist-demo/', import.meta.url)
const base = 'https://pages.example/openlife/'
const files = new Set(await readdir(root, {recursive:true}))
for (const file of files) {
  if (file.endsWith('.js')) {
    expect(await readFile(new URL(file, root), 'utf8')).not.toMatch(/\/login|\/register|\/api\/|Войти|Создать аккаунт/)
  }
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({serviceWorkers:'block'})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  const serve = route => {
    const req = route.request()
    const url = req.url()
    const file = url.slice(base.length).split('?')[0] || 'index.html'
    if (req.method() !== 'GET' || !url.startsWith(base) || !files.has(file) ||
        !['document','script','stylesheet','image','font'].includes(req.resourceType())) {
      errors.push(`${req.method()} ${url}`)
      return route.abort()
    }
    return route.fulfill({path:fileURLToPath(new URL(file, root))})
  }
  await page.route('**/*', serve)
  await page.goto(base)
  const tag = process.env.VITE_DESKTOP_TAG
  const downloads = page.locator('#install a[href*="/releases/download/"]')
  await expect(downloads).toHaveCount(tag ? 4 : 0)
  if (tag) {
    const files = ['OpenLife-macOS-arm64.dmg','OpenLife-Windows-x64.exe','OpenLife-Linux-x64.AppImage','SHA256SUMS']
    expect(await downloads.evaluateAll(links=>links.map(a=>a.href).sort())).toEqual(
      files.map(name=>`https://github.com/NESHTAT/openlife/releases/download/${tag}/${name}`).sort())
    for (const [platform, touch, file] of [
      ['MacIntel', 0, files[0]], ['Win32', 0, files[1]], ['Linux x86_64', 0, files[2]],
      ['MacIntel', 5, null], ['iPhone', 5, null], ['Linux aarch64', 0, null],
    ]) {
      const device = await browser.newPage({viewport:{width:touch ? 390 : 1280,height:850}})
      await device.addInitScript(({platform,touch})=>Object.defineProperties(navigator,{
        platform:{value:platform}, maxTouchPoints:{value:touch}
      }),{platform,touch})
      await device.route('**/*',serve)
      await device.goto(base)
      const install = device.locator('#install')
      await expect(install.locator('a[href*="/releases/download/"]')).toHaveCount(4)
      const primary = install.locator('.recommended')
      if (file) await expect(primary).toHaveAttribute('href',`https://github.com/NESHTAT/openlife/releases/download/${tag}/${file}`)
      else if (touch) {
        await expect(primary).toHaveAttribute('href','#notebook')
        await expect(install.locator('article').first()).toHaveClass(/install-browser/)
        await expect(install.locator('.install-browser img')).toHaveCount(0)
      } else await expect(primary).toHaveCount(0)
      await device.close()
    }
  }
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'none'/)
  if (process.env.OPENLIFE_PAGES_URL) {
    const site = process.env.OPENLIFE_PAGES_URL.replace(/\/+$/, '') + '/'
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', site)
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', new URL('openlife.png', site).href)
    expect(files.has('openlife.png')).toBe(true)
  }
  await page.getByRole('link',{name:'Посмотреть пример'}).click()
  await page.getByRole('button',{name:'Исходная реплика 01:24'}).click()
  await expect(page.locator('#example')).toContainText('Я подготовлю афишу')
  await expect(page.locator('input[type=email], input[type=password]')).toHaveCount(0)
  for (const name of ['Диктофон','Хронология','Люди и проекты','Спросить OpenLife','Модели AI']) {
    await page.locator('#tour').getByRole('button',{name}).click()
    await expect(page.locator('.tour-art img')).toHaveAttribute('alt',`OpenLife — ${name}`)
    await page.locator('.tour-art img').evaluate(img=>img.decode())
  }

  // One second of silent mono PCM at 8 kHz.
  const header = Buffer.from('52494646a43e000057415645666d74201000000001000100401f0000803e00000200100064617461803e0000','hex')
  await page.getByLabel('Локальный аудиофайл').setInputFiles({
    name:'local.wav', mimeType:'audio/wav', buffer:Buffer.concat([header, Buffer.alloc(16000)])
  })
  await expect(page.getByRole('button',{name:'Слушать', exact:true})).toBeVisible()
  await page.getByLabel('Заметка',{exact:true}).fill('Локальная заметка')
  await page.getByLabel('Добавить заметку').click()
  const download = page.waitForEvent('download')
  await page.getByText('Скачать заметки TXT').click()
  expect(await readFile(await (await download).path(),'utf8')).toContain('Локальная заметка')
  await page.reload()
  await expect(page.getByText('Выбрать аудиофайл')).toBeVisible()
  await expect(page.getByText('Локальная заметка')).toHaveCount(0)
  expect(errors).toEqual([])
} finally {
  await browser.close()
}
