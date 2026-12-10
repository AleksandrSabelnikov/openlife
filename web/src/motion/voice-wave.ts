// Voice Wave Renderer (spec §6/§8): the brand voice surface.
//
// Five smooth overlapping lines with distinct opacity and slow phase drift.
// Their amplitude is driven by the REAL microphone signal (Audio Signal
// Controller): RMS → adaptive normalization → attack/release envelope.
// Speech onsets spawn soft pulses that propagate along the composition and
// ripple through the layers with a spatial offset (the phase shift).
//
// Rendering rules (spec §21): Canvas 2D, devicePixelRatio capped at 2,
// pre-allocated point buffers, no React state per frame, the loop stops
// when the tab is hidden and when the signal is fully at rest, and every
// resource is released on destroy. The line shape is synthesized
// mathematically — its amplitude and dynamics come from the real signal,
// never a fake oscilloscope.
import { cssVar } from '../colors'
import { audioSignal, type Pulse, type SignalMode, type SignalState } from './audio-signal'
import { prefersReducedMotion } from './tokens'

const LAYERS = 5
const LAYER_ALPHA = [0.52, 0.4, 0.3, 0.22, 0.15]
const LAYER_SCALE = [1.0, 0.86, 0.7, 0.55, 0.42]
// Spatial frequencies (cycles across the width), drift speeds (rad/s) and
// per-term weight: 3–7 smooth crossing lines built from 3 sine terms each.
const TERMS = [
  { w: 1.4, s: 0.9, a: 0.55 },
  { w: 2.9, s: 1.7, a: 0.3 },
  { w: 5.2, s: 2.6, a: 0.15 },
]
const PULSE_TRAVEL = 1.45   // seconds to cross the canvas
const PULSE_WIDTH = 0.11    // gaussian sigma, fraction of the width
const EDGE_FADE = 0.1       // symmetric fade at both ends
const STEP = 3              // px between path points
const REST_LEVEL = 0.004

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (Number.isNaN(n)) return [128, 128, 128]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export type VoiceWave = {
  setMode(mode: SignalMode): void
  destroy(): void
}

// Demo signal for the design-system playground (spec §24): a smooth
// synthetic level with a regular pulse. Clearly labeled as synthetic in the
// UI — product surfaces always use the real microphone signal.
function demoSignal(t: number): SignalState {
  const level = Math.max(0, 0.3 + 0.2 * Math.sin(t * 0.9) + 0.18 * Math.sin(t * 2.3 + 1.1) + 0.1 * Math.sin(t * 4.1 + 2.2))
  const pulses: Pulse[] = []
  const phase = t % 1.7
  if (phase < 1.6) pulses.push({ t0: t - phase, strength: 0.7 })
  return { mode: 'recording', level, raw: level, silenceFor: 0, pulses }
}

