import {expect, test, type Page} from '@playwright/test'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'
const id = 'c7045974-8ea4-4e8f-a01a-90ac1fe05cc5'
const date = '2026-03-10T10:00:00Z'
const record = {id, title: 'План команды', recorded_at: date, created_at: date, status: 'ready',
  duration_seconds: 8, size_bytes: 128044, speakers: 1, tasks: 0, bookmarked: false}
const quote = 'Решили отправить план в пятницу.'
const spec = {id:'0', name:'Стандартная встреча', sections:['Краткое содержание','Решения'], required:[], builtin:true, analysis:true}

function silentWav() {
  const file = Buffer.alloc(record.size_bytes)
  file.write('RIFF'); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22)
  file.writeUInt32LE(8000, 24); file.writeUInt32LE(16000, 28); file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(file.length - 44, 40)
  return file
}

async function fixture(page: Page) {
  const calls: string[] = []
  const api: Record<string, unknown> = {
    '/v1/settings/profile': {name: 'Алексей', email: 'demo@example.test', onboarding: 4},
    '/v1/settings/privacy': {accepted: true, retention_days: 30},
    '/v1/recordings/limits': {max_upload_bytes: 134217728, max_audio_seconds: 7200},
    '/v1/auth/sessions': [{current:true, user_agent:'Тестовый браузер'}, {current:false, user_agent:'Второй вход'}],
    '/v1/auth/logout-all': {status:'logged_out'},
    '/v2/devices': [], '/v2/notifications': {items:[], unread:0},
    '/v2/stats/conversations': {count:125}, '/v2/conversations': [record],
    '/v2/asr/config': {available:true, enabled:true},
    '/v2/chat/config': {external_consent_scope:null}, '/v2/meetings/templates': [spec],
    [`/v2/activity/${id}`]: {record, run_id:'fixture', generation:1, sequence:1, events:[]},
    [`/v2/conversations/${id}`]: {...record, speakers:[], tasks:[], insights:[]},
    [`/v2/meetings/${id}`]: {...record, date, duration:8, version:1,
      info:{description:'', analysis:true, tracks:[], template_spec:spec},
      participants:[], mapping:{}, tasks:[], analysis:[], comments:[], turns:[],
      rows:[{id:'row', text:quote, speaker:'Анна', start:2, end:6, sources:['row'], anchor:'row'}],
      protocol:{status:'draft', fields:{'Краткое содержание':'Команда согласовала срок.', 'Решения':quote},
        refs:{'Решения':[{text:quote, source:'row', start:2}]}}},
    [`/v2/meetings/${id}/playback`]: {url:`/api/v2/meetings/${id}/audio`, ttl:900},
  }
  await page.addInitScript(() => localStorage.setItem('openlife.session', JSON.stringify({token:'fixture'})))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname.slice(4)
    calls.push(path)
    if (path.endsWith('/events')) return route.fulfill({contentType:'text/event-stream', body:''})
    if (path.endsWith('/audio')) {
      const file = silentWav()
      const start = Number(route.request().headers().range?.match(/^bytes=(\d+)-/)?.[1] ?? 0)
      return route.fulfill({status:206, contentType:'audio/wav', body:file.subarray(start),
        headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${file.length - 1}/${file.length}`}})
    }
    return route.fulfill({json:api[path] ?? []})
  })
  return calls
}

for (const width of [390, 1280]) {
  test(`кабинет ${width}px: запись, архив, источник протокола и управление сессиями`, async ({page}, info) => {
    await page.setViewportSize({width, height:width < 700 ? 844 : 800})
    await page.emulateMedia({reducedMotion:'reduce'})
    const calls = await fixture(page)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    const inspect = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS === '1') {
        await page.screenshot({path:info.outputPath(`${name}.png`), animations:'disabled'})
      }
    }
    await page.goto(origin+'/app')
    await expect(page.getByText('Записей за последние 30 дней: 125.', {exact:false})).toBeVisible()
    expect(calls.filter(s => s === '/v2/stats/conversations')).toHaveLength(1)
    expect(calls).not.toContain('/v2/conversations')
    await inspect('home')
    const transfer = await page.evaluateHandle(() => {
      const d = new DataTransfer()
      d.items.add(new File(['fixture'], 'Встреча.wav', {type:'audio/wav'}))
      return d
    })
    await page.dispatchEvent('body','dragenter',{dataTransfer:transfer})
    await expect(page.getByText('Добавьте аудио или видео')).toBeVisible()
    await page.dispatchEvent('body','drop',{dataTransfer:transfer})
    await expect(page.getByRole('button',{name:'Расшифровать',exact:true})).toBeEnabled()
    await expect(page.getByLabel('Шаблон протокола')).toHaveValue('0')
    await inspect('upload')
    await page.goto(origin+'/app/conversations')
    await page.getByRole('link',{name:record.title}).click()
    const sheet = page.getByRole('article',{name:'Протокол OpenLife'})
    await expect(sheet).toContainText(quote)
    await expect(page.locator('audio')).toHaveAttribute('src',`/api/v2/meetings/${id}/audio`)
    expect(calls.some(s => s.endsWith('/audio'))).toBe(false)
    await inspect('protocol')
    const tools = page.getByRole('button', {name:'Форматы и действия'})
    await expect(page.getByRole('button',{name:'Удалить протокол',exact:true})).toBeHidden()
    await tools.click()
    await expect(page.getByRole('button',{name:'Удалить протокол',exact:true})).toBeVisible()
    await page.getByLabel('Что скачать').selectOption('transcript')
    await expect(page.getByLabel('Формат экспорта')).toHaveValue('txt')
    await tools.click()
    await sheet.getByRole('button',{name:/Источник.*0:02/}).click()
    await expect.poll(() => page.locator('audio').evaluate(el => el.currentTime)).toBeGreaterThan(2)
    await page.getByRole('tab',{name:'Протокол',exact:true}).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab',{name:'Расшифровка'})).toBeFocused()
    await expect(page.getByRole('tabpanel',{name:'Расшифровка'})).toContainText(quote)
    await inspect('transcript')
    await page.goto(origin+'/app/settings')
    await expect(page.getByRole('heading',{name:'Устройства'})).toBeVisible()
    expect(calls).not.toContain('/v1/auth/sessions')
    await inspect('settings')
    const picker = page.getByLabel('Раздел настроек')
    if (await picker.isVisible()) await picker.selectOption('Безопасность')
    else await page.getByRole('button',{name:'Безопасность'}).click()
    await expect(page.getByText('Второй вход')).toBeVisible()
    await page.getByRole('button',{name:'Закрыть все сессии, кроме этой'}).click()
    await expect(page.getByText('Второй вход')).toHaveCount(0)
    await expect(page.getByText('Тестовый браузер')).toBeVisible()
    expect(calls).not.toContain('/v1/auth/logout')
    expect(errors).toEqual([])
  })
}
