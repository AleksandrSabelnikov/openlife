import {readFile} from 'node:fs/promises'
import {expect, test, type Page} from '@playwright/test'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']},permissions:['microphone']})

// Desktop permits blob playback and downloads, but blocks fetch(blob:) by CSP.
async function downloadAudio(page:Page) {
  const pending=page.waitForEvent('download')
  await page.getByRole('link',{name:'Скачать аудиофайл'}).click()
  const download=await pending
  try { return await readFile(await download.path()) }
  finally { await download.delete() }
}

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
    if(path.endsWith('/protection/draft'))return route.fulfill({json:{protected:false}})
    const json=path.includes('/desktop/lock')?{locked:false}:path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4,name:'Тест'}:
      path.endsWith('/chat/config')?{allowed:true,models:['Qwen3'],local_ai:true}:
      path.endsWith('/chat')?{kind:'grounded',claims:[{text:'Макет сдаём в пятницу',title:'Планёрка',
        source:{segment_id:'s1',recording_id:'one',start:42}},
        {text:'Отправим после согласования',title:'Планёрка',source:{segment_id:'s2',recording_id:'one',start:90}}]}:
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
  await button('Спросить OpenLife').click()
  const chat=page.locator('.mini-assistant')
  await expect(chat.locator('.hands-free,.dictate')).toHaveCount(0)
  const question=chat.getByRole('textbox')
  await expect(question).toBeFocused()
  await expect(button('Задать вопрос')).toBeInViewport({ratio:1})
  if(process.env.OPENLIFE_CHAT_SCREENSHOT)await page.screenshot({path:process.env.OPENLIFE_CHAT_SCREENSHOT})
  await button('Выбрать модель').click()
  await expect(chat.getByText('Qwen3',{exact:false})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chat.getByRole('group')).toHaveCount(0)
  await question.fill('Когда сдаём макет?')
  const request=page.waitForRequest(r=>r.url().endsWith('/api/v2/chat'))
  await question.press('Enter')
  expect((await request).postDataJSON()).toMatchObject({mode:'extractive',query:'Когда сдаём макет?'})
  const quote=chat.getByRole('link',{name:/Макет сдаём/})
  await expect(quote).toHaveAttribute('href','/app/conversations/one?tab=transcript&t=42')
  const second=chat.getByRole('link',{name:/Отправим после согласования/})
  await expect(second).toHaveCount(0)
  await button('Все цитаты · 2').click()
  await expect(second).toHaveAttribute('href','/app/conversations/one?tab=transcript&t=90')
  await button('Свернуть цитаты').click()
  await expect(second).toHaveCount(0)
  await question.fill('А кто отвечает?')
  await page.keyboard.press('Escape')
  await button('Спросить OpenLife').click()
  await expect(question).toHaveValue('А кто отвечает?')
  await expect(quote).toBeVisible()
  await button('К диктофону').click()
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

test('Открытие Mini из трея не теряется во время проверки блокировки',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{
      invoke:async(command:string,{action}:{action:string})=>{
        if(command==='desktop_mode' && action==='mini'){
          document.body.dataset.resizing='yes'
          await new Promise<void>(resolve=>window.addEventListener('resize-ready',()=>resolve(),{once:true}))
        }
      },
    }})
  })
  let release!:()=>void
  const pending=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname
    if(path.includes('/desktop/lock')){
      await pending
      return route.fulfill({json:{locked:false}})
    }
    return route.fulfill({json:path.endsWith('/settings/profile')?{id:'owner',onboarding:4}:[]})
  })
  await page.goto(origin+'/app/record')
  await expect(page.locator('.desktop-lock')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'})))
  await expect(page.locator('body')).toHaveAttribute('data-resizing','yes')
  release()
  await expect(page.locator('.desktop-lock')).toHaveCount(0)
  await page.evaluate(()=>window.dispatchEvent(new Event('resize-ready')))
  await expect(page.locator('.ol-mini')).toBeVisible()
})

