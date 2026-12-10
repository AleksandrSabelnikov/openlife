import {useEffect, useRef, useState} from 'react'
import {json, request} from '../../api'
import {Icon} from '../../icons'

export function Welcome({token, done}: { token?: string; done: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(false)
    useEffect(() => {
        const el = dialog.current!
        el.showModal()
        return () => el.close()
    }, [])

    async function finish() {
        if (busy) return
        setBusy(true)
        try {
            if (token) await request('/settings/onboarding', token, json('PUT', {step: 4}))
            done()
        } catch {
            setError(true)
            setBusy(false)
        }
    }

    return <dialog ref={dialog} className="welcome-card" aria-labelledby="welcome-title"
                   onCancel={e => {
                       e.preventDefault();
                       void finish()
                   }}>
        <div className="welcome-cover" aria-hidden="true">
            <span>OpenLife</span>
            <div className="welcome-wave">
                <svg viewBox="0 0 480 36" preserveAspectRatio="xMidYMid slice" focusable="false">
                    <WaveTrack/>
                </svg>
            </div>
        </div>
        <button className="welcome-close" aria-label="Закрыть приветствие" disabled={busy}
                onClick={() => void finish()}><Icon name="close" size={16}/></button>
        <div className="welcome-copy">
            <h2 id="welcome-title">Добро пожаловать в OpenLife</h2>
            <p>Записывайте разговоры, находите важные моменты и возвращайтесь к ним в протоколе встречи.</p>
            {error && <p role="alert">Не удалось сохранить выбор. Попробуйте ещё раз</p>}
            <div className="welcome-actions">
                <button className="solid" disabled={busy} onClick={() => void finish()}>Открыть кабинет</button>
            </div>
        </div>
    </dialog>
}

function WaveTrack() {
    const path = useRef<SVGPathElement>(null)
    useEffect(() => {
        const el = path.current!
        const motion = matchMedia('(prefers-reduced-motion: reduce)')
        let level = 0.4, target = 0.6, remaining = 0
        const next = () => {
            if (--remaining <= 0) {
                target = Math.random() ** 1.5
                remaining = 4 + Math.floor(Math.random() * 12)
            }
            level += (target - level) * .28
            return 2 + level * (6 + Math.random() * 9)
        }
        const heights = Array.from({length: 98}, next)
        const draw = () => el.setAttribute('d', heights.map((h, i) => `M${5 * i} ${18 - h}v${2 * h}`).join(' '))
        let frame = 0, last = 0, offset = 0

        function tick(time: number) {
            offset += last ? Math.min(time - last, 100) * .045 : 0
            last = time
            if (offset >= 5) {
                offset -= 5;
                heights.shift();
                heights.push(next());
                draw()
            }
            el.setAttribute('transform', `translate(${-offset} 0)`)
            frame = requestAnimationFrame(tick)
        }

        function sync() {
            cancelAnimationFrame(frame)
            last = 0
            if (!motion.matches) frame = requestAnimationFrame(tick)
        }

        draw();
        sync()
        motion.addEventListener('change', sync)
        return () => {
            cancelAnimationFrame(frame);
            motion.removeEventListener('change', sync)
        }
    }, [])
    return <path ref={path} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/>
}