export function createVoiceWave(canvas: HTMLCanvasElement, opts: { compact?: boolean; demo?: boolean } = {}): VoiceWave {
  const ctx = canvas.getContext('2d')
  if (!ctx) return { setMode() {}, destroy() {} }
  let raf = 0
  let running = false
  let mode: SignalMode = opts.demo ? 'recording' : audioSignal.state.mode
  let destroyed = false
  let w = 0, h = 0
  let ink: [number, number, number] = [0, 0, 0]
  let muted: [number, number, number] = [0, 0, 0]
  const reduced = prefersReducedMotion()
  // Pre-allocated per-layer point buffers (no allocation in the frame loop).
  let maxSteps = 0
  const buf: Float32Array[] = Array.from({ length: LAYERS }, () => new Float32Array(0))
  const stepCount = () => Math.ceil(w / STEP) + 2

  const palette = () => {
    ink = hexToRgb(cssVar('--ink') || '#101010')
    muted = hexToRgb(cssVar('--muted') || '#6b6b70')
  }

  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    w = Math.max(10, Math.round(rect.width))
    h = Math.max(10, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const need = stepCount()
    if (need > maxSteps) {
      maxSteps = need
      for (let i = 0; i < LAYERS; i++) buf[i] = new Float32Array(maxSteps)
    }
    drawStill(audioSignal.state)
  }

  const color = (rgb: [number, number, number], alpha: number) =>
    `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`

  // Symmetric window: 1 in the middle, cosine fade over EDGE_FADE at both ends.
  const windowAt = (u: number) => {
    if (u < EDGE_FADE) return 0.5 - 0.5 * Math.cos((Math.PI * u) / EDGE_FADE)
    if (u > 1 - EDGE_FADE) return 0.5 + 0.5 * Math.cos((Math.PI * (u - (1 - EDGE_FADE))) / EDGE_FADE)
    return 1
  }

  // Pulse propagation: each onset is a gaussian swell traveling left→right;
  // every layer samples it slightly behind — the visual phase shift.
  const pulseBump = (u: number, s: SignalState, layer: number, t: number) => {
    let bump = 0
    for (const p of s.pulses) {
      const age = t - p.t0
      if (age < 0 || age > PULSE_TRAVEL) continue
      const pos = (age / PULSE_TRAVEL) * (1 + 2 * PULSE_WIDTH) - PULSE_WIDTH + layer * 0.022
      const d = u - pos
      const decay = 1 - age / PULSE_TRAVEL
      bump += p.strength * decay * Math.exp(-(d * d) / (2 * PULSE_WIDTH * PULSE_WIDTH))
    }
    return bump
  }

  const layerY = (i: number, u: number, t: number, s: SignalState, mid: number, amp: number) => {
    let y = 0
    for (const term of TERMS) {
      const dir = i % 2 === 0 ? 1 : -1
      y += Math.sin(u * Math.PI * 2 * term.w + dir * t * term.s + i * 0.83) * term.a
    }
    const env = s.level * (0.72 + 0.28 * Math.sin(i * 1.7 + t * 0.5))
    const a = amp * windowAt(u) * env * LAYER_SCALE[i]
    return mid + y * a * 0.62 + a * 0.38 * pulseBump(u, s, i, t)
  }

  // The live multi-layer composition.
  const drawLive = (t: number, s: SignalState) => {
    ctx.clearRect(0, 0, w, h)
    const mid = h / 2
    const amp = h * (opts.compact ? 0.42 : 0.38)
    const n = stepCount()
    const px = (k: number) => k * (w / (n - 1))
    for (let i = 0; i < LAYERS; i++) {
      const b = buf[i]
      for (let k = 0; k < n; k++) b[k] = layerY(i, k / (n - 1), t, s, mid, amp)
      ctx.beginPath()
      ctx.moveTo(0, b[0])
      for (let k = 1; k < n - 1; k++) {
        ctx.quadraticCurveTo(px(k), b[k], (px(k) + px(k + 1)) / 2, (b[k] + b[k + 1]) / 2)
      }
      ctx.lineTo(w, b[n - 1])
      ctx.strokeStyle = color(ink, LAYER_ALPHA[i])
      ctx.lineWidth = i === 0 ? 1.6 : 1.1
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
  }

  // Neutral waiting indicator: one calm breathing line (requesting).
  const drawBreathing = (t: number) => {
    ctx.clearRect(0, 0, w, h)
    const mid = h / 2
    const n = stepCount()
    const b = buf[0]
    const amp = h * 0.05 * (0.5 + 0.5 * Math.sin(t * (Math.PI / 1.2)))
    for (let k = 0; k < n; k++) {
      const u = k / (n - 1)
      b[k] = mid + Math.sin(u * Math.PI * 3 + t * 0.8) * amp * windowAt(u)
    }
    const px = (k: number) => k * (w / (n - 1))
    ctx.beginPath()
    ctx.moveTo(0, b[0])
    for (let k = 1; k < n - 1; k++) ctx.quadraticCurveTo(px(k), b[k], (px(k) + px(k + 1)) / 2, (b[k] + b[k + 1]) / 2)
    ctx.lineTo(w, b[n - 1])
    ctx.strokeStyle = color(muted, 0.5)
    ctx.lineWidth = 1.3
    ctx.lineJoin = 'round'
    ctx.stroke()
  }

  // Rest / reduced motion: a still line plus a compact level indicator
  // (spec §22 — the allowed substitute; status text and timer stay in DOM).
  const drawStill = (s?: SignalState) => {
    ctx.clearRect(0, 0, w, h)
    const mid = Math.round(h / 2) + 0.5
    const level = s?.level ?? 0
    if (mode === 'error' || mode === 'disconnected') ctx.fillStyle = color(muted, 0.45)
    else if (mode === 'recording' || mode === 'paused') ctx.fillStyle = color(ink, 0.45)
    else ctx.fillStyle = color(muted, 0.35)
    ctx.fillRect(0, mid, w, 1)
    if ((mode === 'recording' || mode === 'paused') && level > 0.01) {
      const mw = Math.max(3, Math.round(w * 0.28 * Math.min(1, level)))
      ctx.fillStyle = color(ink, 0.65)
      ctx.fillRect(w - mw, mid - 2, mw, 4)
    }
  }

  const signalAt = (now: number): SignalState =>
    opts.demo ? demoSignal(now / 1000) : audioSignal.sample(now)

  const frame = (now: number) => {
    if (destroyed || !running) return
    const t = now / 1000
    const s = signalAt(now)
    if (!document.hidden) {
      if (reduced) drawStill(s)
      else if (mode === 'requesting') drawBreathing(t)
      else drawLive(t, s)
    }
    const live = opts.demo || mode === 'recording' || mode === 'requesting'
    if (!live && s.level < REST_LEVEL) {
      stop()
      if (reduced) drawStill(s)
      return
    }
    raf = requestAnimationFrame(frame)
  }

  const start = () => {
    if (destroyed || running) return
    running = true
    raf = requestAnimationFrame(frame)
  }

  const stop = () => {
    running = false
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  const syncMode = () => {
    const live = mode === 'recording' || mode === 'requesting'
    if (live || audioSignal.state.level >= REST_LEVEL) start()
    else { stop(); drawStill(audioSignal.state) }
  }

  function setMode(m: SignalMode) {
    if (m === mode) return
    mode = m
    syncMode()
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  const onTheme = () => {
    palette()
    if (!running) drawStill(audioSignal.state)
  }
  window.addEventListener('openlife:themechange', onTheme)
  const onVis = () => {
    // Capture (MediaRecorder) is independent; only the decorative loop
    // pauses in a background tab and resumes on return.
    if (document.hidden) stop()
    else start()
  }
  document.addEventListener('visibilitychange', onVis)

  palette()
  resize()
  syncMode()

  function destroy() {
    destroyed = true
    stop()
    ro.disconnect()
    window.removeEventListener('openlife:themechange', onTheme)
    document.removeEventListener('visibilitychange', onVis)
  }
  return { setMode, destroy }
}
