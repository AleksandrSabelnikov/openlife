import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { CORPUS } from './helpers'

const url = process.env.OPENLIFE_E2E_URL ?? 'http://localhost:8080'

// Session bootstrap without the entry screen: register through the API (the
// disposable QA stack has no SMTP, so no e-mail code is required), grant the
// processing consent, skip onboarding, then seed the persisted session.
async function bootstrap(page: Page): Promise<string> {
  const email = `${randomUUID()}@qa.example.test`
  const password = randomUUID()
  const res = await page.request.post(`${url}/api/v1/auth/register`, { data: { email, password } })
  expect(res.status(), res.statusText()).toBe(201)
  const token = (await res.json()).access_token
  const auth = { Authorization: `Bearer ${token}` }
  const prefs = await (await page.request.get(`${url}/api/v1/settings/privacy`, { headers: auth })).json()
  const consent = await page.request.put(`${url}/api/v1/settings/consent`, { headers: auth, data: { accepted: true, policy_version: prefs.policy_version } })
  expect(consent.status()).toBe(200)
  // Remote ASR (TailnetWhisper) is the only working ASR path; it needs an
  // explicit per-user consent grant, otherwise the pipeline bails out.
  const asrCfg = (await (await page.request.get(`${url}/api/v2/asr/config`, { headers: auth })).json()) as { available: boolean; scope: string | null }
  if (asrCfg.available && asrCfg.scope) {
    const asr = await page.request.put(`${url}/api/v2/asr/consent`, { headers: auth, data: { accepted: true, scope: asrCfg.scope } })
    expect(asr.status(), JSON.stringify(await asr.json().catch(() => null))).toBe(200)
  }
  const onboard = await page.request.put(`${url}/api/v1/settings/onboarding`, { headers: auth, data: { step: 4 } })
  expect(onboard.status()).toBe(200)
  await page.addInitScript(t => localStorage.setItem('openlife.session', JSON.stringify({ token: t })), token)
  return token
}