test('Блокировка скрывает Mini и кабинет, запись продолжается до явной остановки',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}})
  })
  let locked=false
  await page.route('**/api/**',route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path.includes('/desktop/lock')){
      if(path.endsWith('/lock')&&req.method()==='POST')locked=true
      if(path.endsWith('/unlock')){
        if(!req.postDataJSON().password)return route.fulfill({status:403,json:{detail:'touch_unavailable'}})
        if(req.postDataJSON().password!=='demo-valid')return route.fulfill({status:401,json:{detail:'invalid_credentials'}})
        locked=false
      }
      return route.fulfill({json:{locked,minutes:5,biometric:true,available:true}})
    }
    if(path.endsWith('/protection/draft'))return route.fulfill({json:{protected:true,key:Buffer.alloc(32,7).toString('base64')}})
    const json=path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4,name:'Анна'}:
      path.endsWith('/settings/privacy')?{accepted:true}:path.endsWith('/asr/config')?{available:false,enabled:false}:
      path.endsWith('/conversations')?[{id:'one',title:'Закрытая встреча'}]:[]
    return route.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Mini OpenLife').click()
  await page.setViewportSize({width:360,height:520})
  await expect(page.getByText('Закрытая встреча')).toBeVisible()
  await button('Начать запись').click()
  await expect(page.locator('.ol-mini output')).not.toHaveText('00:00:00')
  await button('Заблокировать OpenLife').click()
  const field=page.getByLabel('Пароль аккаунта',{exact:true})
  await expect(field).toBeVisible()
  await expect(page.locator('.ol-mini,.app-shell')).toHaveCount(0)
  await expect(page.locator('.locked-recording')).toContainText('Идёт запись')
  await expect(page.locator('[data-desktop-mode="mini"] .desktop-lock')).toBeVisible()
  if(process.env.OPENLIFE_LOCK_SCREENSHOT)await page.screenshot({path:process.env.OPENLIFE_LOCK_SCREENSHOT,animations:'disabled'})
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'main'})))
  await expect(page.locator('[data-desktop-mode="main"] .desktop-lock')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field).toBeVisible()
  await button('Touch ID').click()
  await expect(page.getByRole('alert')).toContainText('Используйте пароль')
  await field.fill('demo-wrong')
  await button('Разблокировать').click()
  await expect(page.getByRole('alert')).toHaveText('Неверный пароль')
  await expect(field).toHaveValue('')
  await button('Завершить').click()
  await expect(page.getByText(/Запись остановлена/)).toBeVisible()
  await expect(page.locator('audio')).toHaveCount(0)
  await field.fill('demo-valid')
  await field.press('Enter')
  await expect(page.locator('audio[controls]')).toHaveAttribute('src',/^blob:/)
  expect((await downloadAudio(page)).length).toBeGreaterThan(100)
  await button('Заблокировать OpenLife').click()
  await expect(field).toBeVisible()
  await page.goto(origin+'/app/conversations/one')
  await expect(field).toBeVisible()
  await expect(page.locator('.app-shell')).toHaveCount(0)
})

