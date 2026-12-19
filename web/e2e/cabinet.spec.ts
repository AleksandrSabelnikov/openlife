import {expect, test, type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'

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

async function fixture(page: Page, meetingTitle:string|null=record.title) {
  const calls: string[] = []
  const api: Record<string, unknown> = {
    '/v2/desktop/lock': {locked:false,minutes:0,biometric:false,available:false},
    '/v2/desktop/lock/activity': {locked:false,minutes:0,biometric:false,available:false},
    '/v1/settings/profile': {name: 'Алексей', email: 'demo@example.test', onboarding: 4},
    '/v1/settings/privacy': {accepted: true, retention_days: 30},
    '/v1/recordings/limits': {max_upload_bytes: 134217728, max_audio_seconds: 7200},
    '/v1/auth/sessions': [{current:true, user_agent:'Тестовый браузер'}, {current:false, user_agent:'Второй вход'}],
    '/v1/auth/logout-all': {status:'logged_out'},
    '/v2/devices': [], '/v2/notifications': {items:[], unread:0},
    '/v2/stats/conversations': {count:125, audio_seconds: 98520},
    '/v2/briefing': {
      hour:9,day:'2026-03-09',today:'2026-03-10',tomorrow:'2026-03-11',conversations:4,decisions:2,
      reminders:[
        {id:'a',recording_id:id,title:'Планёрка',description:'Согласовать макеты афиши',deadline:'2026-03-10',start:42,priority:'high'},
        {id:'b',recording_id:id,title:'Открытие выставки',description:'Передать материалы в печать',assignee:'Анна',deadline:'2026-03-11',start:81,priority:'normal'},
      ],
    },
    '/v2/conversations': [
      {...record, id:'exhibition', recorded_at:'2026-03-13T11:30:00Z', title:'Открытие выставки', speakers:2, tasks:3, duration_seconds:1265, bookmarked:true},
      {...record, id:'design', recorded_at:'2026-03-12T08:15:00Z', title:'Обсуждение макетов', speakers:3, tasks:2, duration_seconds:2330},
      {...record, id:'podcast', recorded_at:'2026-03-11T13:00:00Z', title:'Интервью для подкаста', speakers:2, duration_seconds:3125},
      record,
    ],
    '/v2/asr/config': {available:true, enabled:true},
    '/v2/chat/config': {external_consent_scope:null}, '/v2/meetings/templates': [spec],
    [`/v2/media/${id}/peaks`]: Array.from({length: 288}, (_, i) =>
      Math.abs(Math.sin(i * .076) * Math.sin(i * .48) * Math.cos(i * 1.77))),
    '/v2/meetings/tasks': [
      {id:'poster', meeting:'exhibition', title:'Открытие выставки', text:'Отправить афишу в печать',
        assignee:'Михаил', start:84, status:'in_progress', priority:'high'},
      {id:'layout', meeting:'design', title:'Обсуждение макетов', text:'Согласовать обложку каталога',
        assignee:'Анна', start:137, status:'accepted'},
      {id:'plan', meeting:id, title:record.title, text:'Отправить план команды',
        assignee:'Анна', start:2, status:'suggested'},
    ],
    [`/v2/activity/${id}`]: {record, run_id:'fixture', generation:1, sequence:1, events:[]},
    [`/v2/conversations/${id}`]: {...record, speakers:[], tasks:[], insights:[]},
    [`/v2/meetings/${id}`]: {...record, title:meetingTitle, date, duration:8, version:1,
      info:{description:'', analysis:true, tracks:[], template_spec:spec},
      participants:[], mapping:{}, tasks:[], analysis:[], comments:[], turns:[],
      rows:[{id:'row', text:quote, speaker:'Анна', start:2, end:6, sources:['row'], anchor:'row'}],
      protocol:{status:'draft', fields:{'Краткое содержание':quote, 'Решения':quote},
        refs:{'Краткое содержание':[{text:quote,source:'row',start:2}],'Решения':[{text:quote, source:'row', start:2}]}}},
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

test('запись без названия получает заголовок и имя файла при скачивании протокола',async({page})=>{
  await fixture(page,null)
  await page.route(`**/api/v2/activity/${id}`,route=>route.fulfill({json:{
    record:{...record,title:null},run_id:'fixture',generation:1,sequence:1,events:[]
  }}))
  await page.route(`**/api/v2/meetings/${id}/export/docx*`,route=>route.fulfill({body:'fixture'}))
  await page.goto(`${origin}/app/conversations/${id}`)
  await expect(page.locator('.protocol-title')).toContainText('Разговор от')
  const download=page.waitForEvent('download')
  await page.getByRole('button',{name:'Скачать',exact:true}).click()
  expect((await download).suggestedFilename()).toMatch(/^Разговор от .+ — Протокол\.docx$/)
})

test('хронология переключает месяц, сохраняет фильтр и открывает таймкод',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:320,height:780})
  const event={id:'a',track:'task',at:'2026-03-10T10:00:00Z',label:'Проверить бюджет',recording_id:id,segment_id:'s',start:42,status:'accepted'}
  await page.route('**/api/v2/life/timeline?*',route=>{
    const search=new URL(route.request().url()).searchParams
    const items=Date.parse(search.get('since')!)>Date.parse(event.at)?[]:search.get('track')==='task'?[event]:
      [event,{...event,id:'b',track:'memory'}]
    return route.fulfill({json:{items,next:null}})
  })
  await page.goto(`${origin}/app/timeline?period=month&date=2026-03-31`)
  await expect(page.locator('.life-entry')).toHaveCount(1)
  await page.getByLabel('Тип события').selectOption('task')
  await page.getByRole('button',{name:'Следующий период'}).click()
  await expect(page.getByText(/За этот период событий нет/)).toBeVisible()
  await expect(page.getByLabel('Дата хронологии')).toHaveValue('2026-04-01')
  await page.getByRole('button',{name:'Предыдущий период'}).click()
  await expect(page.getByLabel('Тип события')).toHaveValue('task')
  await page.locator('.life-entry').click()
  await expect(page).toHaveURL(/tab=transcript&t=42/)
})

