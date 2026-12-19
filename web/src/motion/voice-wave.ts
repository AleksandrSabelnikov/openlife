import { cssVar } from '../colors'
import { audioSignal, type SignalMode } from './audio-signal'

export type VoiceWave = {
  setMode(mode: SignalMode): void
  destroy(): void
}

// Keep a rolling envelope, never raw audio. Each column represents 32 ms.
const COLUMN_MS = 32
const HISTORY = 512

type WaveSource = {
  state: {mode: SignalMode}
  sample(now: number): {raw: number; level: number}
}

export function createVoiceWave(canvas: HTMLCanvasElement, signal: WaveSource = audioSignal): VoiceWave {
  const ctx = canvas.getContext('2d')
  if (!ctx) return { setMode() {}, destroy() {} }
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const levels = new Float32Array(HISTORY)
  const texture = Float32Array.from({length: 1024}, (_, i) => {
    const n = Math.sin(i * 73.17 + 3.19) * 43758.5453
    return n - Math.floor(n)
  })
  let mode = signal.state.mode
  let frame = 0, last = 0, elapsed = 0, head = 0
  let pitch = 8, size = 5

  const draw = () => {
    const {width, height} = canvas
    ctx.clearRect(0, 0, width, height)
    const middle = Math.round((height - size) / 2)
    const rows = Math.max(1, Math.floor(middle / pitch))
    const live = mode === 'recording' || mode === 'paused'
    const scroll = motion.matches ? 0 : elapsed / COLUMN_MS
    const count = Math.min(HISTORY, Math.ceil(width / pitch))
    for (let col = 0; col < count; col++) {
      const index = (head + HISTORY - col) % HISTORY
      const x = Math.round(width - size - (col + scroll) * pitch)
      const edge = Math.min(1, x / (width * .11), .6 + col / 12)
      if (edge <= 0) continue
      const level = motion.matches ? levels[head] : levels[index]
      const extent = level * rows
      const alpha = edge * (mode === 'paused' ? .48 : live ? 1 : .35)
      ctx.globalAlpha = alpha * (.35 + .6 * level)
      ctx.fillRect(x, middle, size, size)
      for (let row = 1; row <= Math.ceil(extent); row++) {
        const coverage = Math.min(1, extent - row + 1)
        const grain = texture[(index * 137 + row * 53) % texture.length]
        ctx.globalAlpha = alpha * coverage * (.62 + .38 * grain) * (1 - .42 * row / rows)
        ctx.fillRect(x, middle - row * pitch, size, size)
        ctx.fillRect(x, middle + row * pitch, size, size)
      }
    }
  }

  const tick = (now: number) => {
    const {raw, level} = signal.sample(now)
    elapsed += last ? Math.min(now - last, 100) : 0
    last = now
    while (elapsed >= COLUMN_MS) {
      head = (head + 1) % HISTORY
      levels[head] = 0
      elapsed -= COLUMN_MS
    }
    // Compress the dynamic range so soft speech stays visible without amplifying silence.
    const strength = Math.sqrt(Math.max(0, .68 * raw + .32 * level - .008))
    levels[head] = Math.max(levels[head], strength)
    draw()
    frame = requestAnimationFrame(tick)
  }

  const sync = () => {
    cancelAnimationFrame(frame)
    last = 0
    if (document.hidden) return
    draw()
    if (mode === 'recording') frame = requestAnimationFrame(tick)
  }

  const resize = () => {
    const ratio = Math.min(devicePixelRatio, 2)
    canvas.width = Math.round(canvas.clientWidth * ratio)
    canvas.height = Math.round(canvas.clientHeight * ratio)
    pitch = Math.round((canvas.clientWidth < 370 ? 4 : 5) * ratio)
    size = Math.round(pitch * .62)
    ctx.fillStyle = cssVar('--ink') || '#101010'
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  motion.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  resize()
  sync()

  return {
    setMode(next) {
      if (next === mode) return
      if (next !== 'paused' && !(next === 'recording' && mode === 'paused')) {
        levels.fill(0)
        elapsed = head = 0
      }
      mode = next
      sync()
    },
    destroy() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    },
  }
}