test('Mini показывает личный план и продолжает только выбранный диалог',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}})
  })
  const bodies:Record<string,unknown>[]=[]
  let historyRequests=0
  await page.route('**/api/**',route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path.endsWith('/chat/history')){
      historyRequests++
      return route.fulfill({json:['Когда сдаём макет?','Где встречаемся?'].map((question,i)=>({
        id:`entry-${i}`,thread_id:`thread-${i}`,created_at:'2026-03-15T12:00:00Z',question,kind:'grounded',
        context:{connection:`project-${i}`},claims:[{text:i?'В офисе':'В пятницу',source:{segment_id:'s1',recording_id:'one',start:42}}],
      }))})
    }
    if(path.endsWith('/chat')) bodies.push(req.postDataJSON())
    if(path.endsWith('/protection/draft'))return route.fulfill({json:{protected:false}})
    const json=path.includes('/desktop/lock')?{locked:false}:path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4,name:'Анна Иванова'}:
      path.endsWith('/settings/privacy')?{accepted:true}:
      path.endsWith('/chat/config')?{models:[],allowed:false}:
      path.endsWith('/briefing/today')?{today:'2026-03-15',appointments:[],pending:[],reminders:[
        {id:'task',description:'Согласовать макет',recording_id:'one',start:42,deadline:'2026-03-15'}]}:
      path.endsWith('/memory/commitments')?{items:[]}:
      path.endsWith('/chat')?{kind:'insufficient',claims:[]}:[]
    return route.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Mini OpenLife').click()
  await page.setViewportSize({width:360,height:520})
  await button('Спросить OpenLife').click()
  const chat=page.locator('.mini-assistant')
  const field=chat.getByRole('textbox')
  await expect(chat.locator('h1')).toHaveText(/, Анна$/)
  await expect(button('Мои обещания')).toBeInViewport({ratio:1})
  const screenshot=process.env.OPENLIFE_PERSONAL_SCREENSHOT
  if(screenshot)await page.screenshot({path:`${screenshot}.png`,animations:'disabled'})
  await button('План на сегодня').click()
  await expect(chat.getByRole('link',{name:/Согласовать макет/})).toHaveAttribute('href','/app/conversations/one?tab=transcript&t=42')
  if(screenshot)await page.screenshot({path:`${screenshot}-plan.png`,animations:'disabled'})
  await button('Новый чат').click()
  await button('Мои обещания').click()
  await expect(chat.getByRole('log')).toContainText('не нашёл открытых обещаний')
  expect(bodies).toHaveLength(0)
  expect(historyRequests).toBe(0)
  await button('История').click()
  await expect(chat.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chat.getByRole('dialog')).toHaveCount(0)
  await button('История').click()
  await chat.locator('summary').filter({hasText:'Когда сдаём макет?'}).click()
  await button('Продолжить диалог').click()
  await expect(chat.getByRole('log')).toContainText('В пятницу')
  await expect(chat.getByRole('log')).not.toContainText('В офисе')
  await field.fill('А кто отвечает?')
  await field.press('Enter')
  await expect.poll(()=>bodies.length).toBe(1)
  expect(bodies[0]).toMatchObject({connection:'project-0',thread_id:'thread-0',previous_questions:['Когда сдаём макет?']})
  await button('Новый чат').click()
  await field.fill('А кто отвечает?')
  await field.press('Enter')
  await expect.poll(()=>bodies.length).toBe(2)
  expect(bodies[1].thread_id).not.toBe('thread-0')
  expect(bodies[1].connection).toBeUndefined()
  expect(bodies[1].previous_questions).toBeUndefined()
})

