import {expect, test} from '@playwright/test'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']},permissions:['microphone']})

test('Mini и кабинет управляют одной записью без повторного доступа к микрофону', async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{
      __OPENLIFE_DESKTOP__:true,
      __TAURI_INTERNALS__:{invoke:async (_:string,{action,seconds}:{action:string;seconds?:number})=>{
        document.documentElement.dataset.lastAction=action
        if(seconds!==undefined)document.documentElement.dataset.tray=`${action}:${seconds}`
      }},
    })
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=constraints=>{
      const data=document.documentElement.dataset
      data.captures=String(Number(data.captures||0)+1)
      return get(constraints)
    }
  })
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    const json=path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4,name:'Тест'}:
      path.endsWith('/settings/privacy')?{accepted:true}:
      path.endsWith('/asr/config')?{local:true,available:true,enabled:true}:
      path.endsWith('/conversations')?[{id:'one',title:'Планёрка',duration_seconds:420},{id:'two',title:'Обсуждение выставки',duration_seconds:700}]:[]
    return route.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const menu=(action:string)=>page.evaluate(detail=>{
    window.dispatchEvent(new CustomEvent('openlife:desktop',{detail}))
  },action)
  await button('Mini OpenLife').click()
  await page.setViewportSize({width:360,height:520})
  const mini=page.locator('.ol-mini')
  await expect(mini.getByText('Планёрка')).toBeVisible()
  await button('Начать запись').click()
  await expect(mini.locator('output')).not.toHaveText('00:00:00')
  await expect(mini.locator('.mini-expand')).toBeInViewport({ratio:1})
  if(process.env.OPENLIFE_MINI_SCREENSHOT)await page.screenshot({path:process.env.OPENLIFE_MINI_SCREENSHOT})
  await expect(page.locator('html')).toHaveAttribute('data-tray',/^recording:[1-9]/)
  await menu('mark')
  await menu('toggle')
  await expect(mini.getByText('На паузе')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-tray',/^paused:/)
  await menu('mark')
  await button('Открыть приложение').click()
  await page.setViewportSize({width:1180,height:800})
  await menu('toggle')
  await expect(page.locator('html')).toHaveAttribute('data-tray',/^recording:/)
  await menu('stop')
  await expect(page.locator('html')).toHaveAttribute('data-tray',/^review:/)
  await button('Открыть запись и сохранить').click()
  await expect(page.locator('.rec-review-marks button')).toHaveCount(1)
  await expect(page.locator('audio[controls]')).toHaveAttribute('src',/^blob:/)
  await expect(page.locator('html')).toHaveAttribute('data-captures','1')
})

test('образец голоса остаётся в браузере до сохранения и удаляется при отмене', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await page.addInitScript(() => localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'})))
  let uploads = 0
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()).pathname
    if (url.endsWith('/voice')) {
      if (route.request().method() === 'PUT') {
        expect(route.request().headers()['x-voice-consent']).toBe('enroll-v1')
        expect(route.request().postDataBuffer()?.length).toBeGreaterThan(0)
        uploads++
      }
      return route.fulfill({json:{available:true,enrolled:uploads > 0}})
    }
    return route.fulfill({json:url.endsWith('/settings/privacy') ? {accepted:true,retention_days:30}
        : url.endsWith('/settings/profile') ? {onboarding:4,name:'Тест'} : []})
  })
  await page.goto(origin+'/app/settings?section=voice')
  const start = page.getByRole('button',{name:'Записать мой голос'})
  await start.click()
  await expect(page.getByRole('timer')).toBeVisible()
  await page.getByRole('button',{name:'Отменить запись'}).click()
  await expect(page.locator('.voice-profile audio')).toHaveCount(0)
  await start.click()
  await expect(page.locator('.voice-live canvas')).toBeVisible()
  await expect(page.locator('.voice-profile audio')).toHaveAttribute('src',/^blob:/,{timeout:15000})
  expect(uploads).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button',{name:'Сохранить голосовой профиль'}).click()
  await expect(page.getByText(/Профиль сохранён/)).toBeVisible()
  expect(uploads).toBe(1)
  await expect(page.locator('.voice-profile audio')).toHaveCount(0)
})