test('напоминания откладываются отдельно от уведомлений и ведут к цели', async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  const task={id:'task1',kind:'task',days:0,text:'Проверить бюджет',recording_id:id,start:42}
  const goal={id:'goal1',kind:'goal',text:'Открыть выставку'}
  let items=[task,goal]
  await page.route('**/api/v2/reminders?*',route=>route.fulfill({json:items}))
  await page.route('**/api/v2/reminders/snooze?*',route=>{
    expect(route.request().postDataJSON()).toEqual({id:'task1',kind:'task',days:1})
    items=[goal]
    return route.fulfill({json:items})
  })
  await page.route('**/api/v2/personal',route=>route.fulfill({json:{enabled:true,items:[{...goal,archived:false,topic:''}]}}))
  await page.goto(`${origin}/app`)
  await page.getByRole('button',{name:/Уведомления, напоминаний: 2/}).click()
  await expect(page.getByText('Срок сегодня · 0:42')).toBeVisible()
  await page.locator('.bell-reminder').first().getByText('До завтра').click()
  await expect(page.locator('.bell-reminder')).toHaveCount(1)
  await page.getByRole('menuitem',{name:/Пересмотреть цель/i}).click()
  await expect(page.locator('.personal-focus')).toContainText(goal.text)
})

test('фоновый режим Desktop предлагает Mini один раз и не включает запись',async({page})=>{
  await fixture(page)
  await page.route('**/api/v1/settings/profile',r=>r.fulfill({json:{id:'fixture-owner',onboarding:4}}))
  await page.addInitScript(()=>{
    let launch=false
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{
      invoke:async(command:string,{action}:{action:string})=>{
        const data=document.documentElement.dataset
        if(command==='desktop_mode'){data.mode=action;return}
        if(command!=='background')throw Error()
        if(action==='enable'||action==='disable')launch=action==='enable'
        if(action==='activity'){data.probes=String(Number(data.probes||0)+1);return true}
        if(action==='notify')data.notifications=String(Number(data.notifications||0)+1)
        return launch
      }
    }})
    navigator.mediaDevices.getUserMedia=async()=>{document.documentElement.dataset.mic='opened';throw Error()}
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const launch=page.getByRole('switch',{name:'Автозапуск'})
  const hints=page.getByRole('switch',{name:'Напоминать о записи'})
  const html=page.locator('html')
  await expect(launch).toBeEnabled()
  await expect(launch).not.toBeChecked()
  await launch.click()
  await expect(launch).toBeChecked()
  await expect(hints).not.toBeChecked()
  await expect(html).not.toHaveAttribute('data-probes',/.+/)
  await launch.click()
  await expect(launch).not.toBeChecked()
  await hints.click()
  await expect(hints).toBeChecked()
  if(process.env.OPENLIFE_BACKGROUND_SCREENSHOT)await page.locator('.background-settings').screenshot({path:process.env.OPENLIFE_BACKGROUND_SCREENSHOT,animations:'disabled'})
  await expect(html).toHaveAttribute('data-notifications','1',{timeout:8000})
  await page.locator('.call-hint').getByRole('button',{name:'Открыть Mini'}).click()
  await expect(page.locator('.ol-mini')).toHaveAttribute('data-state','idle')
  await expect(html).toHaveAttribute('data-probes','4',{timeout:8000})
  await expect(html).toHaveAttribute('data-notifications','1')
  await expect(html).not.toHaveAttribute('data-mic','opened')
  await page.locator('.mini-expand').click()
  await hints.click()
  await expect(hints).not.toBeChecked()
})

