// Dot-field simulation core (mobile port of web/src/motion/particles.ts).
//
// One point set, nine geometries; every point eases from its current 3D
// position to the new target so forms dissolve into each other (MORPH_TAU
// 0.28 s). States (STATE_CFG) drive target geometry, yaw speed, base
// opacity and the amplitude of the audio deformation — ported 1:1.
//
// Everything here is worklet-safe: plain objects with primitive/array
// fields and functions annotated 'worklet'. The Skia renderer
// (DotFieldSkia.tsx) steps this sim from a useFrameCallback on the UI
// thread; the static fallback (DotFieldStatic.tsx) runs the same step on
// the JS thread for a single settled frame.

export type DotGeometry =
  | 'sphere' | 'wave' | 'ring' | 'cloud' | 'matrix'
  | 'vortex' | 'orbit' | 'assembly' | 'dissolve'

export type OrbState =
  | 'idle' | 'connecting' | 'listening' | 'recording'
  | 'transcribing' | 'thinking' | 'searching' | 'executing'
  | 'speaking' | 'success' | 'error' | 'disabled'

// Per-state tuning (web particles.ts STATE_CFG, verbatim).
export const STATE_CFG: Record<OrbState, { geo: DotGeometry; yaw: number; alpha: number; levelGain: number; dot: number }> = {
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
export const MORPH_TAU = 0.28 // seconds: point→target easing constant

/**
 * Mobile depth treatment: the web paints per-dot alpha/size
 * (a = cfg.alpha * (0.34 + 0.66 * depth), d = dotBase * (0.72 + 0.5 * depth)).
 * Skia's <Points> uses one paint per node, so the field is rendered in three
 * depth layers binned by projected z; each layer uses the band's mid-point
 * of the web's continuous curve. The soft 3D read is preserved.
 */
export const LAYERS = 3
export const LAYER_ALPHA = [0.45, 0.7, 0.95]   // ≈ (0.34 + 0.66 * depthMid)
export const LAYER_SIZE = [0.8, 0.97, 1.14]    // ≈ (0.72 + 0.5 * depthMid)
/** Mobile dot-size multiplier (phones render smaller fields than desktop). */
export const MOBILE_DOT_SCALE = 1.25

export interface DotSim {
  n: number
  /** Current position (unit space). */
  px: number[]; py: number[]; pz: number[]
  /** Static random unit directions (seeded per field). */
  rx: number[]; ry: number[]; rz: number[]
  seed: number[]
  yaw: number
  lastNowMs: number
  /** Config (set from the JS thread). */
  state: OrbState
  geoOverride: DotGeometry | null
  demo: boolean
  w: number
  h: number
  /** Per-frame outputs, pre-allocated. Binned by projected depth. */
  bin0: number[]; bin1: number[]; bin2: number[]
  binCount: number[]
  binCap: number
  /** Scratch. */
  tx: number; ty: number; tz: number
  /** Last computed dot base radius (px), for consumers. */
  dotBase: number
}

export function makeDotSim(n: number, w: number, h: number): DotSim {
  const sim: DotSim = {
    n,
    px: new Array(n), py: new Array(n), pz: new Array(n),
    rx: new Array(n), ry: new Array(n), rz: new Array(n),
    seed: new Array(n),
    yaw: Math.random() * Math.PI * 2,
    lastNowMs: 0,
    state: 'idle',
    geoOverride: null,
    demo: false,
    w, h,
    bin0: new Array(0), bin1: new Array(0), bin2: new Array(0),
    binCount: [0, 0, 0],
    binCap: 0,
    tx: 0, ty: 0, tz: 0,
    dotBase: 1,
  }
  reseedSim(sim)
  return sim
}

/** (Re)seed the field: random unit ball directions, start scattered. */
export function reseedSim(sim: DotSim): void {
  const { n } = sim
  sim.binCap = Math.ceil(n * 0.55)
  sim.bin0 = new Array(sim.binCap * 2).fill(0)
  sim.bin1 = new Array(sim.binCap * 2).fill(0)
  sim.bin2 = new Array(sim.binCap * 2).fill(0)
  sim.binCount = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    // Random point in the unit ball (rejection-free: gaussian-ish mix).
    const u = Math.random() * 2 - 1
    const ph = Math.random() * Math.PI * 2
    const rr = Math.sqrt(Math.max(0, 1 - u * u))
    sim.rx[i] = Math.cos(ph) * rr
    sim.ry[i] = u
    sim.rz[i] = Math.sin(ph) * rr
    sim.seed[i] = Math.random()
    // Start scattered (assembly feel) so the first frame resolves inward.
    const k = 1.8 + Math.random() * 0.9
    sim.px[i] = sim.rx[i] * k
    sim.py[i] = sim.ry[i] * k
    sim.pz[i] = sim.rz[i] * k
  }
}

