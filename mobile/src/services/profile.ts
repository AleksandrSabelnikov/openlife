// Profile service: the signed-in user's profile (GET /api/v1/settings/profile).
//
// The profile drives (a) the onboarding redirect in (main) — a fresh
// account has onboarding < 4 and walks the four steps before the app
// (web app.tsx gate), and (b) the settings screen. Cached in memory for
// the process lifetime; refreshed on demand.

import { useSyncExternalStore } from 'react'
import { v1 } from './api/client'
import { getToken, subscribeAuth } from './auth/auth'
import type { Profile } from './api/types'

let profile: Profile | null = null
let inFlight: Promise<Profile | null> | null = null
let owner = getToken()
let failed = false
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function setProfile(p: Profile | null) {
  profile = p
  emit()
}

subscribeAuth(() => {
  const token = getToken()
  if (token === owner) return
  owner = token
  inFlight = null
  failed = false
  setProfile(null)
})

/** Fetch the profile once per session; ignore results from previous sessions. */
export function fetchProfile(force = false): Promise<Profile | null> {
  if (!owner) return Promise.resolve(null)
  if (profile && !force) return Promise.resolve(profile)
  if (inFlight) return inFlight
  const request = v1<Profile>('/settings/profile', { timeoutMs: 15000 })
    .then(p => {
      if (inFlight !== request) return null
      setProfile(p)
      return p
    })
    .catch(() => {
      if (inFlight === request) {
        failed = true
        emit()
      }
      return null
    })
    .finally(() => {
      if (inFlight === request) inFlight = null
    })
  inFlight = request
  failed = false
  emit()
  return request
}

/** Force a refetch (after a profile-changing action). */
export async function refreshProfile(): Promise<Profile | null> {
  return fetchProfile(true)
}

/** Locally apply an onboarding step change (onboarding screen). */
export function markOnboardingStep(step: number): void {
  if (profile && profile.onboarding !== step) {
    setProfile({ ...profile, onboarding: step })
  }
}

function getSnapshot(): Profile | null {
  return profile
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useProfile(): Profile | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

const getFailure = () => failed
export function useProfileFailed(): boolean {
  return useSyncExternalStore(subscribe, getFailure, getFailure)
}