test('capture links open the microphone without starting it automatically', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'})))
  await page.route('**/api/**', route => route.fulfill({json: []}))
  for (const path of ['/app/record','/app/live']) {
    await page.goto(origin+path)
    await expect(page).toHaveURL(origin+'/app/record')
    await expect(page.getByRole('heading', {name:'Записать разговор'})).toBeVisible()
    await expect(page.getByRole('button', {name:'Начать запись'})).toBeVisible()
  }
})

test('capture retains audio across a failed upload and retry',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.addInitScript(()=>localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'})))
  let attempts=0
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()).pathname
    if(url.endsWith('/recordings')&&route.request().method()==='POST'){
      attempts++
      return route.fulfill({status:503,json:{detail:'network'}})
    }
    const reply=url.endsWith('/realtime/preview')?{segments:[
      {start:0,text:'Тестовая реплика',speaker:'a'},
      {start:1.2,text:'Ответ участника',speaker:'b',tags:['commitment','deadline']},
      {start:1.8,text:'Уточнение',speaker:'a'},
    ]}:url.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001'}:
      url.endsWith('/asr/config')?{available:true,enabled:true}:url.endsWith('/settings/privacy')?{accepted:true}:[]
    return route.fulfill({json:reply})
  })
  await page.goto(origin+'/app/record')
  await page.getByRole('button',{name:'Начать запись'}).click()
  await page.getByRole('button',{name:'Пауза',exact:true}).click()
  await page.getByRole('button',{name:'Все разделы'}).click()
  await page.locator('.mobile-sections a[href="/app/ask"]').click()
  await page.locator('.ask-memory a').click()
  await expect(page).toHaveURL(origin+'/app/conversations')
  await page.getByRole('button',{name:'Пауза · Вернуться к записи'}).click()
  await page.getByRole('button',{name:'Продолжить',exact:true}).click()
  await page.getByPlaceholder('например: договорились о сроках').fill('Срок сдачи')
  await page.getByRole('button',{name:'Отметить момент'}).click()
  await expect.poll(()=>page.evaluate(async()=>{return new Promise<number>(resolve=>{
    const req=indexedDB.open('openlife');req.onsuccess=()=>{const db=req.result;if(!db.objectStoreNames.contains('pending-recordings'))return resolve(0);const r=db.transaction('pending-recordings').objectStore('pending-recordings').count();r.onsuccess=()=>{db.close();resolve(r.result)}}
  })})).toBeGreaterThan(0)
  await expect(page.getByText('Тестовая реплика', {exact:true}).first()).toBeVisible({timeout:15000})
  await expect(page.locator('.live-line small').nth(1)).toHaveText('Спикер 2')
  await expect(page.locator('.live-line small').nth(2)).toHaveText('Спикер 1')
  await page.getByRole('button',{name:/Главное ·/}).click()
  await expect(page.getByText('Тестовая реплика',{exact:true})).toHaveCount(0)
  await expect(page.locator('.live-signals').first()).toHaveText('ОбещаниеСрок')
  await page.getByRole('button',{name:'Все реплики'}).click()
  await page.getByRole('button',{name:'Остановить запись'}).click()
  await expect(page.locator('audio[controls]')).toBeVisible()
  await expect(page.getByRole('button',{name:'Слушать с 0:01'}).first()).toBeVisible()
  expect(attempts).toBe(0)
  await page.getByRole('button',{name:'Сформировать протокол'}).click()
  await expect.poll(()=>attempts).toBe(1)
  await page.getByRole('button',{name:'Сформировать протокол'}).click()
  await expect.poll(()=>attempts).toBe(2)
  await page.reload()
  await expect(page.getByRole('button',{name:'Сформировать протокол'})).toBeVisible()
  await expect(page.getByRole('button',{name:/Срок сдачи/})).toBeVisible()
})
