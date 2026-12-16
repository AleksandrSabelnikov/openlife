import {useEffect, useState} from 'react'
import {request} from '../../api'

type Access = {registration: boolean; recovery: boolean; local_accounts: boolean; contact: string | null}

export function useAccess(attempt = 0) {
    const [access, setAccess] = useState<Access | null>()
    useEffect(() => {
        setAccess(undefined)
        const controller = new AbortController()
        const {signal} = controller
        void request<Access>('/public/access', undefined, {signal})
            .then(value => { if (!signal.aborted) setAccess(value) })
            .catch(() => { if (!signal.aborted) setAccess(null) })
        return () => controller.abort()
    }, [attempt])
    return access
}