test('обновления Desktop включаются явно и отменяются без выхода',async({page})=>{
  await fixture(page)
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const actions:string[]=[]
  const status={current:'0.5.0',automatic:false,can_install:true,state:'idle',size:178000000,latest:''}
  await page.route('**/api/v2/desktop/updates**',r=>{
    if(r.request().method()==='POST'){
      const action=r.request().url().split('/').pop()!
      actions.push(action)
      if(action==='enable') Object.assign(status,{automatic:true,state:'ready',latest:'v0.5.1'})
      if(action==='cancel') status.state='available'
      if(action==='disable') status.automatic=false
    }
    return r.fulfill({json:status})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  await expect(panel.getByText(/Проверка вручную/)).toBeVisible()
  expect(actions).toEqual([])
  await panel.getByRole('button',{name:'Включить автообновления'}).click()
  await expect(panel.getByRole('status')).toContainText('установится при выходе')
  if(process.env.OPENLIFE_UPDATE_SCREENSHOT)await panel.screenshot({path:process.env.OPENLIFE_UPDATE_SCREENSHOT})
  await panel.getByRole('button',{name:'Отменить'}).click()
  await expect(panel.getByRole('button',{name:/Скачать и установить/})).toBeVisible()
  await panel.getByRole('button',{name:'Отключить автообновления'}).click()
  await expect(panel.getByText(/Проверка вручную/)).toBeVisible()
  expect(actions).toEqual(['enable','cancel','disable'])
})

test('загрузка Whisper не переключает модель и не выдаёт согласие',async({page})=>{
  const calls=await fixture(page)
  let active='tiny',installed=false
  let downloaded=false,enabled=false
  await page.route('**/api/v2/desktop/whisper/speakers',route=>{
    expect(route.request().method()).toBe('POST')
    downloaded=true
    return route.fulfill({json:{accepted:true}})
  })
  await page.route('**/api/v2/desktop/speakers?*',route=>{
    expect(route.request().method()).toBe('PUT')
    enabled=new URL(route.request().url()).searchParams.get('enabled')==='true'
    return route.fulfill({json:{enabled}})
  })
  await page.route('**/api/v2/model-key',route=>route.fulfill({json:{desktop:true,enabled:true,models:[]}}))
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{active,speakers:{installed:downloaded,enabled,size:33492848},models:[
    {name:'tiny',installed:true,size:0},{name:'base',installed,size:207557382},
    {name:'small',installed:false,size:639387718},{name:'medium',installed:false,size:1931372882},
  ]}}))
  await page.route('**/api/v2/desktop/whisper/base',route=>{
    if(route.request().method()==='POST')installed=true
    if(route.request().method()==='PUT' && installed)active='base'
    return route.fulfill({json:{}})
  })
  await page.setViewportSize({width:390,height:844})
  await page.goto(`${origin}/app/settings?section=models`)
  const section=page.locator('.whisper-settings')
  await expect(section.getByText('Whisper Medium')).toBeVisible()
  await expect.poll(()=>section.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  if(process.env.OPENLIFE_WHISPER_SCREENSHOT)await section.screenshot({path:process.env.OPENLIFE_WHISPER_SCREENSHOT})
  await section.getByRole('button',{name:'Скачать Whisper Base'}).click()
  const select=section.getByRole('button',{name:'Выбрать Whisper Base'})
  await expect(select).toBeVisible()
  expect(active).toBe('tiny')
  await select.click()
  await expect(section.locator('.whisper-row').filter({hasText:'Whisper Base'})).toContainText('Выбрана')
  const voices=section.locator('.whisper-speakers')
  await voices.getByRole('button',{name:'Скачать'}).click()
  await expect(voices.getByText('Выключено')).toBeVisible()
  await voices.getByRole('button',{name:'Включить'}).click()
  await expect(voices.getByText('Включено')).toBeVisible()
  await voices.getByRole('button',{name:'Выключить'}).click()
  await expect(voices.getByText('Выключено')).toBeVisible()
  expect(active).toBe('base')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
})

test('Desktop возобновляет загрузку Qwen, выбор и разрешения остаются отдельными',async({page})=>{
  const calls=await fixture(page)
  let state='idle',active=false
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{models:[]}}))
  await page.route('**/api/v2/model-key',route=>{
    if(route.request().method()==='PUT'){
      expect(route.request().postDataJSON()).toEqual({provider:'builtin',key:''})
      active=true
    }
    return route.fulfill({json:{desktop:true,builtin:true,enabled:true,provider:active?'builtin':null,models:[]}})
  })
  await page.route('**/api/v2/desktop/ai**',route=>{
    if(route.request().method()==='POST')state=state==='paused'?'done':'downloading'
    if(route.request().method()==='DELETE')state='paused'
    return route.fulfill({json:{installed:state==='done',size:2520000000,partial:state==='paused'?42:0,
      job:state==='downloading'?{state,received:1260000000}:null}})
  })
  await page.setViewportSize({width:360,height:800})
  await page.goto(`${origin}/app/settings?section=models`)
  const card=page.locator('.builtin-ai')
  const click=(name:string)=>card.getByRole('button',{name,exact:true}).click()
  await click('Скачать')
  await expect(card).toContainText('50 %')
  await click('Отменить')
  await click('Продолжить')
  await expect(card.getByRole('button',{name:'Использовать'})).toBeVisible()
  expect(active).toBe(false)
  await click('Использовать')
  await expect(card).toContainText('Выбрана')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
  expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})

test('Desktop подключает Ollama без ключа и не выдаёт разрешения при подключении',async({page})=>{
  const calls=await fixture(page)
  let attempts=0
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{models:[]}}))
  await page.route('**/api/v2/model-key',route=>{
    const req=route.request()
    if(req.method()==='PUT'){
      expect(req.postDataJSON()).toEqual({provider:'ollama',key:''})
      if(++attempts===1)return route.fulfill({status:503,json:{detail:'local_ollama_offline'}})
    }
    const connection={provider:'ollama',models:['demo:3b'],analysis:'demo:3b'}
    return route.fulfill({json:{desktop:true,ollama:true,enabled:true,models:[],
      provider:attempts===2?'ollama':null,connections:attempts===2?[connection]:[]}})
  })
  await page.goto(`${origin}/app/settings?section=models`)
  const connect=page.getByRole('button',{name:'Подключить Ollama'})
  await connect.click()
  await expect(page.getByText(/Запустите Ollama на этом компьютере/)).toBeVisible()
  await connect.click()
  await expect(page.getByRole('combobox',{name:'Анализ и протоколы'})).toHaveValue('demo:3b')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
})

test('личный ключ проверяется, очищается после ошибки и не включает разрешения', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:680})
  let connected=false
  await page.route('**/api/v2/model-key', route=>{
    const req=route.request()
    if(req.method()==='PUT'){
      if(req.postDataJSON().key!=='sample')return route.fulfill({status:422,json:{detail:'invalid_model_key'}})
      connected=true
    }
    if(req.method()==='DELETE')connected=false
    return route.fulfill({json:{enabled:true,connected,models:connected?['test-model']:[],speech:'whisper'}})
  })
  await page.goto(`${origin}/app/settings?section=models`)
  const input=page.getByLabel('API-ключ')
  const save=page.getByRole('button',{name:'Проверить и подключить'})
  await input.fill('bad')
  await save.click()
  await expect(page.getByText(/Groq не принял ключ/)).toBeVisible()
  await expect(input).toHaveValue('')
  await input.fill('sample')
  await save.click()
  await expect(page.getByText(/Чат · test-model/)).toBeVisible()
  await expect(input).toHaveCount(0)
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
  page.once('dialog',d=>d.accept())
  await page.getByRole('button',{name:'Удалить ключ'}).click()
  await expect(input).toHaveValue('')
})

