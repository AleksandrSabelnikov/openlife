import type {ReactNode} from 'react'
import {useEffect, useRef} from 'react'
import {Panel} from './fields'

type Props = {
    submit: (form: HTMLFormElement) => void
    busy: boolean
    ready?: boolean
    bottom?: ReactNode
    children: ReactNode
}

function Form({
                  title,
                  hint,
                  action,
                  busy,
                  ready = true,
                  bottom,
                  children,
                  submit,
              }: Props & {
    title: string
    hint?: string
    action: string
}) {
    return (
        <Panel title={title} hint={hint} submit={submit}>
            {children}
            <button className="primary" disabled={busy || !ready}>
                {busy ? 'Подождите…' : action}
            </button>
            {bottom && <div className="entryLinks">{bottom}</div>}
        </Panel>
    )
}

export function LoginForm(props: Props) {
    return <Form {...props} title="С возвращением!" action="Войти"/>
}

export function RegistrationForm({verifying, email, cancel, local, ...props}: Props & {
    local: boolean;
    verifying: boolean;
    email: string;
    cancel: () => void
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        if (!verifying) return
        const el = dialog.current!
        el.showModal()
        return () => el.close()
    }, [verifying])
    if (!verifying) return <Form {...props} title="Создайте аккаунт"
                                 hint={local ? 'Логин от 3 до 32 символов: буквы, цифры, дефис и подчёркивание — начните с буквы или цифры' : 'Укажите почту и придумайте пароль — на следующем шаге мы попросим код из письма'}
                                 action="Зарегистрироваться"/>
    return <dialog ref={dialog} className="entryVerification" aria-label="Подтвердите почту"
                   onCancel={e => {
                       e.preventDefault();
                       if (!props.busy) cancel()
                   }}>
        <button type="button" className="entryClose" aria-label="Изменить данные" disabled={props.busy}
                onClick={cancel}>×
        </button>
        <p className="mobile-entry-caption">Регистрация · Шаг 2 из 2</p>
        <Form {...props} title="Подтвердите почту"
              hint={`Введите код из письма на ${email}, чтобы завершить регистрацию`}
              action="Подтвердить и войти"/>
    </dialog>
}

const recovery = {
    'reset-email': ['Забыли пароль?', 'Укажите почту — отправим код восстановления', 'Получить код'],
    'reset-code': ['Подтвердите код', 'Введите шестизначный код из письма', 'Подтвердить код'],
    'new-password': ['Новый пароль', 'Код подтверждён — придумайте новый пароль', 'Сменить пароль'],
} as const

export function RecoveryForm({step, ...props}: Props & { step: keyof typeof recovery }) {
    const [title, hint, action] = recovery[step]
    return <Form {...props} title={title} hint={hint} action={action}/>
}