test('Mini разделяет диктовку и голосовой диалог и отключает микрофон при выходе',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}})
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {
      constructor(public text:string){}
    }})
    Object.defineProperty(window,'speechSynthesis',{value:{
      getVoices:()=>[{lang:'ru-RU',localService:false,name:'remote'},{lang:'ru-RU',localService:true,name:'offline'}],
      speak:(msg:SpeechSynthesisUtterance)=>{document.body.dataset.spoken=`${msg.voice?.name}:${msg.text}`},
      cancel:()=>{delete document.body.dataset.spoken},
    }})
    // A short tone followed by silence exercises the real audio meter and MediaRecorder.
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext()
      await ctx.resume()
      const dest=ctx.createMediaStreamDestination()
      const tone=ctx.createOscillator()
      tone.connect(dest)
      tone.start()
      tone.onended=()=>{document.body.dataset.tone='done'}
      tone.stop(ctx.currentTime+.8)
      Object.assign(window,{testMic:dest.stream.getAudioTracks()[0]})
      return dest.stream
    }
  })
  const mic=()=>page.evaluate(()=>(window as Window & {testMic?:MediaStreamTrack}).testMic?.readyState)
  let uploads=0
  await page.route('**/api/**',route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path.endsWith('/chat/dictation')){
      expect(req.headers()['x-dictation-scope']).toBe('synthetic')
      expect(req.postDataBuffer()?.length).toBeGreaterThan(0)
      uploads++
      return route.fulfill({json:{text:'Привет'}})
    }
    const json=path.includes('/desktop/lock')?{locked:false}:path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4}:
      path.endsWith('/settings/privacy')?{accepted:true}:
      path.endsWith('/asr/config')?{local:true,available:true,enabled:true,host:'этот компьютер',scope:'synthetic'}:
      path.endsWith('/chat/config')?{allowed:false,models:[]}:[]
    return route.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Mini OpenLife').click()
  await page.setViewportSize({width:360,height:520})
  await button('Спросить OpenLife').click()
  const chat=page.locator('.mini-assistant')
  const field=chat.getByRole('textbox')
  await expect(button('Продиктовать вопрос')).toBeInViewport({ratio:1})
  const confirmation=page.waitForEvent('dialog')
  await button('Голосовой режим').click()
  await (await confirmation).dismiss()
  await expect(button('Голосовой режим')).toBeEnabled()
  expect(await mic()).toBeUndefined()
  page.on('dialog',dialog=>dialog.accept())
  await button('Продиктовать вопрос').click()
  await expect(page.locator('body')).toHaveAttribute('data-tone','done')
  await expect(chat.locator('canvas')).toBeVisible()
  await button('Закончить диктовку').click()
  await expect(field).toHaveValue('Привет')
  await expect(chat.locator('.ask-turn')).toHaveCount(0)
  await expect.poll(mic).toBe('ended')
  await field.fill('')
  await button('Голосовой режим').click()
  await expect(chat.locator('canvas')).toBeVisible()
  // The baseline alone must not pass: check for microphone energy above it.
  await expect.poll(()=>chat.locator('canvas').evaluate(canvas=>{
    const {width,height}=canvas
    const pixels=canvas.getContext('2d')!.getImageData(0,0,width,Math.floor(height/2)-5).data
    return pixels.some((channel,i)=>i%4===3 && channel>0)
  })).toBe(true)
  await expect(button('Остановить голосовой режим')).toBeInViewport({ratio:1})
  await expect(chat.getByText('Привет! Чем могу помочь?')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-spoken','offline:Привет! Чем могу помочь?')
  await expect.poll(mic).toBe('live')
  if(process.env.OPENLIFE_VOICE_SCREENSHOT)await page.screenshot({path:process.env.OPENLIFE_VOICE_SCREENSHOT})
  await page.keyboard.press('Escape')
  await expect.poll(mic).toBe('ended')
  await expect(chat.locator('canvas')).toHaveCount(0)
  await expect(page.locator('body')).not.toHaveAttribute('data-spoken',/.+/)
  await button('Спросить OpenLife').click()
  await button('Продиктовать вопрос').click()
  await expect(button('Закончить диктовку')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('openlife:hide')))
  await expect.poll(mic).toBe('ended')
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(field).toBeEditable()
  expect(uploads).toBe(2)
  await button('Голосовой режим').click()
  await expect(page.locator('body')).toHaveAttribute('data-spoken',/.+/)
  await expect.poll(mic).toBe('live')
  // The service saw the OS session lock while the assistant was speaking.
  await page.route('**/api/v2/desktop/lock**',route=>route.fulfill({json:{locked:true}}))
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(page.getByLabel('Пароль аккаунта',{exact:true})).toBeVisible()
  await expect.poll(mic).toBe('ended')
  await expect(page.locator('body')).not.toHaveAttribute('data-spoken',/.+/)
  await expect(chat).toHaveCount(0)
})

