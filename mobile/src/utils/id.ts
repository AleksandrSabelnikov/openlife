// ID utilities. Hermes has no crypto.randomUUID, so ids are generated from
// Math.random — they only need uniqueness within the client (idempotency
// keys, retry command ids), not cryptographic strength.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/** Random string matching ^[A-Za-z0-9]{16,40}$ (safe for Idempotency-Key). */
export function randomId(length = 24): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  }
  return out
}

/** UUID-shaped id (8-4-4-4-12 hex) for command ids. */
export function newUuid(): string {
  const hex = () => '0123456789abcdef'[Math.floor(Math.random() * 16)]
  let out = ''
  let n = 0
  while (n < 32) {
    out += hex()
    n++
    if (n === 8 || n === 12 || n === 16 || n === 20) out += '-'
  }
  return out
}

/** Stable idempotency key for a recording upload: time + random. */
export function uploadKey(): string {
  return `m-${Date.now().toString(36)}-${randomId(12).toLowerCase()}`
}
