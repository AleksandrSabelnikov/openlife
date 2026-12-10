// Audio Signal Controller (spec §7/§8): the single bridge between the real
// microphone signal and the visual layer.
//
// Architecture (spec §5 split):
//   - data acquisition: ONE shared AudioContext + AnalyserNode per stream
//     (the recorder owns the MediaStream; no extra microphone capture);
//   - visual parameter computation: RMS → adaptive normalization →
//     attack/release envelope → pulse onsets;
//   - rendering: canvas renderers PULL state from their own rAF loops via
//     sample() — zero React state updates per frame, zero duplicate
//     analyser reads (8ms sample guard).
//
// The controller is driven by the recorder's lifecycle (attach on start,
// setMode on pause/resume, detach on stop). It never blocks capture and
// never keeps an AudioContext alive past the take.
import { recorder } from '../recorder'

export type SignalMode =
  | 'idle' | 'requesting' | 'recording' | 'paused' | 'stopping'
  | 'uploading' | 'processing' | 'completed' | 'error' | 'disconnected'

export type Pulse = { t0: number; strength: number }

export type SignalState = {
  mode: SignalMode
  level: number       // smoothed envelope, 0..1
  raw: number         // current normalized RMS, 0..1
  silenceFor: number  // seconds below the speech threshold
  pulses: readonly Pulse[]
}

// Tuning constants (spec §7 start values, to be validated on real voice):
const FFT_SIZE = 2048
const ATTACK_MS = 45          // 30–80ms band: rise fast enough to feel live
const RELEASE_MS = 260        // 180–350ms band: decay soft, no flicker
const SILENCE_THRESHOLD = 0.05
const ONSET_THRESHOLD = 0.16
const ONSET_COOLDOWN = 0.22   // seconds between pulses
const PULSE_LIFE = 1.6        // seconds
const FLOOR_WINDOW = 120      // ~2s of frames for the noise floor
const GAIN_MIN = 0.6
const GAIN_MAX = 14

class AudioSignalController {
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private timeData: Float32Array<ArrayBuffer> = new Float32Array(0)
  private ring = new Float32Array(FLOOR_WINDOW)
  private ringPos = 0
  private floor = 0
  private peak = 0
  private gain = 1
  private env = 0
  private silenceFor = 0
  private raw = 0
  private pulses: Pulse[] = []
  private lastPulseAt = -10
  private lastSampleAt = 0
  private mode: SignalMode = 'idle'
  private stream: MediaStream | null = null

  get state(): SignalState {
    return {
      mode: this.mode,
      level: this.env,
      raw: this.raw,
      silenceFor: this.silenceFor,
      pulses: this.pulses,
    }
  }

  // ---- lifecycle (driven by the recorder) ----