test('при потере микрофона Mini останавливает таймер и восстанавливает прерванную запись',async({page})=>{
  await page.clock.install()
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}})
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const stream=await get(constraints)
      window.addEventListener('disconnect-mic',()=>stream.getTracks().forEach(t=>t.stop()),{once:true})
      return stream
    }
  })
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/protection/draft'))return route.fulfill({json:{protected:true,key:Buffer.alloc(32,6).toString('base64')}})
    const json=path.includes('/desktop/lock')?{locked:false}:path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4}:
      path.endsWith('/settings/privacy')?{accepted:true,retention_days:30}:path.endsWith('/asr/config')?{local:true,available:true,enabled:false}:[]
    return route.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Mini OpenLife').click()
  await button('Начать запись').click()
  const clock=page.locator('.ol-mini output')
  await expect(clock).not.toHaveText('00:00:00')
  await page.evaluate(()=>window.dispatchEvent(new Event('disconnect-mic')))
  await expect(page.locator('.ol-mini')).toContainText('Запись прервалась')
  const stopped=await clock.innerText()
  await page.clock.fastForward(5000)
  await expect(clock).toHaveText(stopped)
  expect(await page.evaluate(()=>new Promise<boolean>(resolve=>{
    const request=indexedDB.open('openlife')
    request.onsuccess=()=>{
      const rows=request.result.transaction('pending-recordings').objectStore('pending-recordings').getAll()
      rows.onsuccess=()=>resolve(rows.result.length>1&&rows.result.every(row=>
        row.version===1&&row.data instanceof ArrayBuffer&&row.iv.length===12&&!('marks' in row)))
    }
  }))).toBe(true)
  await page.reload()
  await expect(page.locator('.rec-action')).toContainText('Запись прервалась')
  await expect(page.locator('audio[controls]')).toHaveAttribute('src',/^blob:/)
  const duration=await page.evaluate(async bytes=>{
    const ctx=new AudioContext()
    try { return (await ctx.decodeAudioData(new Uint8Array(bytes).buffer)).duration }
    finally { await ctx.close() }
  },Array.from(await downloadAudio(page)))
  expect(duration).toBeGreaterThan(.5)
  await expect(page.locator('.recorder-state')).toContainText('КиБ')
  await expect(page.getByRole('link',{name:'Скачать аудиофайл'})).toBeVisible()
  if(process.env.OPENLIFE_RECOVERY_SCREENSHOT)await page.locator('.recorder-card').screenshot({path:process.env.OPENLIFE_RECOVERY_SCREENSHOT,animations:'disabled'})
})

test('Desktop смешивает два источника в один черновик и освобождает микрофон при отказе',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    let offset=0
    let denied=true
    Object.assign(window,{
      __OPENLIFE_DESKTOP__:true,
      __TAURI_INTERNALS__:{invoke:async(command:string,{action}:{action:string})=>{
        if(command!=='system_audio')return
        const data=document.documentElement.dataset
        if(action!=='read')data.commands=(data.commands||'')+action+' '
        if(action==='start' && denied){denied=false;throw Error('denied')}
        if(action==='read' && data.disconnect)throw Error('disconnected')
        const packet=new ArrayBuffer(4+1440*4)
        new DataView(packet).setUint32(0,48000,true)
        const samples=new Float32Array(packet,4)
        for(let i=0;i<samples.length;i++)samples[i]=.35*Math.sin(2*Math.PI*960*offset++/48000)
        return packet
      }},
    })
    navigator.mediaDevices.getUserMedia=async()=>{
      const data=document.documentElement.dataset
      const ctx=new AudioContext()
      const source=ctx.createOscillator()
      source.frequency.value=440
      const out=ctx.createMediaStreamDestination()
      source.connect(out)
      source.start()
      const track=out.stream.getAudioTracks()[0]
      const stop=track.stop.bind(track)
      track.stop=()=>{stop();void ctx.close();data.released=String(Number(data.released||0)+1)}
      return out.stream
    }
  })
  await page.route('**/api/**',r=>{
    const path=new URL(r.request().url()).pathname
    if(path.endsWith('/protection/draft'))return r.fulfill({json:{protected:false}})
    const json=path.includes('/desktop/lock')?{locked:false}:path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:4}:
      path.endsWith('/settings/privacy')?{accepted:true}:path.endsWith('/asr/config')?{enabled:false,available:false}:[]
    return r.fulfill({json})
  })
  await page.goto(origin+'/app/record')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const system=page.getByRole('switch',{name:'Системный звук'})
  await expect(system).not.toBeChecked()
  await system.click()
  if(process.env.OPENLIFE_SOUND_SCREENSHOT)await page.locator('.recorder-card').screenshot({path:process.env.OPENLIFE_SOUND_SCREENSHOT,animations:'disabled'})
  await button('Начать запись').click()
  await expect(page.locator('html')).toHaveAttribute('data-released','1')
  await expect(button('Начать запись')).toBeEnabled()
  await button('Mini OpenLife').click()
  await expect(system).toBeChecked()
  await button('Начать запись').click()
  await expect(page.locator('.ol-mini output')).not.toHaveText('00:00:00')
  await button('Пауза').click()
  await button('Продолжить').click()
  await button('Завершить').click()
  await button('Открыть запись и сохранить').click()
  await expect(page.locator('html')).toHaveAttribute('data-released','2')
  await expect(page.locator('html')).toHaveAttribute('data-commands','start stop start pause resume stop ')
  const audio=page.locator('audio[controls]')
  await expect(audio).toHaveAttribute('src',/^blob:/)
  const levels=await page.evaluate(async bytes=>{
    const ctx=new AudioContext({sampleRate:48000})
    const file=await ctx.decodeAudioData(new Uint8Array(bytes).buffer)
    const samples=file.getChannelData(0)
    await ctx.close()
    // Measure both tones in the encoded audio, not just at the mixer input.
    return [440,960,1800].map(hz=>{
      let peak=0
      for(let start=0;start+4800<samples.length;start+=4800){
        let x=0,y=0
        for(let i=0;i<4800;i++){
          const angle=2*Math.PI*i*hz/48000
          x+=Math.cos(angle)*samples[start+i];y+=Math.sin(angle)*samples[start+i]
        }
        peak=Math.max(peak,Math.hypot(x,y)/2400)
      }
      return peak
    })
  },Array.from(await downloadAudio(page)))
  expect(levels[0]).toBeGreaterThan(.1)
  expect(levels[1]).toBeGreaterThan(.04)
  expect(levels[2]).toBeLessThan(.03)

  page.once('dialog',dialog=>dialog.accept())
  await button('Удалить').click()
  await expect(system).not.toBeChecked()
  await system.click()
  await button('Начать запись').click()
  await expect(page.locator('.recorder-card')).toHaveAttribute('data-state','recording')
  await expect(page.locator('.rec-timer')).toHaveText(/:0[1-9]$/)
  await page.evaluate(()=>{document.documentElement.dataset.disconnect='1'})
  await expect(page.locator('.recorder-card')).toHaveAttribute('data-state','review')
  await expect(audio).toHaveAttribute('src',/^blob:/)
  await expect(page.locator('html')).toHaveAttribute('data-released','3')
  await expect(page.locator('.rec-action')).toContainText('Запись прервалась')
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