test('мой день сохраняет дату, фильтрует поручения и открывает исходную реплику', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  await page.route('**/api/v2/day?*', route => {
    const params = new URL(route.request().url()).searchParams
    const filled = params.get('date') === '2026-03-10' && params.get('highlights') === 'true' && params.has('tz')
    return route.fulfill({json:{
      conversations:filled ? [record] : [], stats:{audio_seconds:8, tasks_confirmed:0, tasks_suggested:1},
      highlights:filled ? [
        {id:'a', recording_id:id, kind:'decision', status:'decision', start:2, label:'Срок согласован', quote},
        {id:'b', recording_id:id, kind:'task', status:'suggested', start:2, label:'Отправить план', quote},
      ] : [],
    }})
  })
  await page.goto(origin+'/app/day?date=2026-03-10')
  await expect(page.getByText('Срок согласован')).toBeVisible()
  await page.getByRole('button',{name:'Предыдущий день'}).click()
  await expect(page.getByText('За этот день нет записей')).toBeVisible()
  await page.goBack()
  await page.getByRole('button',{name:'Поручения',exact:true}).click()
  await expect(page.getByText('Срок согласован')).toHaveCount(0)
  await expect(page.getByText('Отправить план',{exact:true})).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('link',{name:/0:02/}).click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('сравнение встреч показывает отмену, даты и переход к каждой реплике',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:390,height:844})
  const claims=['Решили запустить сайт 15 марта','Запуск перенесли на 20 марта','Запуск отменили'].map((text,i)=>({
    text,stage:['decision','move','cancel'][i],title:`Планирование ${i+1}`,recorded_at:`2026-03-0${i+1}T12:00:00Z`,
    source:{recording_id:`${id.slice(0,-1)}${i}`,segment_id:`s${i}`,start:i*12,quote:text},
  }))
  await page.route('**/api/v2/chat',route=>route.fulfill({contentType:'text/event-stream',
    body:`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims,answer:'В репликах есть отмена — актуальный срок нужно уточнить'})}\n\n`}))
  await page.goto(origin+'/app/ask')
  const field=page.getByLabel('Вопрос по разговорам')
  await field.fill('Как менялся срок запуска сайта за последние три встречи?')
  await field.press('Enter')
  const steps=page.locator('.ask-step')
  await expect(steps).toHaveCount(3)
  await expect(steps.last()).toContainText('Отмена')
  for(const [i,claim] of claims.entries()){
    await expect(steps.nth(i)).toContainText(`Планирование ${i+1} · 0${i+1}.03.2026`)
    await expect(steps.nth(i)).toHaveAttribute('href',`/app/conversations/${claim.source.recording_id}?tab=transcript&t=${i*12}`)
  }
})

test('карточка участника ограничивает поиск, диалог можно продолжить или начать заново',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:390,height:844})
  const key='a'.repeat(64)
  const thread='0e4b7dea-0b53-4a09-8875-c9e7afd3ddf2'
  const claim={text:quote,source:{recording_id:id,segment_id:'s',start:3,quote}}
  await page.route('**/api/v2/connections/people*',route=>route.fulfill({json:route.request().url().includes('?key=')?
    {records:[{id,title:'План команды',date}],tasks:[],points:[{recording_id:id,text:quote,start:3,tags:['decision']}]}
    :[{id:key,name:'Анна Иванова',count:1,latest:date}]}))
  await page.route('**/api/v2/chat/history?*',route=>route.fulfill({json:[{
    id:'entry',created_at:date,question:'Кто отправит план?',thread_id:thread,context:{connection:key},
    claims:[claim],kind:'grounded',
  }]}))
  const bodies:Record<string,unknown>[]=[]
  await page.route('**/api/v2/chat',route=>{
    bodies.push(route.request().postDataJSON())
    return route.fulfill({contentType:'text/event-stream',body:`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims:[claim]})}\n\n`})
  })
  await page.goto(origin+'/app/people')
  await page.getByRole('button',{name:/Анна Иванова/}).click()
  await expect(page.getByRole('link',{name:/Решили отправить/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=3`)
  await page.getByText('Спросить по этим разговорам').click()
  const field=page.getByLabel('Вопрос по разговорам')
  await field.fill('Что решили?')
  await field.press('Enter')
  await expect(page.locator('.ask-quote')).toContainText(quote)
  expect(bodies[0].connection).toBe(key)
  await page.getByRole('button',{name:'История',exact:true}).click()
  await page.locator('.ask-history summary').click()
  await page.getByText('Продолжить диалог').click()
  await field.fill('А когда?')
  await field.press('Enter')
  await expect(page.locator('.ask-quote')).toHaveCount(2)
  expect(bodies[1]).toMatchObject({connection:key,thread_id:thread,previous_questions:['Кто отправит план?']})
  await page.getByText('Новый чат').click()
  await expect(page.locator('.ask-quote')).toHaveCount(0)
  await expect(page.getByText('Выбранные разговоры')).toHaveCount(0)
})

test('общая тема связывает цитаты и переносит в чат черновик с периодом', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:740})
  await page.route('**/api/v2/day?*',route => route.fulfill({json:{
    conversations:[record,{...record,id:'previous',recorded_at:'2026-03-09T12:00:00Z'}],
    stats:{audio_seconds:16,tasks_confirmed:0},digest:[],themes:[{word:'выставка',count:2}],
    threads:{выставка:[
      {recording_id:'previous',segment_id:'a',kind:'open_question',quote:'Когда выставка?',start:3},
      {recording_id:id,segment_id:'b',kind:'decision',quote:'Решили открыть выставку в мае.',start:6},
    ]},
  }}))
  await page.goto(origin+'/app/day?date=2026-03-10&view=digest&period=week')
  await page.getByRole('button',{name:/выставка 2/}).click()
  await expect(page.locator('.topic-thread a')).toHaveCount(2)
  await expect(page.locator('.topic-thread a').first()).toContainText('Вопрос · Когда выставка?')
  await expect(page.locator('.topic-thread a').last()).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=6`)
  await page.getByRole('button',{name:'Спросить по теме'}).click()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue('Что обсуждали по теме «выставка»?')
  await expect(page.getByLabel('Период поиска')).toHaveValue('2026-03-10:week')
  expect(calls).not.toContain('/v2/chat')
  expect(decodeURI(page.url())).not.toContain('выставка')
})

