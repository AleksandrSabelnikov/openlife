import {useEffect, useRef, useState} from 'react'
import {json, request, v2} from '../../api'
import {navigate} from '../../router'
import {Icon} from '../../icons'
import {ease} from '../../soundText'

export function Welcome({token, done}: { token?: string; done: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(false)
    const [voice, setVoice] = useState(false)
    useEffect(() => {
        if (!token) return
        const c = new AbortController()
        void v2<{available:boolean; enrolled:boolean}>(token, '/voice', {signal:c.signal})
            .then(s => setVoice(s.available && !s.enrolled)).catch(() => {})
        return () => c.abort()
    }, [token])
    useEffect(() => {
        const el = dialog.current!
        el.showModal()
        return () => el.close()
    }, [])

    async function finish(destination?: string) {
        if (busy) return
        setBusy(true)
        try {
            if (token) await request('/settings/onboarding', token, json('PUT', {step: 4}))
            done()
            if (destination) navigate(destination)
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
            <WelcomeSignal/>
        </div>
        <button className="welcome-close" aria-label="Закрыть приветствие" disabled={busy}
                onClick={() => void finish()}><Icon name="close" size={16}/></button>
        <div className="welcome-copy">
            <h2 id="welcome-title">Добро пожаловать в OpenLife</h2>
            <p>{token ? 'Откройте диктофон и запишите несколько фраз. После остановки вы сможете прослушать запись и сформировать протокол' :
                'Записывайте разговоры, находите важные моменты и возвращайтесь к ним в протоколе встречи'}</p>
            {error && <p role="alert">Не удалось сохранить выбор — попробуйте ещё раз</p>}
            <div className="welcome-actions">
                {token && <button className="solid" disabled={busy} onClick={() => void finish('/app/record')}>Открыть диктофон</button>}
                <button className={token ? undefined : 'solid'} disabled={busy} onClick={() => void finish()}>Открыть кабинет</button>
                {voice && <button disabled={busy} onClick={() => void finish('/app/settings?section=voice')}>Настроить распознавание моего голоса</button>}
            </div>
        </div>
    </dialog>
}

const greetings = ['Рады вас видеть', 'Звук в текст', 'Слова в идеи', 'Идеи в планы', 'Планы в дела']
const phraseSeconds = 5.2

function WelcomeSignal() {
    const ref = useRef<HTMLCanvasElement>(null)
    useEffect(() => {
        const canvas = ref.current!
        const context = canvas.getContext('2d')
        if (!context) return
        const ctx = context
        const motion = matchMedia('(prefers-reduced-motion: reduce)')
        let frame = 0, last = 0, time = 0, travel = 0
        let targets: {x:number; y:number}[][] = []
        let pixels: {u:number; v:number; seed:number}[] = []
        let size = 0
        function paint(now: number) {
            const dt = last ? Math.min(now - last, 64) / 1000 : 0
            last = now
            time += dt
            const elapsed = motion.matches ? 2.5 : time
            const t = elapsed % phraseSeconds
            const letters = targets[Math.floor(elapsed / phraseSeconds) % targets.length]
            const {width, height} = canvas
            // Stop wrapping particles at the edges while they are travelling into letters.
            travel += dt * .16 * (1 - ease((t - .25) / .35) + ease((t - 4.7) / .4))
            ctx.clearRect(0, 0, width, height)
            ctx.fillStyle = '#101012'
            for (let i = 0; i < pixels.length; i++) {
                const {u, v, seed} = pixels[i]
                const {x, y} = letters[i % letters.length]
                const pos = (u + 1 - travel % 1) % 1
                const phase = pos * 14 + time * 2.2
                const amplitude = Math.sin(phase) * (.69 + .26 * Math.cos(phase * .58 - time))
                const waveY = height * (.5 + (.12 + v * .36) * amplitude + (seed - .5) * .10)
                const lag = x / width * .42 + seed * .24
                const blend = ease((t - .6 - lag) / .95) * (1 - ease((t - 3.2 - lag) / .84))
                const spread = 4 * blend * (1 - blend)
                const px = pos * width * (1 - blend) + x * blend + (seed - .5) * width * .12 * spread
                const py = waveY * (1 - blend) + y * blend + v * height * .32 * spread
                const fade = ease(Math.min(pos, 1 - pos) * 9)
                ctx.globalAlpha = (.25 + seed * .68) * fade * (1 - blend) + blend * .97
                ctx.fillRect(Math.round(px - size/2), Math.round(py - size/2), size, size)
            }
            if (!motion.matches) frame = requestAnimationFrame(paint)
        }

        function sync() {
            cancelAnimationFrame(frame)
            last = 0
            if (!document.hidden && pixels.length) paint(performance.now())
        }

        function layout() {
            if (!canvas.isConnected || !canvas.clientWidth) return
            const ratio = 2
            const width = canvas.width = Math.round(canvas.clientWidth * ratio)
            const height = canvas.height = Math.round(canvas.clientHeight * ratio)
            const fontSize = Math.min(width * .096, height * .56)
            const pitch = Math.max(3, Math.round(fontSize / 21))
            size = pitch - 1
            // Sample Geist once on a square grid, then move those same pixels on every frame.
            ctx.font = `660 ${fontSize}px "Geist Variable", sans-serif`
            ctx.textAlign = 'center'
            const metrics = ctx.measureText(greetings[0])
            const baseline = (height + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2
            targets = greetings.map(text => {
                ctx.clearRect(0, 0, width, height)
                ctx.fillText(text, width / 2, baseline, width * .88)
                const mask = ctx.getImageData(0, 0, width, height).data
                const points = []
                for (let x = 0; x < width; x += pitch) {
                    for (let y = 0; y < height; y += pitch) {
                        if (mask[(y * width + x) * 4 + 3] >= 110) points.push({x, y})
                    }
                }
                return points
            })
            // Keep the wave continuous even when the next phrase uses fewer pixels.
            const length = Math.max(...targets.map(points => points.length))
            pixels = Array.from({length}, (_, index) => {
                const i = index + 1
                const seed = Math.sin(i * 73.17) * 43758.5453
                return {u: i * .618034 % 1, v: Math.sin(i * 13.41), seed: seed - Math.floor(seed)}
            })
            sync()
        }
        const resize = new ResizeObserver(layout)
        resize.observe(canvas)
        void document.fonts.load('660 40px "Geist Variable"', greetings.join('')).then(layout)
        motion.addEventListener('change', sync)
        document.addEventListener('visibilitychange', sync)
        return () => {
            cancelAnimationFrame(frame)
            resize.disconnect()
            motion.removeEventListener('change', sync)
            document.removeEventListener('visibilitychange', sync)
        }
    }, [])
    return <canvas ref={ref} className="welcome-wave"/>
}
