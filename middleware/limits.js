// middleware/limits.js — the sign-in rate limiters (SPEC F6, docs/API.md §2). In-memory, one process (D-SEC-3).
// A bucket is "locked" for RATE_LIMITS.lockoutMs once it has recorded `limit` failures within the window.
import { RATE_LIMITS } from '../config.js'
import { fail } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rate-limit.js'

const make = (cfg) => createRateLimiter({ ...cfg, lockMs: RATE_LIMITS.lockoutMs })

/** Failed password / TOTP / backup-code attempts per (lower-case) username. */
export const loginUserLimiter = make(RATE_LIMITS.loginPerUsername)
/** Failed password / passkey attempts per client IP. */
export const loginIpLimiter = make(RATE_LIMITS.loginPerIp)

/** Passkey-options requests per client IP (each one stores a challenge row): a plain request-rate cap. */
export const passkeyOptionsLimiter = createRateLimiter({ limit: 120, windowMs: 60 * 1000, lockMs: 60 * 1000 })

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

// Per-IP: in-flight attempts count against the failure limit (D-SEC-7), so `failures + inFlight < limit` is required
// to start an attempt and parallel guesses can never exceed the limit before their failures are recorded.
// The frozen limiter has no count getter, so recorded failure times are mirrored here.
const ipFailTimes = new Map() // ip → number[] (oldest first)
const ipInflight = new Map() // ip → count
const ipWaiters = new Map() // ip → [{ wake, timer }] FIFO
const IP_WAIT_MS = 10_000
const IP_MAX_WAITERS = 200
const BUSY_DETAIL = 'Terlalu ramai cubaan log masuk serentak. Cuba lagi sebentar.'

const pruneIp = (ip, t = Date.now()) => {
  const a = ipFailTimes.get(ip)
  if (!a) return 0
  while (a.length && a[0] <= t - RATE_LIMITS.loginPerIp.windowMs) a.shift()
  if (!a.length) ipFailTimes.delete(ip)
  return a.length
}

/** Record one failed attempt against the IP bucket (call BEFORE releasing the in-flight slot). */
export function recordIpFailure(ip) {
  loginIpLimiter.hit(ip)
  const a = ipFailTimes.get(ip) ?? []
  a.push(Date.now())
  ipFailTimes.set(ip, a)
  pruneIp(ip)
}

const wakeNext = (ip) => {
  const q = ipWaiters.get(ip)
  if (!q) return
  const w = q.shift()
  if (!q.length) ipWaiters.delete(ip)
  if (w) {
    clearTimeout(w.timer)
    w.wake()
  }
}

/**
 * Reserve an IP slot. Resolves with a release function (call once, in finally). Throws 429 when the IP is locked,
 * or when the slots are all taken by in-flight attempts for too long / too many waiters.
 */
export async function acquireIp(ip) {
  const limit = RATE_LIMITS.loginPerIp.limit
  for (;;) {
    if (loginIpLimiter.check(ip).limited) {
      wakeNext(ip) // pass the news on: queued waiters drain one by one, each re-checks and gets its 429 at once
      fail(429, 'locked_out')
    }
    const inflight = ipInflight.get(ip) ?? 0
    if (pruneIp(ip) + inflight < limit) {
      ipInflight.set(ip, inflight + 1) // no await between the check and this increment
      let done = false
      return () => {
        if (done) return
        done = true
        const m = (ipInflight.get(ip) ?? 1) - 1
        if (m <= 0) ipInflight.delete(ip)
        else ipInflight.set(ip, m)
        wakeNext(ip)
      }
    }
    // Only in-flight attempts block us: wait for a slot, then re-check.
    const q = ipWaiters.get(ip) ?? []
    if (q.length >= IP_MAX_WAITERS) fail(429, 'locked_out', BUSY_DETAIL)
    const ok = await new Promise((resolve) => {
      const w = { wake: () => resolve(true), timer: null }
      w.timer = setTimeout(() => {
        const cur = ipWaiters.get(ip)
        const i = cur ? cur.indexOf(w) : -1
        if (i >= 0) {
          cur.splice(i, 1)
          if (!cur.length) ipWaiters.delete(ip)
        }
        resolve(false)
      }, IP_WAIT_MS)
      q.push(w)
      ipWaiters.set(ip, q)
    })
    if (!ok) fail(429, 'locked_out', BUSY_DETAIL)
  }
}

/** Forget every counter (tests, break-glass). */
export function clearLoginLimits() {
  loginUserLimiter.clear()
  loginIpLimiter.clear()
  ipFailTimes.clear()
  passkeyOptionsLimiter.clear()
}

const sweeper = setInterval(() => {
  loginUserLimiter.sweep()
  loginIpLimiter.sweep()
  for (const ip of [...ipFailTimes.keys()]) pruneIp(ip)
  passkeyOptionsLimiter.sweep()
}, 10 * 60 * 1000)
sweeper.unref()
