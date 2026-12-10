import {test, expect} from '@playwright/test'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'

test('узкий экран показывает форму входа без загрузки фонового видео', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844})
  const videos: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('.mp4')) videos.push(request.url())
  })
  await page.goto(origin)
  await expect(page.getByRole('heading', {name:'С возвращением!'})).toBeVisible()
  await expect(page.getByText('Личный кабинет', {exact:true})).toBeVisible()
  await expect(page.locator('.entryFilm[src]')).toHaveCount(0)
  expect(videos).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('registration confirms the e-mail before opening the workspace', async ({page}) => {
  await page.route('**/api/v1/auth/otp', route => route.fulfill({status: 202, body: ''}))
  await page.route('**/api/v1/auth/register', route => {
    expect(route.request().postDataJSON().email_otp).toBe('123456')
    return route.fulfill({json: {access_token: 'fixture'}})
  })
  let onboarding = 0
  await page.route('**/api/v1/settings/profile', route => route.fulfill({json: {onboarding,id:'demo'}}))
  await page.route('**/api/v1/settings/onboarding', route => {
    onboarding = route.request().postDataJSON().step
    return route.fulfill({json: {onboarding}})
  })
  await page.goto(origin)
  await page.getByRole('button', {name: 'Создать аккаунт', exact: true}).click()
  await page.getByLabel('Ваш e-mail', {exact: true}).fill('test@example.org')
  await page.getByLabel('Пароль', {exact: true}).fill('fixture-password1')
  const signup = page.getByRole('button', {name: 'Зарегистрироваться'})
  await expect(signup).toBeDisabled()
  await page.getByRole('checkbox').check()
  await signup.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByLabel('Код из письма').fill('123456')
  await page.getByRole('button', {name: 'Подтвердить и войти'}).click()
  await expect(page).toHaveURL(`${origin}/app`)
  const welcome = page.getByRole('dialog',{name:'Добро пожаловать в OpenLife'})
  await welcome.getByRole('button',{name:'Открыть кабинет'}).click()
  await expect(welcome).toBeHidden()
  expect(onboarding).toBe(4)
  await page.goto(`${origin}/app`)
  await expect(page.getByRole('heading', {name:'Добро пожаловать в OpenLife'})).toHaveCount(0)
})

test('phone entry opens the devices workspace on the same origin and survives refresh', async ({page}) => {
  await page.route('**/api/v1/auth/login', route => route.fulfill({json: {access_token: 'fixture'}}))
  await page.route('**/api/v1/settings/profile', route => route.fulfill({json: {name: 'Тест', onboarding: 4}}))
  await page.goto(`${origin}/app/devices`)
  await expect(page.locator('.entryFilm')).toHaveAttribute('poster', '/media/rotary-call.webp')
  await page.getByLabel('Ваш e-mail', {exact: true}).fill('test@example.org')
  await page.getByLabel('Пароль', {exact: true}).fill('fixture-password')
  await page.getByRole('button', {name: 'Войти', exact: true}).click()
  await expect(page.getByRole('heading', {name: 'Устройства', exact: true})).toBeVisible()
  await expect(page).toHaveURL(`${origin}/app/settings`)
  await page.reload()
  await expect(page.getByRole('heading', {name: 'Устройства', exact: true})).toBeVisible()
})
