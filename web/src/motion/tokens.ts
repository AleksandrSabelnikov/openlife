// Motion tokens (spec §19): the JS mirror of the CSS --speed-* variables.
// Every animated value in the app derives from these constants so the
// system stays interruptible and consistently paced. Durations are in ms.
import { useEffect, useState } from 'react'

export const motionTokens = {
  instant: 80,
  fast: 120,
  normal: 180,
  medium: 240,
  slow: 320,
  scene: 400, // 350–450ms band for scene-level transitions
} as const

// Easing curves: soft fades, small translates, controlled springs.
export const ease = {
  out: [0.25, 0.6, 0.3, 1] as [number, number, number, number],
  inOut: [0.4, 0, 0.2, 1] as [number, number, number, number],
  spring: { type: 'spring' as const, stiffness: 320, damping: 28, mass: 0.7 },
}

// Reduced Motion Controller (spec §22): a single subscription point for the
// user's OS-level preference. Decorative motion collapses to static states;
// text status, timers and every action remain.
const RM_QUERY = '(prefers-reduced-motion: reduce)'

export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia(RM_QUERY).matches
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)
  useEffect(() => {
    const mq = matchMedia(RM_QUERY)
    const onChange = () => setReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

// Re-render on theme switch so canvases re-read the monochrome palette.
export function useThemeVersion(): number {
  const [ver, setVer] = useState(0)
  useEffect(() => {
    const onChange = () => setVer(v => v + 1)
    window.addEventListener('openlife:themechange', onChange)
    return () => window.removeEventListener('openlife:themechange', onChange)
  }, [])
  return ver
}