test('итоги дня отделяют предложения от поручений и запрашивают AI только по кнопке', async ({page,context}) => {
  await fixture(page)
  await context.grantPermissions(['clipboard-write','clipboard-read'])
  let requests = 0
  await page.route('**/api/v2/day?*', route => route.fulfill({json:{
    conversations:[record], stats:{audio_seconds:8,tasks_confirmed:1,tasks_suggested:1}, ai_allowed:true,
    digest:[
      {id:'a',recording_id:id,kind:'task',status:'accepted',assignee:'Анна',deadline:'2026-03-13',start:2,label:'Отправить план',quote},
      {id:'b',recording_id:id,kind:'task',status:'suggested',start:2,label:'Обсудить сроки',quote},
      {id:'c',recording_id:id,kind:'question',status:'open_question',start:2,label:'Какой тираж?',quote},
    ],
  }}))
  await page.route('**/api/v2/day/focus?*', route => {
    requests++
    return route.fulfill({json:{ids:['c']}})
  })
  await page.goto(origin+'/app/day?date=2026-03-10')
  await page.getByRole('button',{name:'Итоги дня'}).click()
  await expect(page.locator('.day-digest section').filter({hasText:'На рассмотрении'})).toContainText('Обсудить сроки')
  await expect(page.getByText('Принято · Анна · до 13.03.2026')).toBeVisible()
  const task = page.locator('.day-digest section').filter({hasText:'Что предстоит сделать'})
  await task.getByText('Реплика',{exact:true}).click()
  await expect(task.locator('blockquote')).toHaveText(quote)
  await expect(task.getByRole('link')).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=2`)
  await page.getByRole('button',{name:'Скопировать итоги'}).click()
  await expect(page.getByText('Скопировано')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Какой тираж? · План команды · 0:02')
  expect(requests).toBe(0)
  await page.getByRole('button',{name:'Выделить главное с AI'}).click()
  await expect(page.locator('.day-digest section').first()).toContainText('Какой тираж?')
  await expect(page.getByText('Какой тираж?',{exact:true})).toHaveCount(1)
  expect(requests).toBe(1)
})

test('приветствие, обзор пятницы и новые записи не требуют совпадений в репликах', async ({page}) => {
  const calls = await fixture(page)
  await page.clock.setFixedTime(new Date(2026, 2, 15, 12))
  await page.route('**/api/v2/day?*', route => {
    expect(new URL(route.request().url()).searchParams.get('date')).toBe('2026-03-13')
    return route.fulfill({json:{conversations:[{...record, recorded_at:'2026-03-13T10:00:00Z'}],stats:{tasks_confirmed:2}}})
  })
  await page.goto(origin+'/app/ask')
  const field = page.getByLabel('Вопрос по разговорам')
  for (const [question, answer] of [['привет','Привет!'], ['как дела','Всё хорошо'], ['Привет, как у тебя дела?', 'Всё хорошо'], ['что было в пятницу','13 марта'], ['так друже что нового','Открытие выставки']]) {
    await field.fill(question)
    await field.press('Enter')
    await expect(page.locator('.ask-turn').last().locator('.ask-reply')).toContainText(answer)
  }
  await expect(page.getByRole('link',{name:'Открыть итоги дня'})).toHaveAttribute('href','/app/day?date=2026-03-13&view=digest')
  expect(calls).not.toContain('/v2/chat')
})

test('план дня связывает обещание с задачей и встречей без запроса к модели',async ({page})=>{
  const calls = await fixture(page)
  await page.setViewportSize({width:360,height:740})
  const starts = new Date(2026,2,10,14,30).toISOString()
  await page.route('**/api/v2/briefing/today?*',route=>route.fulfill({json:{
    today:'2026-03-10',
    reminders:[{id:'a',recording_id:id,start:42,description:'Отправлю макеты',deadline:'2026-03-10'}],
    pending:[{task_id:'a',recording_id:id,start:42,text:'Отправлю макеты',recipient:'Анне',deadline:'2026-03-10'},
      {task_id:null,recording_id:id,start:73,text:'Проверю смету',deadline:null,status:'suggested'}],
    appointments:[{id:'demo',title:'Презентация',starts}],
  }}))
  await page.goto(origin+'/app/ask')
  await page.getByRole('button',{name:'Что мне сегодня нужно сделать?'}).click()
  const field = page.getByLabel('Вопрос по разговорам')
  await field.press('Enter')
  await expect(page.getByRole('link',{name:/Отправлю макеты/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=42`)
  await expect(page.locator('.ask-reply')).toContainText('Кому: Анне')
  await expect(page.getByRole('link',{name:/Без срока.*Проверю смету/})).toBeVisible()
  await expect(page.getByRole('link',{name:/14:30.*Презентация/})).toHaveAttribute('href','/app/day?calendar=1&event=demo')
  expect(calls).not.toContain('/v2/chat')
})