test('первая запись: разрешение после прослушивания не отправляет файл автоматически',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'})))
  let uploaded=false
  const consent={available:true,local:true,scope:'local',model:'Whisper Tiny',enabled:false}
  await page.route('**/api/**',r=>{
    const path=new URL(r.request().url()).pathname
    if(path.endsWith('/recordings') && r.request().method()==='POST')uploaded=true
    if(path.endsWith('/asr/consent'))consent.enabled=true
    const json=path.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001',onboarding:0}:
      path.endsWith('/settings/privacy')?{accepted:true,retention_days:30}:
      path.endsWith('/asr/config')||path.endsWith('/asr/consent')?consent:[]
    return r.fulfill({json})
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.goto(origin+'/app')
  await button('Открыть диктофон').click()
  await expect(page.locator('.recorder-card')).toHaveAttribute('data-state','idle')
  await button('Начать запись').click()
  await expect(page.locator('.rec-timer')).toHaveText(/:0[1-9]$/)
  await button('Остановить запись').click()
  await expect(page.locator('audio[controls]')).toBeVisible()
  await expect(button('Сформировать протокол')).toBeHidden()
  await button('Разрешить обработку').click()
  await expect(button('Сформировать протокол')).toBeEnabled()
  expect(uploaded).toBe(false)
})

for(const encrypted of [false,true])test(`после перезагрузки диктофон собирает 3600 фрагментов по порядку и сохраняет отметку · ${encrypted?'шифрование Desktop':'браузер'}`,async({page})=>{
  await page.addInitScript(encrypted=>{
    localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'}))
    if(encrypted)Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}})
    // Accelerate one hour of one-second data events without a real microphone.
    window.MediaRecorder = class extends MediaRecorder {
      override start() {
        let next=0
        const emit=()=>{
          for(let i=0;i<60;i++,next++){
            const data=new Blob([new Uint32Array([next])],{type:'audio/webm'})
            this.dispatchEvent(new BlobEvent('dataavailable',{data}))
          }
          if(next<3600)setTimeout(emit,10)
        }
        setTimeout(emit,0)
      }
    }
  },encrypted)
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()).pathname
    if(url.includes('/desktop/lock'))return route.fulfill({json:{locked:false}})
    if(url.endsWith('/protection/draft'))return route.fulfill({json:{protected:true,key:Buffer.alloc(32,9).toString('base64')}})
    return route.fulfill({json:url.endsWith('/settings/profile')?{id:'00000000-0000-4000-8000-000000000001'}:
      url.endsWith('/settings/privacy')?{accepted:true}:[]})
  })
  const count=()=>page.evaluate(()=>new Promise<number>((resolve,reject)=>{
    const req=indexedDB.open('openlife')
    req.onsuccess=()=>{
      const db=req.result
      if(!db.objectStoreNames.contains('pending-recordings')){db.close();return resolve(0)}
      const rows=db.transaction('pending-recordings').objectStore('pending-recordings').count()
      rows.onsuccess=()=>{db.close();resolve(rows.result)}
      rows.onerror=()=>reject(rows.error)
    }
  }))
  await page.goto(origin+'/app/record')
  await page.getByRole('button',{name:'Начать запись'}).click()
  await page.getByPlaceholder('например: договорились о сроках').fill('Контрольный момент')
  await page.getByRole('button',{name:'Отметить момент'}).click()
  await expect.poll(count,{timeout:15000}).toBe(3601)
  if(encrypted){
    const deny=async(route:import('@playwright/test').Route)=>{await route.fulfill({status:503,json:{detail:'audio_key_unavailable'}})}
    await page.route('**/desktop/protection/draft',deny)
    await page.reload()
    await expect(page.getByText(/Проверьте доступ к системному хранилищу/).first()).toBeVisible()
    await expect(page.locator('audio[controls]')).toHaveCount(0)
    expect(await count()).toBe(3601)
    await page.unroute('**/desktop/protection/draft',deny)
  }
  await page.reload()
  await expect(page.locator('.rec-action')).toContainText('Запись прервалась')
  await expect(page.getByRole('button',{name:/Контрольный момент/})).toBeVisible()
  const data=await downloadAudio(page)
  const bytes=Array.from(new Uint32Array(data.buffer,data.byteOffset,data.byteLength/4))
  expect(bytes).toEqual(Array.from({length:3600},(_,i)=>i))
  page.once('dialog',dialog=>dialog.accept())
  await page.getByRole('button',{name:'Удалить',exact:true}).click()
  await expect.poll(count).toBe(0)
})

