// Centralized app configuration. EXPO_PUBLIC_* values are public by design
// (bundled into JS) and must never contain secrets (PHASE 11).

const raw = process.env.EXPO_PUBLIC_API_URL ?? ''

/** Base URL of the OpenLife backend, e.g. http://192.168.0.10:8010. */
export const API_URL: string = raw.replace(/\/+$/, '')

/** Base URL of the web frontend (legal pages: /terms, /privacy-policy, /contact). */
export const WEB_URL: string = (process.env.EXPO_PUBLIC_WEB_URL ?? '').replace(/\/+$/, '')

/** True when a base URL is configured (dev/staging/production). */
export const API_CONFIGURED = API_URL.length > 0

/** Default request timeout for non-streaming calls. */
export const REQUEST_TIMEOUT_MS = 30_000

/**
 * Phone access for development. The backend is a single-machine service;
 * a physical iPhone reaches it on the same LAN or via Tailscale:
 *   - LAN:       http://<machine-ip>:8010   (scripts/mobile-api.sh)
 *   - Tailscale: http://<tailscale-ip>:8010
 * Metro (this app) is reachable through the Expo tunnel; the API is NOT
 * tunneled by Metro and must be addressed directly.
 */
export const DEV_HINT = 'EXPO_PUBLIC_API_URL'
