import {json, request} from '../../api'

export function submit<T>(path: string, body: unknown) {
    return request<T>(path, undefined, json('POST', body))
}

const AUTH_ERRORS: Record<string, string> = {
    invalid_credentials: 'Неверная почта или пароль',
    otp_limit: 'Слишком много попыток. Запросите новый код',
    otp_rate_limited: 'Слишком много запросов. Попробуйте позже',
    otp_resend_limited: 'Запросите новый код через минуту',
    otp_send_failed: 'Не удалось отправить письмо. Попробуйте позже',
    otp_required: 'Для регистрации нужен код из письма',
    registration_conflict: 'Эта почта уже зарегистрирована — попробуйте войти',
    registration_disabled: 'Регистрация сейчас отключена',
    otp_invalid: 'Код не подходит. Проверьте письмо и попробуйте ещё раз',
    reset_link_invalid: 'Код восстановления недействителен — запросите новый',
}

export function message(e: unknown): string {
    const d = e instanceof Error ? e.message : String(e)
    if (AUTH_ERRORS[d]) return AUTH_ERRORS[d]
    if (d === 'HTTP 422') return 'Проверьте поля формы.'
    if (d.startsWith('HTTP 5') || d === 'Failed to fetch') return 'Сервер недоступен. Попробуйте через минуту'
    return 'Не удалось выполнить действие. Попробуйте чуть позже'
}

export const recoveryKey = 'openlife.pendingRecovery'

export function readRecovery(): { email: string; sent: number } | null {
    try {
        const data = JSON.parse(sessionStorage.getItem(recoveryKey) || 'null')
        const age = Date.now() - data?.sent
        if (typeof data?.email === 'string' && age >= 0 && age < 15 * 60_000) return data
    } catch {
        /* No pending recovery. */
    }
    return null
}

export async function sendCode(email: string, purpose: 'reset' | 'register'): Promise<string> {
    const res = await fetch('/api/v1/auth/otp', json('POST', {email, purpose}))
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw Error(body.detail || `HTTP ${res.status}`)
    return body.code ?? ''
}
