// React wrapper around the Particle Engine (motion/particles.ts).
// The engine owns its rAF loop and point field; this component only mounts
// the canvas, forwards state/geometry changes and releases everything on
// unmount. No React state per frame.

import { useEffect, useRef } from 'react'
import { createParticleOrb, type DotGeometry, type OrbState, type ParticleOrb as OrbApi } from './particles'

export type { DotGeometry, OrbState }

export function ParticleOrb({
  size = 140,
  state = 'idle',
  geometry = null,
  demo = false,
  density,
  label,
  className,
}: {
  size?: number
  state?: OrbState
  geometry?: DotGeometry | null
  /** Synthetic signal (Component Lab only) — product surfaces always use
      the real microphone signal through the Audio Signal Controller. */
  demo?: boolean
  density?: number
  /** When set, the canvas is exposed as an image with this label;
      otherwise it is decorative (aria-hidden). */
  label?: string
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const orbRef = useRef<OrbApi | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const orb = createParticleOrb(el, { demo, density })
    orbRef.current = orb
    return () => { orb.destroy(); orbRef.current = null }
    // demo/density re-seed the field — a full rebuild is correct there.
  }, [demo, density])

  useEffect(() => { orbRef.current?.setState(state) }, [state])
  useEffect(() => { orbRef.current?.setGeometry(geometry) }, [geometry])

  return (
    <canvas
      ref={ref}
      className={('particle-orb' + (className ? ` ${className}` : '')).trim()}
      style={{ width: size, height: size }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}
