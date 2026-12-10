import {useEffect, useState, type RefObject} from 'react'
import {v2} from '../../api'

// The browser streams the source with native Range requests. The session token
// is used only to issue the short-lived, path-scoped HttpOnly playback cookie.
export function usePlaybackSource(id: string, token: string, ready: boolean, audio: RefObject<HTMLAudioElement | null>) {
    const [url, setUrl] = useState('')
    const [failed, setFailed] = useState(false)
    const [version, retry] = useState(0)
    useEffect(() => {
        if (!ready) { setUrl(''); return }
        const c = new AbortController()
        let renewAt = 0, timer: number | undefined, pending = false
        async function renew() {
            if (pending || Date.now() < renewAt) return
            pending = true
            try {
                const lease = await v2<{url: string; ttl: number}>(token, `/meetings/${id}/playback`, {
                    method: 'POST', signal: c.signal,
                })
                if (c.signal.aborted) return
                setUrl(lease.url)
                setFailed(false)
                const el = audio.current
                if (el?.error) {
                    const at = el.currentTime
                    el.load()
                    el.currentTime = at
                }
                const delay = Math.max(1000, (lease.ttl - 60) * 1000)
                renewAt = Date.now() + delay
                window.clearTimeout(timer)
                timer = window.setTimeout(resume, delay)
            } catch {
                if (!c.signal.aborted) setFailed(true)
            } finally { pending = false }
        }
        function resume() {
            if (!document.hidden || (audio.current && !audio.current.paused)) void renew()
        }
        void renew()
        document.addEventListener('visibilitychange', resume)
        window.addEventListener('online', resume)
        return () => {
            c.abort()
            window.clearTimeout(timer)
            document.removeEventListener('visibilitychange', resume)
            window.removeEventListener('online', resume)
        }
    }, [id, token, ready, audio, version])
    return {url, failed, reportError: () => setFailed(true), retry: () => retry(v => v + 1)}
}
