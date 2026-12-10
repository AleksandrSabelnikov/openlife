import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { CORPUS, register, tokenOf, uploadAndOpen } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

test('login → upload → protocol → Word → transcript → reuse identical audio', async ({ page }) => {
  test.setTimeout(210000)
  await page.goto(`${url}/login`)
  await expect(page.getByRole('heading', { name: 'С возвращением!' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toHaveCount(0)
  await register(page)
  const file = `${CORPUS}en_meeting.wav`
  let id:string|undefined
  try {
    await page.goto(`${url}/app/upload`)
    await page.getByLabel('Аудиофайлы').setInputFiles(file)
    const consent = page.getByRole('button',{name:'Разрешить обработку'})
    if (await consent.isVisible() || !await page.getByRole('button',{name:'Расшифровать',exact:true}).isEnabled()) {
      await consent.click()
    }
    const upload = page.waitForResponse(r => r.url().endsWith('/api/v2/meetings/upload'))
    await page.getByRole('button',{name:'Расшифровать',exact:true}).click()
    const response = await upload
    expect(response.status()).toBe(201)
    id = (await response.json()).id as string
    await expect(page).toHaveURL(`${url}/app/conversations/${id}`,{timeout:180000})
    await expect(page.getByRole('heading',{name:'Протокол · Стандарт'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Редактировать',exact:true})).toBeVisible()
    const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать',exact:true}).click()
    const protocol = await dl
    expect(protocol.suggestedFilename()).toMatch(/Протокол\.docx$/)
    expect((await readFile((await protocol.path())!)).subarray(0,2).toString()).toBe('PK')
    await page.getByRole('button',{name:'Форматы и действия'}).click()
    await page.getByLabel('Что скачать').selectOption('transcript')
    await expect(page.getByLabel('Формат экспорта')).toHaveValue('txt')
    const transcriptDownload = page.waitForEvent('download')
    await page.getByRole('button',{name:'Скачать',exact:true}).click()
    const transcript = await transcriptDownload
    expect(transcript.suggestedFilename()).toMatch(/Расшифровка\.txt$/)
    const text = await readFile((await transcript.path())!, 'utf8')
    expect(text).toMatch(/^\[\d{2}:\d{2}:\d{2}/)
    expect(text).toMatch(/library/i)
    await page.getByRole('tab',{name:'Расшифровка'}).click()
    await expect(page.locator('.transcript-line').filter({hasText:/library/i}).first()).toBeVisible()
    expect(await uploadAndOpen(page,file)).toBe(id)
  } finally {
    if (id) await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${await tokenOf(page)}` } })
  }
})

test('login card hides functionality until registration, then borderless upload works', async ({ page }) => {
  await page.goto(`${url}/login`)
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    await expect(page.getByRole('heading', { name: 'С возвращением!' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Загрузите запись.' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await register(page)
  const picker = page.getByRole('button',{name:'Прикрепить файл',exact:true})
  await picker.focus();const dialog=page.waitForEvent('filechooser');await page.keyboard.press('Enter');await (await dialog).setFiles([])
  const dt=await page.evaluateHandle(()=>{const d=new DataTransfer();d.items.add(new File([], 'пустой.wav'));return d})
  await page.getByRole('region',{name:'Добавьте запись встречи'}).dispatchEvent('drop',{dataTransfer:dt})
  await expect(page.getByRole('alert')).toContainText('непустых')
})

test('before login: only the auth card is visible, no navigation or sections', async ({ page }) => {
  await page.goto(`${url}/login`)
  await expect(page.getByRole('heading', { name: 'С возвращением!' })).toBeVisible()
  // The auth card may carry a legal-links landmark, but never the app nav.
  await expect(page.getByRole('navigation', { name: 'Разделы' })).toHaveCount(0)
  for (const heading of ['Память.', 'Задачи.', 'Настройки.', 'Диалоги.']) {
    await expect(page.getByRole('heading', { name: heading })).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: 'Выбрать аудиофайл' })).toHaveCount(0)
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    await expect(page.getByRole('heading', { name: 'С возвращением!' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})
