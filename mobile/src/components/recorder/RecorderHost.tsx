import { useEffect } from 'react'
import { restorePendingTake, useRecorder } from '../../services/recorder'

/** Keep the recorder attached across route changes, without loading it at boot. */
export function RecorderHost() {
  const { armed } = useRecorder()
  useEffect(restorePendingTake, [])
  if (!armed) return null
  const { RecorderEngine } = require('./RecorderEngine') as typeof import('./RecorderEngine')
  return <RecorderEngine />
}
