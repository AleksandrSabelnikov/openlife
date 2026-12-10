// OpenLife Particle Engine — the brand dot-graphics core (design system,
// Phase 5). One Canvas 2D renderer, one point set, many geometries:
//
//   Geometries (targets): sphere, wave, ring, cloud, matrix, vortex, orbit,
//   assembly, dissolve. Switching a geometry never rebuilds the field —
//   every point eases from its current 3D position to the new target, so
//   forms dissolve into each other organically.
//
//   States: the assistant's real states drive mode, speed, opacity and the
//   amplitude of the audio deformation (idle, connecting, listening,
//   recording, transcribing, thinking, searching, executing, speaking,
//   success, error, disabled).
//
// Audio reactivity uses the existing Audio Signal Controller (one shared
// AudioContext/Analyser per stream, owned by the recorder). The engine PULLS
// the smoothed level via sample() inside its own rAF loop — zero React state
// per frame, no extra microphone permission, no parallel audio service.
// In demo mode (Component Lab only) a clearly-labeled synthetic signal is
// used instead.
//
// Performance rules (mirroring the Voice Wave renderer):
//   - Canvas 2D, devicePixelRatio capped at 2;
//   - pre-allocated Float32Array point buffers, no allocation in the frame
//     loop (alpha via globalAlpha, one fillStyle per frame);
//   - adaptive point count from the visible area;
//   - the loop stops when the tab is hidden and on destroy, every resource
//     is released;
//   - prefers-reduced-motion: a single still frame per state change.

import { cssVar } from '../colors'
import { audioSignal } from './audio-signal'
import { prefersReducedMotion } from './tokens'

export type DotGeometry =
  | 'sphere' | 'wave' | 'ring' | 'cloud' | 'matrix'
  | 'vortex' | 'orbit' | 'assembly' | 'dissolve'

export type OrbState =
  | 'idle' | 'connecting' | 'listening' | 'recording'
  | 'transcribing' | 'thinking' | 'searching' | 'executing'
  | 'speaking' | 'success' | 'error' | 'disabled'

