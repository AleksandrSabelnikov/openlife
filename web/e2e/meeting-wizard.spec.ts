import {expect, test} from '@playwright/test'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'

test('pick a recording once, then review and submit it without a second picker', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('openlife.session', JSON.stringify({token: 'fixture'})))
  await page.route('**/api/v1/settings/profile', route => route.fulfill({json: {onboarding: 4}}))
  await page.route('**/api/v1/settings/privacy', route => route.fulfill({json: {accepted: true}}))
  await page.route('**/api/v2/asr/config', route => route.fulfill({json: {available: true, enabled: true}}))
  await page.route('**/api/v2/meetings/templates', route => route.fulfill({
    json: [{id: '0', name: 'Стандарт', builtin: true, analysis: true}],
  }))
  let stage = 'queued'
  await page.route('**/api/v2/activity/fixture-meeting', route => {
    const sequence = stage === 'queued' ? 1 : 2
    return route.fulfill({json: {
      record: {id: 'fixture-meeting', title: 'Проверка встречи', status: stage === 'queued' ? 'queued' : 'processing'},
      run_id: 'fixture-run', generation: 1, sequence, cancel_requested: false,
      events: [{stage, sequence, at: '2026-01-01T10:00:00Z', attempt: 1}],
    }})
  })
  await page.route('**/api/v2/activity/fixture-meeting/events', route => route.fulfill({
    contentType: 'text/event-stream', body: '',
  }))
  await page.route('**/api/v2/meetings/upload', route => {
    const body = route.request().postDataBuffer()!
    const manifest = JSON.parse(body.subarray(4, 4 + body.readUInt32BE()).toString())
    expect(manifest.info).not.toHaveProperty('informed')
    expect(manifest.files).toMatchObject([{name: 'meeting.wav'}])
    return route.fulfill({status: 201, json: {id: 'fixture-meeting', status: 'queued'}})
  })

  await page.goto(`${origin}/app/upload`)
  const next = page.getByRole('button', {name: 'Далее', exact: true})
  await page.getByLabel('Аудиофайлы').setInputFiles({
    name: 'meeting.wav', mimeType: 'audio/wav', buffer: Buffer.from('fixture'),
  })
  await expect(page.getByRole('region',{name:'Файлы встречи'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Добавить ещё файл'})).toBeVisible()
  await page.getByRole('button',{name:'Убрать файл meeting.wav'}).click()
  await expect(page.getByRole('region',{name:'Файлы встречи'})).toBeVisible()
  await page.getByLabel('Аудиофайлы').setInputFiles({name:'meeting.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture')})
  await page.getByRole('button',{name:'Настроить',exact:true}).click()
  await page.getByLabel('Название').fill('Проверка встречи')
  const dt = page.getByRole('button', {name: 'Дата и время', exact: true})
  await dt.click()
  const cal = page.getByRole('dialog', {name: 'Дата и время'})
  await expect(cal).toBeVisible()
  await cal.locator('.dtb-day:not(.out)').nth(5).click()
  await cal.getByRole('button', {name: 'Сегодня', exact: true}).click()
  const t = new Date()
  await expect(dt).toContainText(`${String(t.getDate()).padStart(2, '0')}.${String(t.getMonth() + 1).padStart(2, '0')}.${t.getFullYear()}`)
  await page.getByLabel('Название').click()
  await expect(cal).toHaveCount(0)
  await next.click()
  const lang = page.getByLabel('Язык', {exact: true})
  await lang.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await expect(page.getByRole('option')).toHaveCount(4)
  await page.getByRole('option', {name: 'Русский', exact: true}).click()
  await expect(lang).toContainText('Русский')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await next.click()
  await expect(page.getByRole('heading', {name: 'Всё готово к обработке.'})).toBeVisible()
  await expect(page.getByText('meeting.wav', {exact: false})).toBeVisible()
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  await expect(page.getByText('Участники уведомлены о записи и обработке')).toHaveCount(0)
  await page.getByRole('button', {name: 'Назад'}).click()
  await next.click()
  await page.getByRole('button', {name: 'Начать обработку'}).click()
  await expect(page.getByRole('region', {name: 'Обработка записи'})).toBeVisible()
  await expect(page.getByText('Запись в очереди', {exact: true})).toBeVisible()
  stage = 'transcribing'
  await expect(page.getByText('Расшифровываем речь', {exact: true})).toBeVisible()
  await page.getByRole('button', {name: 'Следить за встречей'}).click()
  await expect(page).toHaveURL(`${origin}/app/conversations/fixture-meeting`)
})
