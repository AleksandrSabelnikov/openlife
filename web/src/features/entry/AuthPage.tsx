import {LoginForm, RegistrationForm, RecoveryForm} from './forms'
import {useEffect, useState} from 'react'
import {AnimatePresence} from 'motion/react'
import {EntryBackdrop, GuideDock, Mark} from './Entry'
import {Field, CodeField, Link, StrengthLine} from './fields'
import {submit, sendCode, readRecovery, recoveryKey, message} from './authService'
import {useAccess} from './useAccess'
import './access.css'

type Step = 'login' | 'register' | 'register-code' | 'reset-email' | 'reset-code' | 'new-password'
const passwordRules = [
    ['Не менее 8 символов', /.{8}/u],
    ['Хотя бы одна буква', /\p{L}/u],
    ['Хотя бы одна цифра', /\d/],
    ['Хотя бы один специальный символ', /[^\p{L}\p{N}\s]/u],
] as const

export function AuthPage({done}: { done: (token: string) => void }) {
    const [attempt, retry] = useState(0)
    const access = useAccess(attempt)
    return <main className="entryScreen">
        <EntryBackdrop/>
        <a className="entryBrand" href="/"><Mark/> OpenLife</a>
        {access === null ? (
            <section className="entryCard">
                <h1 role="alert">Нет связи с сервером</h1>
                <p className="entrySub">Проверьте, запущен ли OpenLife, и попробуйте снова</p>
                <button className="primary" onClick={() => retry(n => n + 1)}>Повторить подключение</button>
            </section>
        ) : access && <AuthForm access={access} done={done}/>}
        <GuideDock/>
    </main>
}

