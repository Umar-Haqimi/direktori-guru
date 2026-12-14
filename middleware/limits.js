// middleware/limits.js — the sign-in rate limiters (SPEC F6, docs/API.md §2). In-memory, one process (D-SEC-3).
// A bucket is "locked" for RATE_LIMITS.lockoutMs once it has recorded `limit` failures within the window.
import { RATE_LIMITS } from '../config.js'
import { createRateLimiter } from '../lib/rate-limit.js'

const make = (cfg) => createRateLimiter({ ...cfg, lockMs: RATE_LIMITS.lockoutMs })

/** Failed password / TOTP / backup-code attempts per (lower-case) username. */
export const loginUserLimiter = make(RATE_LIMITS.loginPerUsername)
/** Failed password / passkey attempts per client IP. */
export const loginIpLimiter = make(RATE_LIMITS.loginPerIp)

/** Forget every counter (tests, break-glass). */
export function clearLoginLimits() {
  loginUserLimiter.clear()
  loginIpLimiter.clear()
}

const sweeper = setInterval(() => {
  loginUserLimiter.sweep()
  loginIpLimiter.sweep()
}, 10 * 60 * 1000)
sweeper.unref()