test('открытые обещания видны до первой записи дня, чат учитывает местный понедельник без AI',async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:680})
  await page.clock.setFixedTime(new Date(2026,2,15,12))
  const plan = {truncated:false,items:[{recording_id:id,segment_id:'x',task_id:'t',version:7,start:15,observed_at:date,
    text:'Я отправлю афишу до среды.',status:'suggested',title:'Выставка',deadline:null}]}
  let done = false
  await page.route(`**/api/v2/meetings/${id}/changes`,route => {
    const body = route.request().postDataJSON()
    expect(body).toMatchObject({op:'task',version:plan.items[0].version,data:{id:'t'}})
    if (body.data.patch.status === 'accepted') {
      plan.items[0].status = 'accepted'
      plan.items[0].version++
    } else if (body.data.patch.status === 'done') done = true
    return route.fulfill({json:{}})
  })
  await page.route('**/api/v2/day?*',route => {
    expect(new URL(route.request().url()).searchParams.get('plan')).toBe('true')
    return route.fulfill({json:{conversations:[],stats:{},plan:done ? {items:[]} : plan}})
  })
  await page.goto(origin+'/app/day')
  await expect(page.getByRole('link',{name:/Я отправлю афишу/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=15`)
  await page.getByRole('button',{name:'Принять',exact:true}).click()
  await expect(page.getByRole('button',{name:'Выполнено'})).toBeVisible()
  await page.route('**/api/v2/memory/commitments?*',route => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('since')).toBe(new Date(2026,2,9).toISOString())
    expect(params.get('until')).toBe(new Date(2026,2,16).toISOString())
    return route.fulfill({json:plan})
  })
  await page.goto(origin+'/app/ask')
  await page.getByLabel('Вопрос по разговорам').fill('Что я обещал сделать на этой неделе?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-reply')).toContainText('Я отправлю афишу до среды')
  expect(calls).not.toContain('/v2/chat')
  await page.goto(origin+'/app/day')
  await page.getByRole('button',{name:'Выполнено'}).click()
  await expect.poll(() => done).toBe(true)
  await expect(page.getByRole('heading',{name:'За этот день нет записей'})).toBeVisible()
  await expect(page.locator('.day-promises')).toHaveCount(0)
})

test('история показывает цитаты и вставляет вопрос без повторного запроса к модели',async ({page}) => {
  const calls = await fixture(page)
  const question = 'Когда отправить план?'
  await page.route('**/api/v2/chat/history?*',route => route.fulfill({json:[{
    id:'h',question,created_at:date,claims:[{text:quote,source:{recording_id:id,start:2}}],
  }]}))
  await page.goto(origin+'/app/ask')
  await page.getByRole('button',{name:'История',exact:true}).click()
  const dialog = page.getByRole('dialog',{name:'История поиска по памяти'})
  await dialog.locator('summary').click()
  await expect(dialog.getByRole('link')).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=2`)
  await dialog.getByRole('button',{name:'Вставить вопрос'}).click()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue(question)
  expect(calls).not.toContain('/v2/chat')
})