/** Geometry target into sim.tx/ty/tz (unit space). Worklet. */
function geoTarget(sim: DotSim, geo: DotGeometry, i: number, t: number, level: number): void {
  'worklet'
  const n = sim.n
  switch (geo) {
    case 'sphere': {
      const y0 = 1 - (2 * (i + 0.5)) / n
      const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0))
      const a = i * GOLDEN // yaw is applied at projection time
      // Audio deformation: a slow traveling bulge, scaled by the real level.
      const d = 1 + level * 0.34 * (0.5 + 0.5 * Math.sin(i * 7.31 + t * 2.1))
      const r = r0 * d
      sim.tx = Math.cos(a) * r
      sim.ty = y0 * d
      sim.tz = Math.sin(a) * r
      return
    }
    case 'wave': {
      const rows = Math.max(4, Math.round(Math.sqrt(n) / 1.6))
      const per = Math.ceil(n / rows)
      const row = Math.floor(i / per)
      const col = i % per
      const u = per > 1 ? col / (per - 1) : 0.5
      sim.tx = (u - 0.5) * 1.9
      sim.ty = Math.sin(u * Math.PI * 3 + t * 1.3 + row * 0.42) * (0.1 + level * 0.42)
      sim.tz = (row / Math.max(1, rows - 1) - 0.5) * 0.34
      return
    }
    case 'ring': {
      const a = (i / n) * Math.PI * 2
      const r = 0.82 + 0.05 * Math.sin(t * 0.8 + a * 3)
      sim.tx = Math.cos(a) * r
      sim.ty = Math.sin(a) * r * 0.92
      sim.tz = Math.sin(t * 0.6 + a * 2) * 0.07
      return
    }
    case 'cloud': {
      const s = sim.seed[i] * Math.PI * 2
      const drift = 0.14
      sim.tx = sim.rx[i] * 0.78 + Math.sin(t * 0.21 + s) * drift
      sim.ty = sim.ry[i] * 0.78 + Math.sin(t * 0.17 + s * 1.7) * drift
      sim.tz = sim.rz[i] * 0.78 + Math.cos(t * 0.19 + s * 0.6) * drift
      return
    }
    case 'matrix': {
      const cols = 12
      const rows = Math.max(1, Math.ceil(n / cols))
      const c = i % cols
      const r = Math.floor(i / cols)
      sim.tx = (c / (cols - 1) - 0.5) * 1.7
      sim.ty = (r / Math.max(1, rows - 1) - 0.5) * 1.7
      sim.tz = Math.sin(t * 1.1 + c * 0.55 + r * 0.38) * (0.05 + level * 0.16)
      return
    }
    case 'vortex': {
      const u = i / n
      const a = u * Math.PI * 4 + t * 0.5
      const r = 0.14 + 0.72 * u
      sim.tx = Math.cos(a) * r
      sim.ty = Math.sin(a) * r * 0.38
      sim.tz = (u - 0.5) * 0.55
      return
    }
    case 'orbit': {
      const ring = i % 3
      const m = Math.floor(i / 3)
      const total = Math.ceil(n / 3)
      const speed = ring === 0 ? 0.55 : ring === 1 ? -0.38 : 0.24
      const a = (m / Math.max(1, total)) * Math.PI * 2 + t * speed
      const r = 0.52 + ring * 0.17
      const tilt = ring === 0 ? 0.5 : ring === 1 ? -0.35 : 0.9
      // Circle in the XZ plane, tilted about the X axis.
      const y0 = Math.sin(a) * r * Math.sin(tilt)
      const z0 = Math.sin(a) * r * Math.cos(tilt)
      sim.tx = Math.cos(a) * r
      sim.ty = y0 * 0.8
      sim.tz = z0
      return
    }
    case 'assembly': {
      // gather INTO the sphere; the scatter happens on entry (JS thread)
      const y0 = 1 - (2 * (i + 0.5)) / n
      const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0))
      const a = i * GOLDEN
      const settle = 0.97 + 0.03 * Math.sin(t * 1.4 + i * 0.7)
      sim.tx = Math.cos(a) * r0 * settle
      sim.ty = y0 * settle
      sim.tz = Math.sin(a) * r0 * settle
      return
    }
    case 'dissolve': {
      const k = 1.7 + sim.seed[i] * 1.3 + 0.2 * Math.sin(t * 0.5 + sim.seed[i] * 6.28)
      sim.tx = sim.rx[i] * k
      sim.ty = sim.ry[i] * k
      sim.tz = sim.rz[i] * k
      return
    }
  }
}

/**
 * Advance the sim by one frame: ease every dot toward its geometry target,
 * project with yaw, bin by depth into the three layer buffers. Worklet —
 * called from the UI thread (Skia) or the JS thread (static fallback).
 */
