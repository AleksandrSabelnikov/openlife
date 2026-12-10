// Audio signal controller (mobile port of web/src/motion/audio-signal.ts).
//
// The web version computes RMS from an AnalyserNode (FFT 2048) and applies
// attack/release envelope + adaptive gain + noise floor. On mobile the
// source of raw levels is the native recorder's meter (expo-audio
// `isMeteringEnabled`, read from `getStatus().metering`), whose scale is
// platform-defined. We therefore normalize adaptively (rolling peak with a
// slow decay) so any sane scale self-calibrates within a couple of seconds,
// then apply the same envelope semantics as web (ATTACK 45 ms /
// RELEASE 260 ms, SILENCE 0.05, ONSET 0.16) so the visual layer feels
// identical.
//
// Threading (same pull architecture as web, adapted to RN):
//   - JS thread: the recorder's 10 Hz tick calls pushMetering()/setMode(),
//     which only write primitive fields of `signalState`.
//   - UI thread: the dot-field frame callback PULLs the smoothed envelope
//     via sampleSignalLevel(nowMs) — a worklet that updates the envelope in
//     place. Zero React state per frame.
//
// The envelope math is inlined in the worklet because Reanimated worklets
// cannot call plain (non-worklet) JS methods; the shared plain object
// `signalState` is the single source of truth.

export type SignalMode =
  | 'idle' | 'requesting' | 'recording' | 'paused'
  | 'uploading' | 'error' | 'disconnected'

export interface SignalState {
  mode: SignalMode
  /** Smoothed envelope, 0..1 — what the visual layer consumes. */
  level: number
  /** Current raw input after scale normalization, 0..1. */
  raw: number
  /** Seconds below the speech threshold (drives the silence caption). */
  silenceFor: number
}

const ATTACK_MS = 45
const RELEASE_MS = 260
export const SILENCE_THRESHOLD = 0.05
const ONSET_THRESHOLD = 0.16 // speech-onset gate (kept for web parity; not rendered yet)
/** Rolling-peak decay (ms) — how fast the normalization forgets a loud peak. */
const PEAK_DECAY_MS = 1500
const PEAK_FLOOR = 0.2

/** expo-audio reports dBFS on iOS, Android and web. Keep room noise below the visual floor. */
export function meterLevel(db: number | null | undefined): number {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 0
  return Math.max(0, Math.min(1, (db + 58) / 40))
}

/**
 * Shared mutable state. Plain object with primitive fields only — safe to
 * read/write from both the JS thread and UI-thread worklets.
 */
export const signalState: {
  mode: SignalMode
  raw: number
  env: number
  pending: number | null
  peak: number
  lastSampleAt: number
  silenceFor: number
  /** Total speech onsets since the take started (web parity counter). */
  onsets: number
  prevRaw: number
} = {
  mode: 'idle',
  raw: 0,
  env: 0,
  pending: null,
  peak: 0.25,
  lastSampleAt: 0,
  silenceFor: 0,
  onsets: 0,
  prevRaw: 0,
}

class AudioSignalController {
  private readonly meterListeners = new Set<(level: number) => void>()

  subscribeMeter(listener: (level: number) => void): () => void {
    this.meterListeners.add(listener)
    return () => { this.meterListeners.delete(listener) }
  }

  get state(): SignalState {
    return {
      mode: signalState.mode,
      level: signalState.env,
      raw: signalState.raw,
      silenceFor: signalState.silenceFor,
    }
  }

  /** Recorder feeds fresh native meter readings here (scale unknown). JS thread. */
  pushMetering(v: number | null | undefined): void {
    if (signalState.mode === 'recording' && this.meterListeners.size > 0) {
      const level = meterLevel(v)
      for (const listener of this.meterListeners) listener(level)
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) return
    // Map a possible dB scale (negative values) into 0..1 before normalization.
    const x = v < 0 ? Math.max(0, (v + 120) / 120) : Math.max(0, Math.min(10, v))
    if (x > signalState.peak) {
      signalState.peak = x
    }
    signalState.pending = x
  }

  setMode(mode: SignalMode): void {
    if (mode === signalState.mode) return
    signalState.mode = mode
    if (mode !== 'recording' && mode !== 'paused') {
      signalState.raw = 0
      signalState.env = 0
      signalState.pending = null
      signalState.silenceFor = 0
      signalState.peak = 0.25
      signalState.onsets = 0
      signalState.prevRaw = 0
    }
  }
}

export const audioSignal = new AudioSignalController()

/** Synthetic signal for the Component Lab (web parity, "демо" labeled). */
export function demoSignal(t: number): number {
  'worklet'
  return Math.max(0, 0.3 + 0.22 * Math.sin(t * 0.9) + 0.16 * Math.sin(t * 2.3 + 1.1) + 0.08 * Math.sin(t * 4.1 + 2.2))
}

/**
 * Worklet: pull the smoothed envelope level (0..1) from the shared signal
 * state, advancing the envelope follower. Frame-rate independent; called
 * from the dot field's useFrameCallback with `nowMs` = timeSinceAppStart.
 */
export function sampleSignalLevel(nowMs: number): number {
  'worklet'
  const s = signalState
  const dtMs = nowMs - s.lastSampleAt
  if (dtMs >= 8) {
    s.lastSampleAt = nowMs
    const dt = dtMs / 1000
    if (s.mode === 'recording') {
      if (s.pending !== null) {
        // Adaptive scale normalization (rolling peak, exponential decay).
        const decay = Math.exp(-dtMs / PEAK_DECAY_MS)
        const target = Math.max(PEAK_FLOOR, s.peak * decay)
        s.peak += (target - s.peak) * 0.1
        s.raw = Math.min(1, s.pending / s.peak)
        s.pending = null
        s.silenceFor = s.raw < SILENCE_THRESHOLD ? s.silenceFor + dt : 0
        // Speech onset: rising edge across the onset threshold.
        if (s.raw >= ONSET_THRESHOLD && s.prevRaw < ONSET_THRESHOLD) s.onsets += 1
        s.prevRaw = s.raw
      }
    } else {
      // Not live (paused / detached): relax toward a still field.
      s.raw = 0
      s.silenceFor = 0
    }
    const target = s.raw
    // Attack/release envelope follower (ported 1:1 from the web controller).
    const tau = target > s.env ? ATTACK_MS : RELEASE_MS
    s.env += (target - s.env) * (1 - Math.exp(-dtMs / tau))
    if (s.env < 0.001 && target === 0) s.env = 0
  }
  return s.env
}