test('диктофон открывает старый черновик с отметками только у владельца',async({page})=>{
  const owner='00000000-0000-4000-8000-000000000001'
  let profile='00000000-0000-4000-8000-000000000002'
  await page.addInitScript(()=>localStorage.setItem('openlife.session',JSON.stringify({token:'fixture'})))
  await page.route('**/api/**',route=>route.fulfill({json:route.request().url().endsWith('/settings/profile')?{id:profile}:[]}))
  await page.goto(origin+'/app/record')
  await page.evaluate(id=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('openlife',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('pending-recordings')
    req.onsuccess=()=>{
      const db=req.result
      const tx=db.transaction('pending-recordings','readwrite')
      const store=tx.objectStore('pending-recordings')
      const key=`${id}.1700000000000.fixture`
      store.put(new Blob(['fixture'],{type:'audio/webm'}),key)
      store.put(new Blob([JSON.stringify([{at:1,label:'Старая отметка'}])]),key+':marks')
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
  }),owner)
  await page.reload()
  await expect(page.getByRole('button',{name:'Начать запись'})).toBeVisible()
  profile=owner
  await page.reload()
  await expect(page.getByRole('button',{name:/Старая отметка/})).toBeVisible()
  await expect(page.locator('audio[controls]')).toBeVisible()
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
  await expect(page.locator('.rec-action')).toContainText('Запись готова')
})