// Merge item 1: the conversation page is the full meetings workspace
// (line editor, speakers, protocol builder, history, analysis, exports).
test('conversation page = workspace: edit, protocol builder, speakers, history, ask', async ({ page }) => {
  // 240 s of that is the ready wait (real ASR + embeddings on the A30 node);
  // the rest is the workspace UI pass, including LLM calls that share the
  // H100 with production traffic and can stretch several minutes.
  test.setTimeout(300000)
  page.setDefaultTimeout(20000)
  const shots = '/tmp/opencode/workspace-smoke'
  const token = await bootstrap(page)
  await page.goto(`${url}/app/upload`)
  const file = `${CORPUS}ru_meeting.wav`
  // Step 0: meeting details.
  await page.locator('input[type="file"]').setInputFiles(file)
  await page.getByRole('button', {name:'Настроить', exact:true}).click()
  await expect(page.getByRole('heading', { name: 'Детали встречи.' })).toBeVisible()
  await page.getByLabel('Название').fill('QA Workspace')
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  // Step 1: participants and analysis (template list must load first).
  await expect(page.getByRole('heading', { name: 'Участники и анализ.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Далее', exact: true })).toBeEnabled({ timeout: 15000 })
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  // Step 2: the recording.
  await expect(page.getByRole('heading', { name: 'Всё готово к обработке.' })).toBeVisible()
  await expect(page.locator('input[type="file"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Начать обработку' })).toBeEnabled({ timeout: 15000 })
  let id: string | undefined
  try {
    const receipt = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/v2/meetings/upload'))
    await page.getByRole('button', { name: 'Начать обработку' }).click()
    const created = await receipt
    expect(created.status()).toBe(201)
    // Read the id from the list (newest first); the panel stays on the page.
    const rows = (await (await page.request.get(`${url}/api/v1/recordings`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string }[]
    id = rows[0].id

    // Ready: the upload panel shows the auto-draft, then open the conversation card.
    await page.getByRole('button', { name: 'Открыть карточку разговора' }).click({timeout:240000})
    await expect(page).toHaveURL(/\/app\/conversations\/[0-9a-f-]+/)
    // On the card the draft sits on the Протокол tab with the generator below it.
    await expect(page.getByRole('heading', { name: 'Протокол · Стандарт' })).toBeVisible({ timeout: 30000 })
    await page.screenshot({ path: `${shots}/1-protocol-draft.png` })

    // The five workspace tabs exist.
    for (const name of ['Протокол', 'Расшифровка', 'Задачи и моменты', 'Спикеры', 'История']) {
      await expect(page.getByRole('tab', { name })).toBeVisible()
    }

    // Header actions: export format select + Скачать + archive.
    await expect(page.getByLabel('Формат экспорта')).toBeVisible()
    await expect(page.getByRole('button', { name: /Скачать/ }).first()).toBeVisible()

    // Transcript tab: player, editable lines, bulk selection.
    await page.getByRole('tab', { name: 'Расшифровка' }).click()
    await expect(page.locator('.player-play').first()).toBeVisible()
    const lines = page.locator('.transcript-line.editable')
    await expect(lines.first()).toBeVisible({ timeout: 30000 })
    const count = await lines.count()
    const words = await lines.first().locator('.t-text').textContent()
    expect(count).toBeGreaterThan(1)
    await lines.nth(0).locator('.t-check').check()
    await lines.nth(1).locator('.t-check').check()
    const selBar = page.getByRole('group', { name: 'Действия с выбранными репликами' })
    await expect(selBar.getByText('Выбрано: 2')).toBeVisible()
    await selBar.getByLabel('Группа спикера').fill('Группа-Б')
    await selBar.getByRole('button', { name: 'Сменить спикера' }).click()
    await expect(lines.first()).toContainText('Группа-Б')
    await page.screenshot({ path: `${shots}/2-transcript-selection.png` })

    // Protocol builder: generate from template, edit, save draft.
    await page.getByRole('tab', { name: 'Протокол' }).click()
    await expect(page.getByRole('heading', { name: 'Протокол · Стандарт' })).toBeVisible()
    const sheet = page.getByRole('article', {name:'Протокол OpenLife'})
    await expect(sheet.getByText('OpenLife',{exact:true})).toBeVisible()
    await expect(sheet.getByRole('heading', {name:'03 / Принятые решения'})).toBeVisible()
    await expect(sheet.getByRole('heading', {name:'05 / Открытые вопросы'})).toBeVisible()
    const builder = page.locator('.wc-section')
    await expect(page.locator('.status-pill.draft')).toHaveText('Черновик')
    await page.getByRole('button', {name:'Редактировать', exact:true}).click()
    await expect(builder.first()).toBeVisible({ timeout: 30000 })
    const revBefore = await page.locator('.wc-head .kicker').textContent()
    await page.getByLabel('Цель').fill('Согласовать план интеграции.')
    await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click()
    await expect(page.locator('.wc-head .kicker')).not.toHaveText(revBefore ?? 'НЕТ')
    await expect(sheet.getByText('Согласовать план интеграции.', {exact:true})).toBeVisible()
    await page.screenshot({ path: `${shots}/3-protocol-builder.png` })

    // Speakers tab: participant CRUD + mapping select. The «Группа-Б» group
    // assigned in the transcript step now appears as a voice group.
    await page.getByRole('tab', { name: 'Спикеры' }).click()
    await expect(page.getByText(/Голосовые группы/)).toBeVisible()
    await expect(page.getByText(/^Участники/)).toBeVisible()
    await page.getByRole('button', { name: 'Добавить', exact: true }).click()
    await page.getByLabel('Имя').fill('Ольга')
    await page.getByLabel('Должность').fill('Руководитель проекта')
    await page.getByLabel('Роль в совещании').fill('Председатель')
    await page.getByRole('button', { name: 'Применить', exact: true }).click()
    await expect(page.getByRole('button', { name: /Ольга/ })).toBeVisible({ timeout: 15000 })
    const mapping = page.locator('article select').first()
    await expect(mapping).toBeVisible()
    await mapping.selectOption({ label: 'Ольга' })
    await page.getByRole('button', { name: 'Готово', exact:true }).click()
    await expect(page.getByText('Проверка спикеров сохранена.')).toBeVisible()
    await page.screenshot({ path: `${shots}/4-speakers.png` })

    // History tab: the operations above are recorded.
    await page.getByRole('tab', { name: 'История' }).click()
    await expect(page.getByRole('button', { name: 'Отменить последнюю правку' })).toBeVisible()
    const histText = await page.getByText(/v\d+ · /).first().textContent()
    expect(histText).toBeTruthy()
    await page.screenshot({ path: `${shots}/5-history.png` })

    // Tasks tab: ask the meeting a question (extractive mode).
    await page.getByRole('tab', { name: 'Задачи и моменты' }).click()
    await expect(page.getByText('Спросить о встрече')).toBeVisible()
    const question = (words ?? '').trim().split(/\s+/).slice(0, 4).join(' ')
    await page.getByLabel('Вопрос о встрече').fill(question)
    await page.getByRole('button', { name: 'Спросить' }).click()
    await expect(page.locator('.task-row').first()).toBeVisible({ timeout: 30000 })

    // Export in a second format (srt) from the header.
    await page.getByLabel('Что скачать').selectOption('transcript')
    await page.getByLabel('Формат экспорта').selectOption('srt')
    const dl = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Скачать' }).first().click()
    const srt = await readFile((await (await dl).path())!)
    expect(srt.toString()).toContain('-->')
  } finally {
    // Bounded: the cleanup must not eat the test budget if the stack is slow.
    if (id) await page.request.delete(`${url}/api/v1/recordings/${id}`, { headers: { Authorization: `Bearer ${token}` }, timeout: 60000 })
  }
})