function AuthForm({access, done}: {
    access: NonNullable<ReturnType<typeof useAccess>>
    done: (token: string) => void
}) {
    const local = access?.local_accounts === true
    const [pending] = useState(() => access?.recovery ? readRecovery() : null)
    const [step, go] = useState<Step>(
        pending
            ? 'reset-code'
            : location.pathname === '/register' || (location.pathname === '/' && access?.registration)
                ? 'register'
                : location.pathname === '/forgot-password' && access?.recovery
                    ? 'reset-email'
                    : 'login',
    )
    const [email, setEmail] = useState(pending?.email ?? ''),
        [agreed, setAgreed] = useState(false)
    const [password, setPassword] = useState(''),
        [repeat, setRepeat] = useState(''),
        [token, setToken] = useState('')
    const [code, setCode] = useState(''),
        [error, fail] = useState(''),
        [codeError, invalid] = useState('')
    const [busy, lock] = useState(false),
        [remaining, tick] = useState(
            pending ? Math.max(0, 60 - Math.floor((Date.now() - pending.sent) / 1000)) : 0,
        )
    const mail = email.trim(),
        verifying = step === 'register-code' || step === 'reset-code'
    const validLogin = local
        ? /^[a-zа-яё0-9][a-zа-яё0-9_-]{2,31}$/i.test(mail)
        : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)
    useEffect(() => {
        if (!remaining) return
        const id = setTimeout(() => tick((v) => Math.max(0, v - 1)), 1000)
        return () => clearTimeout(id)
    }, [remaining])
    useEffect(() => {
        if (step !== 'reset-code') sessionStorage.removeItem(recoveryKey)
    }, [step])

    function change(target: Step) {
        if (target !== 'register') setAgreed(false)
        fail('')
        invalid('')
        setCode('')
        tick(0)
        setToken('')
        if (!(step === 'register-code' && target === 'register')) {
            setPassword('')
            setRepeat('')
        }
        go(target)
    }

    async function send(purpose: 'register' | 'reset') {
        const local = await sendCode(mail, purpose)
        if (purpose === 'reset')
            sessionStorage.setItem(recoveryKey, JSON.stringify({email: mail, sent: Date.now()}))
        tick(60)
        setCode(local)
        go(purpose === 'reset' ? 'reset-code' : 'register-code')
    }

    async function perform(form?: HTMLFormElement) {
        if (busy) return
        fail('')
        invalid('')
        lock(true)
        try {
            if (!form) {
                await send(step === 'reset-code' ? 'reset' : 'register')
                return
            }
            if (verifying && !/^\d{6}$/.test(code)) {
                invalid('Введите шестизначный код из письма')
                ;(form.elements.namedItem('code') as HTMLInputElement)?.select()
                return
            }
            if (step === 'new-password' && repeat !== password) {
                fail('Пароли не совпадают')
                ;(form.elements.namedItem('repeat') as HTMLInputElement)?.select()
                return
            }
            switch (step) {
                case 'login':
                    done(
                        (await submit<{ access_token: string }>('/auth/login', {email: mail, password})).access_token,
                    )
                    break
                case 'register':
                    if (!access?.registration || !validLogin || !agreed || !passwordRules.every(([, rule]) => rule.test(password))) return
                    if (local) {
                        const result = await submit<{access_token:string}>('/auth/register', {username: mail, password})
                        done(result.access_token)
                    } else await send('register')
                    break
                case 'register-code':
                    done(
                        (
                            await submit<{ access_token: string }>('/auth/register', {
                                email: mail,
                                password,
                                email_otp: code,
                            })
                        ).access_token,
                    )
                    break
                case 'reset-email':
                    await send('reset')
                    break
                case 'reset-code':
                    setToken(
                        (await submit<{ reset_token: string }>('/auth/reset/verify', {email: mail, code})).reset_token,
                    )
                    setCode('')
                    go('new-password')
                    break
                case 'new-password':
                    await submit('/auth/reset', {token, password})
                    change('login')
                    fail('Пароль сменён — войдите с новым паролем')
                    break
            }
        } catch (e) {
            if (verifying && form) {
                invalid(message(e))
                ;(form.elements.namedItem('code') as HTMLInputElement)?.select()
            } else fail(message(e))
        } finally {
            lock(false)
        }
    }

    const loginError = !local || step !== 'register' || !email || validLogin ? undefined
        : mail.includes('@') ? 'Введите логин без адреса почты, например alex_24'
        : /[^a-zа-яё0-9_-]/i.test(mail) ? 'Можно использовать русские и латинские буквы, цифры, дефис и подчёркивание'
        : /^[-_]/.test(mail) ? 'Начните логин с буквы или цифры'
        : 'Введите не менее 3 символов'
    const mailField = (
        <Field
            label={local ? 'Логин' : 'Ваш e-mail'}
            error={loginError}
            name={local ? 'username' : 'email'}
            type={local || step === 'login' ? 'text' : 'email'}
            value={email}
            set={setEmail}
            autoComplete={local || step === 'login' ? 'username' : 'email'}
            maxLength={local && step === 'register' ? 32 : 254}
        />
    )
    const passwordFields = (
        <>
            <Field
                name="password"
                accessory={step === 'login' && access?.recovery ? link('reset-email', 'Забыли пароль?') : undefined}
                label={step === 'new-password' ? 'Новый пароль' : 'Пароль'}
                type="password"
                autoComplete={step === 'login' ? 'current-password' : 'new-password'}
                value={password}
                set={setPassword}
                minLength={step === 'login' ? 1 : 8}
                maxLength={256}
            />
            {step === 'new-password' && (
                <>
                    <StrengthLine pw={password}/>
                    <Field
                        name="repeat"
                        label="Повторите пароль"
                        type="password"
                        autoComplete="new-password"
                        value={repeat}
                        set={setRepeat}
                        maxLength={256}
                    />
                </>
            )}
        </>
    )

    function link(target: Step, text: string) {
        return (
            <Link disabled={busy} onClick={() => change(target)}>
                {text}
            </Link>
        )
    }

    const codeField = (
        <CodeField
            value={code}
            set={(v) => {
                setCode(v)
                invalid('')
            }}
            error={codeError}
            busy={busy}
            remaining={remaining}
            resend={() => void perform()}
            reset={step === 'reset-code'}
        />
    )
    const controls = {submit: perform, busy}
    return (
        <>
            <section className="entryCard">
                {(step === 'register' || step === 'login') && <p className="mobile-entry-caption">
                    {step === 'register' ? (local ? 'Регистрация' : 'Регистрация · Шаг 1 из 2') : 'Личный кабинет'}
                </p>}
                <AnimatePresence mode="wait" initial={false}>
                    {(step === 'register' && access?.registration === false) ||
                    (step === 'reset-email' && access?.recovery === false) ? (
                        <div className="entryMode" key="unavailable">
                            <h1>{step === 'register' ? 'Регистрация закрыта' : 'Восстановление недоступно'}</h1>
                            <p className="entrySub">Обратитесь к администратору сервера</p>
                            {link('login', 'Вернуться к входу')}
                        </div>
                    ) : step === 'login' ? (
                        <LoginForm
                            key={step}
                            {...controls}
                            ready={!!mail && !!password}
                            bottom={access?.registration === false ? <a href="/contact">Как получить доступ</a> :
                                <span className="entryPair">
                                    <span className="entryHint">Нет аккаунта?</span>
                                    {link('register', 'Создать аккаунт')}
                                </span>
                            }
                        >
                            {mailField}
                            {passwordFields}
                        </LoginForm>
                    ) : step === 'register' || step === 'register-code' ? (
                        <RegistrationForm
                            key={step}
                            {...controls}
                            verifying={verifying}
                            local={local}
                            email={mail}
                            cancel={() => change('register')}
                            ready={verifying ? code.length === 6 : !!access?.registration && agreed && validLogin && passwordRules.every(([, rule]) => rule.test(password))}
                            bottom={
                                verifying
                                    ? null
                                    : (
                                        <span className="entryPair">
                                            <span className="entryHint">Уже есть аккаунт?</span>
                                            {link('login', 'Войти')}
                                        </span>
                                    )
                            }
                        >
                            {verifying ? (
                                codeField
                            ) : (
                                <>
                                    {mailField}
                                    {passwordFields}
                                    <ul className="entryRules" aria-label="Требования к паролю">
                                        {passwordRules.map(([text, rule]) => <li key={text}
                                                                                 data-met={rule.test(password)}>
                                            <span
                                                aria-label={rule.test(password) ? 'Выполнено' : 'Не выполнено'}>{rule.test(password) ? '✓' : '×'}</span> {text}
                                        </li>)}
                                    </ul>
                                    <label className="entryConsent"><input type="checkbox" required checked={agreed}
                                                                           onChange={e => setAgreed(e.target.checked)}/>
                                        <span>Я принимаю <a href="/terms" target="_blank" rel="noreferrer">условия использования</a> и ознакомлен с <a
                                            href="/privacy-policy" target="_blank" rel="noreferrer">политикой конфиденциальности</a></span>
                                    </label>
                                </>
                            )}
                        </RegistrationForm>
                    ) : (
                        <RecoveryForm
                            key={step}
                            {...controls}
                            step={step}
                            bottom={
                                step === 'reset-email' ? link('login', 'Вернуться к входу') : link('reset-email', 'Назад')
                            }
                        >
                            {step === 'reset-code' ? codeField : step === 'reset-email' ? mailField : passwordFields}
                        </RecoveryForm>
                    )}
                </AnimatePresence>
            </section>
            {error && (
                <div className="entryToast">
                    <span role="alert">{error.replace(/\.+$/, '')}</span>
                    <button aria-label="Закрыть уведомление" onClick={() => fail('')}>
                        ×
                    </button>
                </div>
            )}
        </>
    )
}