// Per-state tuning: target geometry, yaw speed (rad/s), base opacity, and
// how much the live signal deforms the field (0 = unaffected).
const STATE_CFG: Record<OrbState, {
  geo: DotGeometry; yaw: number; alpha: number; levelGain: number; dot: number
}> = {
  idle:         { geo: 'sphere',     yaw: 0.06,  alpha: 0.52,  levelGain: 0.35, dot: 1.00 },
  connecting:   { geo: 'assembly',   yaw: 0.10,  alpha: 0.70,  levelGain: 0.30, dot: 1.00 },
  listening:    { geo: 'sphere',     yaw: 0.08,  alpha: 0.80,  levelGain: 1.00, dot: 1.05 },
  recording:    { geo: 'sphere',     yaw: 0.08,  alpha: 0.85,  levelGain: 1.15, dot: 1.10 },
  transcribing: { geo: 'wave',       yaw: 0.05,  alpha: 0.68,  levelGain: 0.55, dot: 0.95 },
  thinking:     { geo: 'cloud',      yaw: 0.16,  alpha: 0.55,  levelGain: 0.20, dot: 0.95 },
  searching:    { geo: 'sphere',     yaw: 0.10,  alpha: 0.62,  levelGain: 0.40, dot: 1.00 },
  executing:    { geo: 'matrix',     yaw: 0.04,  alpha: 0.66,  levelGain: 0.30, dot: 0.85 },
  speaking:     { geo: 'sphere',     yaw: 0.08,  alpha: 0.85,  levelGain: 1.10, dot: 1.10 },
  success:      { geo: 'assembly',   yaw: 0.12,  alpha: 0.80,  levelGain: 0.50, dot: 1.05 },
  error:        { geo: 'cloud',      yaw: 0.03,  alpha: 0.35,  levelGain: 0.10, dot: 0.90 },
  disabled:     { geo: 'sphere',     yaw: 0,     alpha: 0.25,  levelGain: 0,    dot: 0.90 },
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const MORPH_TAU = 0.28   // seconds: point→target easing constant (soft morph)
const REST_LEVEL = 0.004

export interface ParticleOrb {
  setState(s: OrbState): void
  setGeometry(g: DotGeometry | null): void  // null clears the manual override
  setDemo(on: boolean): void
  setDensity(mult: number): void            // 0.4–2.0, re-seeds the field
  destroy(): void
}

// Synthetic signal for the Component Lab (marked "демо" in the UI).
function demoSignal(t: number): number {
  return Math.max(0, 0.30 + 0.22 * Math.sin(t * 0.9) + 0.16 * Math.sin(t * 2.3 + 1.1) + 0.08 * Math.sin(t * 4.1 + 2.2))
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (Number.isNaN(n)) return [128, 128, 128]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function createParticleOrb(canvas: HTMLCanvasElement, opts: { demo?: boolean; density?: number } = {}): ParticleOrb {
  const ctx = canvas.getContext('2d')
  if (!ctx) return { setState() {}, setGeometry() {}, setDemo() {}, setDensity() {}, destroy() {} }

  let raf = 0
  let running = false
  let destroyed = false
  let w = 0, h = 0
  let ink: [number, number, number] = [16, 16, 16]
  let state: OrbState = 'idle'
  let geoOverride: DotGeometry | null = null
  let demo = !!opts.demo
  let density = opts.density ?? 1
  let yaw = Math.random() * Math.PI * 2
  let lastNow = 0
  let lastFrame = 0
  const reduced = prefersReducedMotion()

  // ---- point field (pre-allocated, re-seeded on resize/density) ----
  let n = 0
  let px: Float32Array = new Float32Array(0)   // current position
  let py: Float32Array = new Float32Array(0)
  let pz: Float32Array = new Float32Array(0)
  let rx: Float32Array = new Float32Array(0)   // static random unit vectors
  let ry: Float32Array = new Float32Array(0)
  let rz: Float32Array = new Float32Array(0)
  let seed: Float32Array = new Float32Array(0)

  const targetCount = () => {
    const area = Math.max(0, w * h)
    return Math.round(Math.max(60, Math.min(420, area / 820)) * density)
  }

  const reseed = () => {
    n = targetCount()
    px = new Float32Array(n); py = new Float32Array(n); pz = new Float32Array(n)
    rx = new Float32Array(n); ry = new Float32Array(n); rz = new Float32Array(n)
    seed = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      // Random point in the unit ball (rejection-free: gaussian-ish mix).
      const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2
      const rr = Math.sqrt(Math.max(0, 1 - u * u))
      rx[i] = Math.cos(ph) * rr; ry[i] = u; rz[i] = Math.sin(ph) * rr
      seed[i] = Math.random()
      // Start scattered (assembly feel) so the first frame resolves inward.
      const k = 1.8 + Math.random() * 0.9
      px[i] = rx[i] * k; py[i] = ry[i] * k; pz[i] = rz[i] * k
    }
  }

  // ---- geometry targets (unit space) ----

  const sphereTarget = (i: number, t: number, level: number, o: number[]) => {
    const y0 = 1 - (2 * (i + 0.5)) / n
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0))
    const a = i * GOLDEN // yaw is applied at projection time
    // Audio deformation: a slow traveling bulge, scaled by the real level.
    const d = 1 + level * 0.34 * (0.5 + 0.5 * Math.sin(i * 7.31 + t * 2.1))
    const r = r0 * d
    o[0] = Math.cos(a) * r; o[1] = y0 * d; o[2] = Math.sin(a) * r
  }

  const waveTarget = (i: number, t: number, level: number, o: number[]) => {
    const rows = Math.max(4, Math.round(Math.sqrt(n) / 1.6))
    const per = Math.ceil(n / rows)
    const row = Math.floor(i / per), col = i % per
    const u = per > 1 ? col / (per - 1) : 0.5
    const x = (u - 0.5) * 1.9
    const y = Math.sin(u * Math.PI * 3 + t * 1.3 + row * 0.42) * (0.10 + level * 0.42)
    const z = (row / Math.max(1, rows - 1) - 0.5) * 0.34
    o[0] = x; o[1] = y; o[2] = z
  }

  const ringTarget = (i: number, t: number, _level: number, o: number[]) => {
    const a = (i / n) * Math.PI * 2
    const r = 0.82 + 0.05 * Math.sin(t * 0.8 + a * 3)
    o[0] = Math.cos(a) * r
    o[1] = Math.sin(a) * r * 0.92
    o[2] = Math.sin(t * 0.6 + a * 2) * 0.07
  }

  const cloudTarget = (i: number, t: number, _level: number, o: number[]) => {
    const s = seed[i] * Math.PI * 2
    const drift = 0.14
    o[0] = rx[i] * 0.78 + Math.sin(t * 0.21 + s) * drift
    o[1] = ry[i] * 0.78 + Math.sin(t * 0.17 + s * 1.7) * drift
    o[2] = rz[i] * 0.78 + Math.cos(t * 0.19 + s * 0.6) * drift
  }

  const matrixTarget = (i: number, t: number, level: number, o: number[]) => {
    const cols = 12
    const rows = Math.max(1, Math.ceil(n / cols))
    const c = i % cols, r = Math.floor(i / cols)
    o[0] = (c / (cols - 1) - 0.5) * 1.7
    o[1] = (r / Math.max(1, rows - 1) - 0.5) * 1.7
    o[2] = Math.sin(t * 1.1 + c * 0.55 + r * 0.38) * (0.05 + level * 0.16)
  }

  const vortexTarget = (i: number, t: number, _level: number, o: number[]) => {
    const u = i / n
    const a = u * Math.PI * 4 + t * 0.5
    const r = 0.14 + 0.72 * u
    o[0] = Math.cos(a) * r
    o[1] = Math.sin(a) * r * 0.38
    o[2] = (u - 0.5) * 0.55
  }

  const orbitTarget = (i: number, t: number, _level: number, o: number[]) => {
    const ring = i % 3
    const m = Math.floor(i / 3)
    const total = Math.ceil(n / 3)
    const speed = [0.55, -0.38, 0.24][ring]
    const a = (m / Math.max(1, total)) * Math.PI * 2 + t * speed
    const r = 0.52 + ring * 0.17
    const tilt = [0.5, -0.35, 0.9][ring]
    // Circle in the XZ plane, tilted about the X axis.
    const y0 = Math.sin(a) * r * Math.sin(tilt)
    const z0 = Math.sin(a) * r * Math.cos(tilt)
    o[0] = Math.cos(a) * r
    o[1] = y0 * 0.8
    o[2] = z0
  }

  // assembly / success: gather INTO the sphere; the scatter happens on entry.
  const assemblyTarget = (i: number, t: number, level: number, o: number[]) => {
    const y0 = 1 - (2 * (i + 0.5)) / n
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0))
    const a = i * GOLDEN
    const settle = 0.97 + 0.03 * Math.sin(t * 1.4 + i * 0.7)
    o[0] = Math.cos(a) * r0 * settle
    o[1] = y0 * settle
    o[2] = Math.sin(a) * r0 * settle
  }

  // dissolve: drift outward along each point's random direction.
  const dissolveTarget = (i: number, t: number, _level: number, o: number[]) => {
    const k = 1.7 + seed[i] * 1.3 + 0.2 * Math.sin(t * 0.5 + seed[i] * 6.28)
    o[0] = rx[i] * k; o[1] = ry[i] * k; o[2] = rz[i] * k
  }

  const GEO: Record<DotGeometry, (i: number, t: number, level: number, o: number[]) => void> = {
    sphere: sphereTarget,
    wave: waveTarget,
    ring: ringTarget,
    cloud: cloudTarget,
    matrix: matrixTarget,
    vortex: vortexTarget,
    orbit: orbitTarget,
    assembly: assemblyTarget,
    dissolve: dissolveTarget,
  }

  // ---- frame ----

  const target3: number[] = [0, 0, 0]

  const drawFrame = (t: number, dt: number, still: boolean) => {
    const cfg = STATE_CFG[state]
    const geo = geoOverride ?? cfg.geo
    const level = demo ? demoSignal(t) : audioSignal.sample(lastNow).level
    const effLevel = state === 'disabled' ? 0 : Math.min(1, level * cfg.levelGain * 2.2)
    const geoFn = GEO[geo]
    const k = still ? 1 : 1 - Math.exp(-dt / MORPH_TAU)

    ctx.clearRect(0, 0, w, h)
    const cx = w / 2, cy = h / 2
    const R = Math.min(w, h) * 0.36   // field radius in px
    const dotBase = Math.max(0.8, Math.min(2.4, R * 0.016)) * cfg.dot
    ctx.fillStyle = `rgb(${ink[0]},${ink[1]},${ink[2]})`

    // Search sweep: a brightness band traveling over the field (searching).
    const sweep = state === 'searching'

    for (let i = 0; i < n; i++) {
      geoFn(i, t, effLevel, target3)
      px[i] += (target3[0] - px[i]) * k
      py[i] += (target3[1] - py[i]) * k
      pz[i] += (target3[2] - pz[i]) * k

      // Yaw about the Y axis (applied at projection time).
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw)
      const x = px[i] * cosY - pz[i] * sinY
      const z = px[i] * sinY + pz[i] * cosY
      const depth = (z + 1.4) / 2.8   // 0 (far) .. 1 (near)
      const sx = cx + x * R
      const sy = cy + py[i] * R * 0.94

      let a = cfg.alpha * (0.34 + 0.66 * depth)
      if (sweep) a *= 0.55 + 0.45 * Math.sin(x * 3.1 + t * 2.6)
      if (state === 'error') a *= 0.85 + 0.15 * Math.sin(t * 1.2 + seed[i] * 6.28)
      ctx.globalAlpha = Math.max(0.04, Math.min(1, a))
      const d = dotBase * (0.72 + 0.5 * depth)
      ctx.beginPath()
      ctx.arc(sx, sy, d, 0, 6.2832)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  const frame = (now: number) => {
    if (destroyed || !running) return
    lastNow = now
    const t = now / 1000
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000))
    lastFrame = now
    const cfg = STATE_CFG[state]
    if (!document.hidden) {
      if (state !== 'disabled') yaw += cfg.yaw * dt
      drawFrame(t, dt, false)
    }
    // Every state is ambient (idle keeps its calm rotation); the loop only
    // stops when the tab is hidden or on destroy.
    if (state !== 'disabled') raf = requestAnimationFrame(frame)
    else { running = false; raf = 0 }
  }

  // On entry to a gather-state: scatter the field so the assembly reads as
  // "points flying in", not "points sliding in place".
  const scatter = (factor: number) => {
    for (let i = 0; i < n; i++) {
      const k = factor + Math.random() * 0.7
      px[i] = rx[i] * k; py[i] = ry[i] * k; pz[i] = rz[i] * k
    }
  }

  const start = () => {
    if (destroyed || running) return
    running = true
    lastFrame = 0
    raf = requestAnimationFrame(frame)
  }
  const stop = () => {
    running = false
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  const stillFrame = () => {
    const now = performance.now()
    lastNow = now
    drawFrame(now / 1000, 1, true)
  }

  // ---- resize / theme ----

  const palette = () => {
    ink = hexToRgb(cssVar('--ink') || '#101010')
  }

  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    const nw = Math.max(10, Math.round(rect.width))
    const nh = Math.max(10, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(nw * dpr)
    canvas.height = Math.round(nh * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const sizeChanged = nw !== w || nh !== h
    w = nw; h = nh
    if (sizeChanged) {
      reseed()
      if (reduced || state === 'disabled') stillFrame()
    }
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  const onTheme = () => {
    palette()
    if (reduced || state === 'disabled') stillFrame()
  }
  window.addEventListener('openlife:themechange', onTheme)
  const onVis = () => {
    if (document.hidden) stop()
    else if (state !== 'disabled') start()
  }
  document.addEventListener('visibilitychange', onVis)

  palette()
  resize()
  // Initial state is 'idle' by construction: still frame only under
  // reduced motion, otherwise the ambient loop starts.
  if (reduced) stillFrame()
  else start()

  // ---- public API ----

  function setState(s: OrbState) {
    if (s === state) return
    state = s
    const cfg = STATE_CFG[s]
    if (cfg.geo === 'assembly') scatter(2.0)
    if (reduced || s === 'disabled') stillFrame()
    else start()
  }

  function setGeometry(g: DotGeometry | null) {
    geoOverride = g
    if (reduced || state === 'disabled') stillFrame()
    else start()
  }

  function setDemo(on: boolean) {
    demo = on
    if (reduced) stillFrame()
    else start()
  }

  function setDensity(mult: number) {
    density = Math.max(0.4, Math.min(2, mult))
    reseed()
    if (reduced || state === 'disabled') stillFrame()
    else start()
  }

  function destroy() {
    destroyed = true
    stop()
    ro.disconnect()
    window.removeEventListener('openlife:themechange', onTheme)
    document.removeEventListener('visibilitychange', onVis)
  }

  return { setState, setGeometry, setDemo, setDensity, destroy }
}