test('поиск по памяти учитывает локальный день и открывает нужную запись', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  const queries: Record<string,unknown>[] = []
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v2/chat/config', route => route.fulfill({json:{allowed:true,models:['primary','second-model']}}))
  await page.route('**/api/v2/chat', async route => {
    expect(route.request().headers().accept).toBe('text/event-stream')
    queries.push(route.request().postDataJSON())
    await pending
    const claims = [
      {text:'Обсудили план.',title:'Планёрка',recorded_at:date,source:{recording_id:'other',segment_id:'x',start:2}},
      {text:quote,title:record.title,recorded_at:date,source:{recording_id:id,segment_id:'row',start:2}},
    ]
    const events = claims.map(c => `event: citation\ndata: ${JSON.stringify(c)}\n\n`)
    const answer = route.request().postDataJSON().mode === 'llm' ? 'План отправят в пятницу' : undefined
    events.push(`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims,answer})}\n\n`)
    return route.fulfill({contentType:'text/event-stream',body:events.join('')})
  })
  await page.goto(origin+'/app/ask?date=2026-03-10')
  await page.getByLabel('Вопрос по разговорам').fill('Что решили по плану?')
  await page.getByRole('button',{name:'Задать вопрос'}).click()
  await expect(page.getByRole('status',{name:'Подбираем ответ'})).toBeVisible()
  await expect(page.getByText('Что решили по плану?')).toBeVisible()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue('')
  release()
  await expect(page.locator('.ask-quote')).toHaveCount(2)
  await expect(page.locator('.ask-quote').last()).toContainText(quote)
  const bounds = await page.evaluate(() => ({
    since:new Date(2026,2,10).toISOString(), until:new Date(2026,2,11).toISOString(),
  }))
  expect(queries[0]).toMatchObject({mode:'extractive',...bounds})
  expect(queries[0]).not.toHaveProperty('model')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByLabel('Период поиска').selectOption('all')
  await page.getByRole('button',{name:'Выбрать модель'}).click()
  await page.getByRole('button',{name:'second-model'}).click()
  await page.getByLabel('Вопрос по разговорам').fill('Когда отправить план?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect.poll(() => queries.length).toBe(2)
  expect(queries[1].mode).toBe('llm')
  expect(queries[1].model).toBe('second-model')
  expect(queries[1]).not.toHaveProperty('since')
  await expect(page.locator('.ask-quote')).toHaveCount(4)
  await expect(page.locator('.ask-reply p')).toContainText('План отправят в пятницу')
  await page.getByLabel('Вопрос по разговорам').fill('А кто именно?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-quote')).toHaveCount(6)
  expect(queries[2].previous_questions).toEqual(['Когда отправить план?'])
  await page.getByRole('link',{name:/План команды/}).last().click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('заметки к файлу работают на телефоне без API и сохраняют время в TXT', async ({page}) => {
  const requests: string[] = []
  page.on('request', r => { if (r.url().includes('/api/')) requests.push(r.url()) })
  await page.setViewportSize({width:320,height:680})
  await page.goto(origin+'/example')
  await page.getByLabel('Локальный аудиофайл').setInputFiles({name:'Диктофон.wav',mimeType:'audio/wav',buffer:silentWav()})
  const audio = page.locator('#notebook audio')
  await expect(audio).toHaveJSProperty('duration',8)
  const slider = page.getByRole('slider',{name:'Позиция воспроизведения'})
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await expect(audio).toHaveJSProperty('currentTime',3)
  await page.getByLabel('Заметка',{exact:true}).fill('Макет')
  await audio.evaluate((el: HTMLAudioElement) => {el.currentTime = 6})
  await page.getByRole('button',{name:'Добавить заметку'}).click()
  await page.getByRole('button',{name:'Изменить заметку 0:03'}).click()
  await page.getByLabel('Текст заметки').fill('Отправить макет')
  await page.getByRole('button',{name:'Сохранить заметку'}).click()
  await page.getByRole('button',{name:'Удалить заметку 0:03'}).click()
  await expect(page.getByText('Отправить макет',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Вернуть',exact:true}).click()
  await page.getByRole('button',{name:'Назад на 10 секунд'}).click()
  await expect(audio).toHaveJSProperty('currentTime',0)
  await page.getByRole('button',{name:'0:03',exact:true}).click()
  await expect(audio).toHaveJSProperty('currentTime',3)
  const file = page.waitForEvent('download')
  await page.getByRole('button',{name:'Скачать заметки TXT'}).click()
  expect(await readFile(await (await file).path(),'utf8')).toContain('[0:03] Отправить макет')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(requests).toEqual([])
})

test('поиск с клавиатуры открывает нужную секунду и выделяет реплику', async ({page}) => {
  await fixture(page)
  await page.route('**/api/v2/search/global', route => route.fulfill({json:{
    conversations:[record], transcripts:[{recording_id:id,segment_id:'row',text:quote,start:2,end:6}],
  }}))
  await page.goto(origin+'/app')
  await expect(page.getByText('План команды').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox',{name:'Поисковый запрос'})
  await input.fill('план')
  await expect(page.getByRole('option')).toHaveCount(2)
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
  await expect(page.locator('audio').first()).toHaveJSProperty('currentTime',2)
  await page.getByRole('slider',{name:'Позиция воспроизведения'}).press('ArrowRight')
  await expect(page.locator('audio').first()).toHaveJSProperty('currentTime',3)
})

test('на телефоне дополнительные разделы доступны через плюс и закрываются по Escape', async ({page}) => {
  await fixture(page)
  await page.route('**/api/v2/day?*',route=>route.fulfill({json:{conversations:[],highlights:[]}}))
  await page.setViewportSize({width:320,height:640})
  await page.goto(origin+'/app')
  const nav = page.getByRole('navigation',{name:'Быстрая навигация'})
  const more = nav.getByRole('button',{name:'Все разделы'})
  await more.click()
  await expect(nav.getByRole('link',{name:'Мой день'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.click()
  await nav.getByRole('link',{name:'Мой день'}).click()
  await expect(page).toHaveURL(/\/app\/day$/)
  await expect(more).toHaveAttribute('aria-expanded','false')
  await expect(page.getByRole('button',{name:'Предыдущий день'})).toBeEnabled()
})

test('обещания на телефоне: от вопроса к срокам и исходной реплике', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:740})
  const item = {recording_id:id,segment_id:'x',start:2,observed_at:date,recipient:'Анне',
    text:'Я отправлю Анне макет',status:'accepted',title:'План команды',deadline:null}
  await page.route('**/api/v2/memory/commitments?*',route=>{
    const params = new URL(route.request().url()).searchParams
    expect(params.get('tz')).toBeTruthy()
    return route.fulfill({json:{items:params.get('due')==='today'?[]:[item],truncated:false}})
  })
  await page.goto(origin+'/app/ask')
  await page.getByLabel('Вопрос по разговорам').fill('Что и кому я обещал?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-reply')).toContainText('Кому: Анне')
  expect(calls).not.toContain('/v2/chat')
  await page.getByRole('link',{name:'Открыть обещания'}).click()
  await page.getByRole('button',{name:'Сегодня',exact:true}).click()
  await expect(page.getByText('Нет обещаний с таким сроком')).toBeVisible()
  await page.getByRole('button',{name:'Без срока'}).click()
  await page.reload()
  await expect(page.getByRole('button',{name:'Без срока'})).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.promise-list')).toContainText('Кому: Анне')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.locator('.promise-list a').click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('задачи на телефоне: смена статуса, фильтр и переход к источнику', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:360,height:800})
  let done = false
  await page.route('**/api/v2/meetings/tasks?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scope')
    return route.fulfill({json:(scope === 'done') === done ? [{
      id:'task', meeting:id, version:1, title:record.title, text:'Отправить макет', start:2,
      assignee:'Анна', deadline:'2025-01-01', status:done ? 'done' : 'accepted',
    }] : []})
  })
  await page.route(`**/api/v2/meetings/${id}/changes`, route => {
    expect(route.request().postDataJSON()).toEqual({version:1,op:'task',data:{id:'task',patch:{status:'done'}}})
    done = true
    return route.fulfill({json:{version:2}})
  })
  await page.goto(origin+'/app')
  await page.getByRole('navigation',{name:'Быстрая навигация'}).getByRole('link',{name:'Задачи'}).click()
  await page.getByLabel('Статус: Отправить макет').selectOption('done')
  await expect(page.getByText('Здесь пока нет задач')).toBeVisible()
  await page.getByRole('button',{name:'Готовые',exact:true}).click()
  await expect(page.getByLabel('Статус: Отправить макет')).toHaveValue('done')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link',{name:'Источник · 0:02'}).click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('архив сохраняет фильтры при догрузке и сбрасывает курсор при новом поиске', async ({page}) => {
  await fixture(page)
  const rows = Array.from({length: 21}, (_, i) => ({...record, id:`id-${i}`, title:`План ${i}`}))
  const queries: URLSearchParams[] = []
  await page.route('**/api/v2/conversations?*', route => {
    const params = new URL(route.request().url()).searchParams
    queries.push(params)
    if (params.get('title') === 'Новый') return route.fulfill({json:[]})
    return route.fulfill({json:params.has('after_id') ? rows.slice(20) : rows})
  })
  await page.goto(origin+'/app/favorites')
  const search = page.getByPlaceholder('Найти разговор')
  await search.fill('План')
  await page.getByRole('button',{name:'Показать ещё'}).click()
  await expect(page.getByRole('link',{name:'План 20',exact:true})).toBeVisible()
  await expect(page.locator('.conv-card')).toHaveCount(21)
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
    title:'План', bookmarked_only:'true', after_id:'id-19', after_time:date,
  })
  await search.fill('Новый')
  await expect(page.getByText('Разговоры не найдены')).toBeVisible()
  expect(queries.at(-1)!.has('after_id')).toBe(false)
  await expect(page.locator('.conv-card')).toHaveCount(0)
})

