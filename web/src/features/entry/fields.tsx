import {useState, useId, type FormEvent, type ReactNode} from 'react'
import {Eye, EyeOff} from 'lucide-react'
import {motion, useReducedMotion} from 'motion/react'

export function Panel({
                          title,
                          hint,
                          children,
                          submit,
                      }: {
    title: string
    hint?: string
    children: ReactNode
    submit: (form: HTMLFormElement) => void
}) {
    const reduced = useReducedMotion()
    return (
        <motion.div
            className="entryMode"
            initial={{opacity: 0, y: 8}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -6}}
            transition={{duration: reduced ? 0 : 0.22}}
        >
            <h1>{title}</h1>
            {hint && <p className="entrySub">{hint}</p>}
            <form
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                    e.preventDefault()
                    submit(e.currentTarget)
                }}
            >
                {children}
            </form>
        </motion.div>
    )
}

export function Field({
                          label,
                          value,
                          set,
                          type = 'text',
                          name,
                          autoComplete,
                          minLength,
                          maxLength,
                          autoFocus,
                          accessory,
                          error,
                      }: {
    label: string
    value: string
    set: (v: string) => void
    name: string
    type?: string
    autoComplete?: string
    minLength?: number
    maxLength?: number
    autoFocus?: boolean
    accessory?: ReactNode
    error?: string
}) {
    const [visible, show] = useState(false)
    const id = useId()
    return (
        <div className="entryField">
            <div className="entryFieldHead"><label htmlFor={id}>{label}</label>{accessory}</div>
            <div className="block">
                <input
                    id={id}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    type={visible ? 'text' : type}
                    name={name}
                    autoComplete={autoComplete}
                    required
                    minLength={minLength}
                    maxLength={maxLength}
                    value={value}
                    autoFocus={autoFocus}
                    onChange={(e) => set(e.target.value)}
                />
                {type === 'password' && (
                    <button
                        className="eye"
                        type="button"
                        aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
                        onClick={() => show(!visible)}
                    >
                        {visible ? <EyeOff size={16}/> : <Eye size={16}/>}
                    </button>
                )}
            </div>
            {error && <span className="entryFieldError" id={`${id}-error`} role="status">{error}</span>}
        </div>
    )
}

export function CodeField({
                              value,
                              set,
                              error,
                              remaining,
                              resend,
                              busy,
                              reset,
                          }: {
    value: string
    set: (v: string) => void
    error: string
    remaining: number
    resend: () => void
    busy: boolean
    reset: boolean
}) {
    const id = useId(),
        label = reset ? 'Код восстановления' : 'Код из письма'
    return (
        <>
            <label className="block">
                <input
                    autoFocus
                    aria-label={label}
                    placeholder={label}
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={value}
                    onChange={(e) => set(e.target.value.replace(/\D/g, ''))}
                    aria-invalid={!!error}
                    aria-describedby={error ? id : undefined}
                />
            </label>
            {error && (
                <p className="codeError" role="alert" id={id}>
                    {error}
                </p>
            )}
            <p className="otpHint">
                <button type="button" className="linkish" onClick={resend} disabled={busy || remaining > 0}>
                    {remaining ? `Отправить ещё раз (${remaining} с)` : 'Отправить ещё раз'}
                </button>
            </p>
        </>
    )
}

export function Link({
                         children,
                         onClick,
                         disabled,
                     }: {
    children: ReactNode
    onClick: () => void
    disabled: boolean
}) {
    return (
        <button type="button" className="linkish" disabled={disabled} onClick={onClick}>
            {children}
        </button>
    )
}

const strength = (pw: string) => {
    const c = [/[a-zа-яё]/, /[A-ZА-ЯЁ]/, /\d/, /[^A-Za-z0-9а-яёА-ЯЁ]/].filter((r) => r.test(pw)).length
    if (pw.length >= 16 && c >= 3) return 3
    if (pw.length >= 12 && c >= 2) return 2
    return 1
}

export function StrengthLine({pw}: { pw: string }) {
    if (!pw) return null
    const s = strength(pw)
    const colors = ['#e5484d', '#e8a33d', '#3e9b4f']
    return (
        <div className="strength" aria-live="polite">
            <i style={{width: `${(s / 3) * 100}%`, background: colors[s - 1]}}/>
        </div>
    )
}
