// lib/rate-limit.js — in-memory sliding-window limiter. Port of Kawalan Kelas lib/rate-limit.js.
// INTERFACE FROZEN. Single process, so memory is the right store; limits reset on restart.

/**
 * @returns {{ check(key): {limited:boolean, retryAfterMs:number}, hit(key): number, reset(key): void,
 *             clear(): void, sweep(): void }}
 * check() records nothing; hit() records a failure; reset() forgets the key. When a key reaches `limit`
 * within `windowMs` it is locked for `lockMs` (default = windowMs).
 */
export function createRateLimiter({ limit, windowMs, lockMs = windowMs, now = () => Date.now() }) {
  const hits = new Map() // key → { times: number[] (oldest first), lockedUntil: number }

  // Drop expired state; returns the live entry or undefined.
  const live = (key, t) => {
    const e = hits.get(key)
    if (!e) return undefined
    if (e.lockedUntil > t) return e
    if (e.lockedUntil) {
      // lock expired → fresh start
      hits.delete(key)
      return undefined
    }
    while (e.times.length && e.times[0] <= t - windowMs) e.times.shift()
    if (!e.times.length) {
      hits.delete(key)
      return undefined
    }
    return e
  }

  return {
    check(key) {
      const t = now()
      const e = live(key, t)
      if (e && e.lockedUntil > t) return { limited: true, retryAfterMs: e.lockedUntil - t }
      return { limited: false, retryAfterMs: 0 }
    },
    hit(key) {
      const t = now()
      let e = live(key, t)
      if (!e) {
        e = { times: [], lockedUntil: 0 }
        hits.set(key, e)
      }
      e.times.push(t)
      if (e.times.length >= limit && !e.lockedUntil) e.lockedUntil = t + lockMs
      return e.times.length
    },
    reset(key) {
      hits.delete(key)
    },
    clear() {
      hits.clear()
    },
    sweep() {
      const t = now()
      for (const key of [...hits.keys()]) live(key, t)
    },
  }
}