for (const width of [390, 1280]) {
  test(`кабинет ${width}px: запись, архив, источник протокола и управление сессиями`, async ({page}, info) => {
    await page.setViewportSize({width, height:width < 700 ? 844 : 980})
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
    await expect(page.getByText('Записей за последние 30 дней: 125', {exact:false})).toBeVisible()
    expect(calls.filter(s => s === '/v2/stats/conversations')).toHaveLength(1)
    await expect(page.getByRole('link',{name:'Открытие выставки',exact:true})).toBeVisible()
    expect(calls.filter(s => s === '/v2/conversations')).toHaveLength(1)
    await expect(page.getByText('27 ч 22 мин аудио')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Доброе утро, Алексей'})).toBeVisible()
    await expect(page.getByRole('link',{name:/Вчера · 4 разговора · 2 решения/})).toHaveAttribute('href','/app/day?date=2026-03-09&view=digest')
    await expect(page.getByRole('link',{name:/Сегодня Согласовать макеты афиши/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=42`)
    await inspect('home')
    await page.getByRole('button',{name:'В избранное: План команды'}).click()
    await expect(page.getByRole('button',{name:'Убрать из избранного: План команды'})).toBeVisible()
    expect(calls).toContain(`/v2/conversations/${id}/bookmark`)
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
    await expect(sheet.locator('.protocol-excerpt')).toContainText(quote)
    await sheet.getByRole('button',{name:'Источник Краткое содержание, 0:02'}).click()
    await expect.poll(() => page.locator('audio').evaluate(el => el.currentTime)).toBeGreaterThan(2)
    await page.getByRole('tab',{name:'Протокол',exact:true}).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab',{name:'Расшифровка'})).toBeFocused()
    await expect(page.getByRole('tabpanel',{name:'Расшифровка'})).toContainText(quote)
    if (process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS === '1') {
      await page.locator('audio').evaluate(el => el.pause())
      await page.getByRole('tab',{name:'Расшифровка'}).blur()
      await page.evaluate(() => window.scrollTo({top:0, behavior:'instant'}))
    }
    await inspect('transcript')
    await page.goto(origin+'/app/tasks')
    await expect(page.getByLabel('Статус: Отправить афишу в печать')).toHaveValue('in_progress')
    await inspect('tasks')
    await page.goto(origin+'/app/settings')
    if (width <= 700) {
      await expect(page.getByRole('navigation',{name:'Категории настроек'}).getByRole('button')).toHaveCount(6)
      await page.getByRole('button',{name:'Аккаунт',exact:true}).click()
      await expect(page).toHaveURL(/settings\?section=account$/)
    }
    await expect(page.getByRole('heading',{name:'Устройства'})).toBeVisible()
    expect(calls).not.toContain('/v1/auth/sessions')
    await inspect('settings')
    if (width <= 700) await page.getByRole('button',{name:'Настройки',exact:true}).click()
    await page.getByRole('button',{name:'Безопасность'}).click()
    await expect(page.getByText('Второй вход')).toBeVisible()
    await page.getByRole('button',{name:'Закрыть все сессии, кроме этой'}).click()
    await expect(page.getByText('Второй вход')).toHaveCount(0)
    await expect(page.getByText('Тестовый браузер')).toBeVisible()
    expect(calls).not.toContain('/v1/auth/logout')
    expect(errors).toEqual([])
  })
}
