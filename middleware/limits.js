// middleware/limits.js — the sign-in rate limiters (SPEC F6, docs/API.md §2). In-memory, one process (D-SEC-3).
// A bucket is "locked" for RATE_LIMITS.lockoutMs once it has recorded `limit` failures within the window.
import { RATE_LIMITS } from '../config.js'
import { createRateLimiter } from '../lib/rate-limit.js'

const make = (cfg) => createRateLimiter({ ...cfg, lockMs: RATE_LIMITS.lockoutMs })

/** Failed password / TOTP / backup-code attempts per (lower-case) username. */
export const loginUserLimiter = make(RATE_LIMITS.loginPerUsername)
/** Failed password / passkey attempts per client IP. */
export const loginIpLimiter = make(RATE_LIMITS.loginPerIp)

/** Passkey-options requests per client IP (each one stores a challenge row): a plain request-rate cap. */
export const passkeyOptionsLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 1000, lockMs: 60 * 1000 })

// D-SEC-7: check-and-reserve must be synchronous, otherwise parallel requests all pass the lock check before any
// failure is recorded.

// Per-username single flight: verify + record run one at a time per key, and the caller re-checks the lock after
// acquiring it, so at most `limit` guesses are ever evaluated.
const chains = new Map()
export async function withUserLock(key, fn) {
  const prev = chains.get(key) ?? Promise.resolve()
  let release
  const mine = new Promise((r) => (release = r))
  const tail = prev.then(() => mine)
  chains.set(key, tail)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (chains.get(key) === tail) chains.delete(key)
  }
}

// Per-IP in-flight cap (same size as the IP failure limit). Synchronous: returns a release function, or null when
// the IP is locked or already has `limit` attempts in flight.
const ipInflight = new Map()
export function acquireIp(ip) {
  if (loginIpLimiter.check(ip).limited) return null
  const n = ipInflight.get(ip) ?? 0
  if (n >= RATE_LIMITS.loginPerIp.limit) return null
  ipInflight.set(ip, n + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    const m = (ipInflight.get(ip) ?? 1) - 1
    if (m <= 0) ipInflight.delete(ip)
    else ipInflight.set(ip, m)
  }
}

/** Forget every counter (tests, break-glass). */
export function clearLoginLimits() {
  loginUserLimiter.clear()
  loginIpLimiter.clear()
  passkeyOptionsLimiter.clear()
}

const sweeper = setInterval(() => {
  loginUserLimiter.sweep()
  loginIpLimiter.sweep()
  passkeyOptionsLimiter.sweep()
}, 10 * 60 * 1000)
sweeper.unref()
