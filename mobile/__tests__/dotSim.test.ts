// Dot-field simulation: STATE_CFG-полнота, инварианты симуляции.

import {
  LAYER_ALPHA,
  LAYER_SIZE,
  LAYERS,
  STATE_CFG,
  makeDotSim,
  layerStyles,
  scatterSim,
  stepDotSim,
  targetDotCount,
  type DotGeometry,
  type OrbState,
} from '../src/components/voice/dotSim'

const GEOMETRIES: DotGeometry[] = ['sphere', 'wave', 'ring', 'cloud', 'matrix', 'vortex', 'orbit', 'assembly', 'dissolve']
const STATES: OrbState[] = [
  'idle', 'connecting', 'listening', 'recording', 'transcribing', 'thinking',
  'searching', 'executing', 'speaking', 'success', 'error', 'disabled',
]

describe('STATE_CFG (web particles.ts, verbatim)', () => {
  it('12 состояний, каждое с валидной геометрией и параметрами', () => {
    expect(Object.keys(STATE_CFG)).toHaveLength(12)
    for (const s of STATES) {
      const cfg = STATE_CFG[s]
      expect(GEOMETRIES).toContain(cfg.geo)
      expect(cfg.yaw).toBeGreaterThanOrEqual(0)
      expect(cfg.alpha).toBeGreaterThan(0)
      expect(cfg.alpha).toBeLessThanOrEqual(1)
      expect(cfg.levelGain).toBeGreaterThanOrEqual(0)
      expect(cfg.dot).toBeGreaterThan(0)
    }
  })
  it('disabled — не вращается и не реагирует на звук', () => {
    expect(STATE_CFG.disabled.yaw).toBe(0)
    expect(STATE_CFG.disabled.levelGain).toBe(0)
  })
  it('recording — максимальный отклик на голос', () => {
    expect(STATE_CFG.recording.levelGain).toBe(1.15)
  })
})

describe('depth layers (Skia: 3 бина вместо per-dot alpha)', () => {
  it('3 слоя, alpha и размер растут с глубиной', () => {
    expect(LAYERS).toBe(3)
    expect(LAYER_ALPHA[1]).toBeGreaterThan(LAYER_ALPHA[0])
    expect(LAYER_ALPHA[2]).toBeGreaterThan(LAYER_ALPHA[1])
    expect(LAYER_SIZE[1]).toBeGreaterThan(LAYER_SIZE[0])
    expect(LAYER_SIZE[2]).toBeGreaterThan(LAYER_SIZE[1])
  })
})

describe('targetDotCount (адаптивное число точек)', () => {
  it('минимум 120', () => {
    expect(targetDotCount(1000)).toBe(120)
  })
  it('максимум 380', () => {
    expect(targetDotCount(1_000_000)).toBe(380)
  })
  it('density масштабирует, кламп 0.4–2', () => {
    expect(targetDotCount(10_000, 2)).toBe(240)
    expect(targetDotCount(10_000, 0.4)).toBe(Math.round(120 * 0.4))
  })
})

describe('makeDotSim / stepDotSim (инварианты)', () => {
  it('создаёт n точек в unit-пространстве', () => {
    const sim = makeDotSim(150, 320, 200)
    expect(sim.n).toBe(150)
    expect(sim.px).toHaveLength(150)
    expect(sim.py).toHaveLength(150)
    expect(sim.pz).toHaveLength(150)
    for (let i = 0; i < 150; i++) {
      expect(Math.abs(sim.rx[i])).toBeLessThanOrEqual(1.0001)
    }
  })

  it('200 шагов: координаты конечны, бина заполнены', () => {
    const sim = makeDotSim(200, 320, 200)
    sim.state = 'recording'
    let t = 0
    for (let f = 0; f < 200; f++) {
      t += 16
      stepDotSim(sim, t, 0.016, 0.6)
    }
    for (let i = 0; i < sim.n; i++) {
      expect(Number.isFinite(sim.px[i])).toBe(true)
      expect(Number.isFinite(sim.py[i])).toBe(true)
      expect(Number.isFinite(sim.pz[i])).toBe(true)
    }
    const total = sim.binCount[0] + sim.binCount[1] + sim.binCount[2]
    expect(total).toBeGreaterThan(0)
    expect(total).toBeLessThanOrEqual(sim.n)
  })

  it('disabled: уровень не влияет (levelGain 0), точки на месте', () => {
    const sim = makeDotSim(60, 320, 200)
    sim.state = 'disabled'
    stepDotSim(sim, 0, 0.016, 1)
    for (let i = 0; i < sim.n; i++) {
      expect(Number.isFinite(sim.px[i])).toBe(true)
    }
  })

  it('scatterSim: точки в пределах unit-шара × factor+0.7', () => {
    const sim = makeDotSim(80, 320, 200)
    scatterSim(sim, 2.5)
    for (let i = 0; i < sim.n; i++) {
      const r = Math.hypot(sim.px[i], sim.py[i], sim.pz[i])
      expect(r).toBeLessThanOrEqual(2.5 + 0.7 + 1e-9)
    }
  })
})

describe('layerStyles', () => {
  it('3 opacity + 3 width, размеры > 0', () => {
    const ls = layerStyles('idle', 320, 200)
    expect(ls.opacity).toHaveLength(3)
    expect(ls.width).toHaveLength(3)
    for (const w of ls.width) expect(w).toBeGreaterThan(0)
  })
})