export function stepDotSim(sim: DotSim, t: number, dt: number, level: number): void {
  'worklet'
  const cfg = STATE_CFG[sim.state]
  const geo = sim.geoOverride ?? cfg.geo
  const effLevel = sim.state === 'disabled' ? 0 : Math.min(1, level * cfg.levelGain * 2.2)
  if (sim.state !== 'disabled') sim.yaw += cfg.yaw * dt
  const k = 1 - Math.exp(-dt / MORPH_TAU)

  const cosY = Math.cos(sim.yaw)
  const sinY = Math.sin(sim.yaw)
  const cx = sim.w / 2
  const cy = sim.h / 2
  const R = Math.min(sim.w, sim.h) * 0.36
  sim.dotBase = Math.max(0.8, Math.min(2.4, R * 0.016)) * cfg.dot

  const b0 = sim.bin0
  const b1 = sim.bin1
  const b2 = sim.bin2
  const cap = sim.binCap
  sim.binCount[0] = 0
  sim.binCount[1] = 0
  sim.binCount[2] = 0

  for (let i = 0; i < sim.n; i++) {
    geoTarget(sim, geo, i, t, effLevel)
    sim.px[i] += (sim.tx - sim.px[i]) * k
    sim.py[i] += (sim.ty - sim.py[i]) * k
    sim.pz[i] += (sim.tz - sim.pz[i]) * k

    // Yaw about the Y axis (applied at projection time).
    const x = sim.px[i] * cosY - sim.pz[i] * sinY
    const z = sim.px[i] * sinY + sim.pz[i] * cosY
    const depth = (z + 1.4) / 2.8 // 0 (far) .. 1 (near)
    const sx = cx + x * R
    const sy = cy + sim.py[i] * R * 0.94

    const bin = depth < 1 / 3 ? 0 : depth < 2 / 3 ? 1 : 2
    if (bin === 0) {
      const j = sim.binCount[0]
      if (j < cap) {
        b0[2 * j] = sx
        b0[2 * j + 1] = sy
        sim.binCount[0] = j + 1
      }
    } else if (bin === 1) {
      const j = sim.binCount[1]
      if (j < cap) {
        b1[2 * j] = sx
        b1[2 * j + 1] = sy
        sim.binCount[1] = j + 1
      }
    } else {
      const j = sim.binCount[2]
      if (j < cap) {
        b2[2 * j] = sx
        b2[2 * j + 1] = sy
        sim.binCount[2] = j + 1
      }
    }
  }
}

/**
 * Scatter the field in place (used on entry to a gather-state: the
 * assembly must read as "points flying in"). JS-thread only.
 */
export function scatterSim(sim: DotSim, factor: number): void {
  for (let i = 0; i < sim.n; i++) {
    const k = factor + Math.random() * 0.7
    sim.px[i] = sim.rx[i] * k
    sim.py[i] = sim.ry[i] * k
    sim.pz[i] = sim.rz[i] * k
  }
}

/**
 * Copy one layer's bin into a Skia point buffer slot (worklet — the
 * usePointBuffer modifier). Unused slots are parked off-screen.
 */
export function fillLayerPoint(
  sim: DotSim,
  layer: number,
  p: { x: number; y: number },
  j: number,
): void {
  'worklet'
  const bin = layer === 0 ? sim.bin0 : layer === 1 ? sim.bin1 : sim.bin2
  const count = sim.binCount[layer]
  if (j < count) {
    p.x = bin[2 * j]
    p.y = bin[2 * j + 1]
  } else {
    p.x = -9999
    p.y = -9999
  }
}

/**
 * Per-layer opacity/size multipliers for the current state (JS thread;
 * re-render on state change). Mirrors the web's depth curves at band
 * midpoints, quantized into three layers.
 */
export function layerStyles(state: OrbState, w: number, h: number): { opacity: number[]; width: number[] } {
  const cfg = STATE_CFG[state]
  const R = Math.min(w, h) * 0.36
  const dotBase = Math.max(0.8, Math.min(2.4, R * 0.016)) * cfg.dot
  const opacity = [0, 1, 2].map(i => cfg.alpha * LAYER_ALPHA[i])
  // Skia drawPoints sizes points by stroke width (≈ diameter).
  const width = [0, 1, 2].map(i => 2 * dotBase * LAYER_SIZE[i] * MOBILE_DOT_SCALE)
  return { opacity, width }
}

/** Adaptive point count from the visible area (web: area/820; mobile ≈1.8×). */
export function targetDotCount(area: number, density = 1): number {
  return Math.round(Math.max(120, Math.min(380, area / 450)) * Math.max(0.4, Math.min(2, density)))
}