  attach(stream: MediaStream) {
    if (this.stream === stream && this.ctx) { this.mode = 'recording'; return }
    this.teardown()
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new Ctor()
      this.analyser = this.ctx.createAnalyser()
      this.analyser.fftSize = FFT_SIZE
      this.analyser.smoothingTimeConstant = 0.5
      this.source = this.ctx.createMediaStreamSource(stream)
      this.source.connect(this.analyser) // analysis only, never to destination
      this.timeData = new Float32Array(this.analyser.fftSize)
      this.stream = stream
      // A user gesture has occurred (the start button), but the context can
      // still be suspended if created in an async continuation.
      if (this.ctx.state === 'suspended') void this.ctx.resume()
    } catch {
      // No WebAudio: the recorder still works, the wave falls back to idle.
      this.ctx = null
      this.analyser = null
      this.stream = null
      return
    }
    this.resetMetrics()
    this.mode = 'recording'
  }

  detach() {
    this.mode = 'idle'
    this.teardown()
  }

  setMode(mode: SignalMode) {
    if (mode === this.mode) return
    this.mode = mode
    if (mode !== 'recording' && mode !== 'paused') this.teardown()
  }

  private teardown() {
    try { this.source?.disconnect() } catch { /* already gone */ }
    this.source = null
    if (this.ctx) {
      const ctx = this.ctx
      this.ctx = null
      void ctx.close().catch(() => {})
    }
    this.analyser = null
    this.stream = null
    this.resetMetrics()
  }

  private resetMetrics() {
    this.ring.fill(0); this.ringPos = 0
    this.floor = 0; this.peak = 0; this.gain = 1
    this.env = 0; this.raw = 0; this.silenceFor = 0
    this.pulses = []; this.lastPulseAt = -10; this.lastSampleAt = 0
  }

  // ---- pull interface (called from renderer rAF loops) ----

  sample(now: number): SignalState {
    const dtMs = now - this.lastSampleAt
    const t = now / 1000

    if (this.analyser && this.mode === 'recording' && dtMs >= 8) {
      this.lastSampleAt = now
      this.updateFromSignal(t, dtMs / 1000)
    } else {
      // Not live (paused / detached / sub-frame): relax toward a still line.
      if (dtMs >= 8) {
        this.lastSampleAt = now
        this.relax(t, dtMs / 1000)
      }
    }
    return this.state
  }

  private updateFromSignal(t: number, dt: number) {
    this.analyser!.getFloatTimeDomainData(this.timeData)
    // RMS over the time domain — the real intensity of the incoming audio.
    let sum = 0
    const n = this.timeData.length
    for (let i = 0; i < n; i += 2) { const v = this.timeData[i]; sum += v * v }
    const rms = Math.sqrt(sum / (n / 2))

    // Noise floor: the quietest recent sample (ring buffer, no allocation).
    this.ring[this.ringPos] = rms
    this.ringPos = (this.ringPos + 1) % FLOOR_WINDOW
    let min = Infinity
    for (let i = 0; i < FLOOR_WINDOW; i++) if (this.ring[i] < min) min = this.ring[i]
    this.floor = Math.min(this.floor + 0.00002, min * 1.15 + 1e-5)

    // Adaptive sensitivity: track the recent peak and normalize to it, so a
    // quiet room and a loud room both drive the wave into the same band.
    this.peak = Math.max(this.peak * Math.exp(-dt / 3), rms)
    const target = Math.min(GAIN_MAX, Math.max(GAIN_MIN, 0.9 / (this.peak + 1e-4)))
    this.gain += (target - this.gain) * (1 - Math.exp(-dt / 0.8))

    const norm = Math.max(0, (rms - this.floor) * this.gain)
    this.raw = Math.min(1, norm * 1.6) // headroom clamp: no harsh jumps

    // Speech onsets spawn soft pulses that propagate along the wave.
    if (this.raw > ONSET_THRESHOLD && this.raw > this.env * 1.25 && t - this.lastPulseAt > ONSET_COOLDOWN) {
      this.lastPulseAt = t
      this.pulses.push({ t0: t, strength: Math.min(1, 0.35 + this.raw) })
      if (this.pulses.length > 8) this.pulses.shift()
    }

    this.follow(t, this.raw, dt)
    this.silenceFor = this.raw < SILENCE_THRESHOLD ? this.silenceFor + dt : 0
  }

  private relax(t: number, dt: number) {
    this.raw = 0
    this.follow(t, 0, dt)
    this.silenceFor = 0
  }

  private follow(t: number, target: number, dt: number) {
    // Attack/release envelope follower (time-constant based, frame-rate
    // independent): fast on the way up, slow and soft on the way down.
    const tau = target > this.env ? ATTACK_MS : RELEASE_MS
    this.env += (target - this.env) * (1 - Math.exp((-dt * 1000) / tau))
    if (this.env < 0.001 && target === 0) this.env = 0
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      if (t - this.pulses[i].t0 > PULSE_LIFE) this.pulses.splice(i, 1)
    }
  }
}

export const audioSignal = new AudioSignalController()

// Wire the controller to the recorder's lifecycle once. The recorder owns
// the MediaStream; the controller borrows it for analysis only.
recorder.onLifecycle((kind, stream) => {
  if (kind === 'start' && stream) audioSignal.attach(stream)
  else if (kind === 'pause') audioSignal.setMode('paused')
  else if (kind === 'resume') audioSignal.setMode('recording')
  else if (kind === 'stop') audioSignal.setMode('stopping')
  else if (kind === 'finalize') audioSignal.setMode('uploading')
  else if (kind === 'done') audioSignal.setMode('idle')
})
