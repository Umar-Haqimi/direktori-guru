// lib/rate-limit.js — in-memory sliding-window limiter. Port of Kawalan Kelas lib/rate-limit.js.
// INTERFACE FROZEN; body owned by the lib-crypto task.
import { todo } from './_stub.js'

/**
 * @returns {{ check(key): {limited:boolean, retryAfterMs:number}, hit(key): number, reset(key): void,
 *             clear(): void, sweep(): void }}
 * check() records nothing; hit() records a failure; reset() forgets the key. When a key reaches `limit`
 * within `windowMs` it is locked for `lockMs` (default = windowMs).
 */
export const createRateLimiter = todo('createRateLimiter') // ({ limit, windowMs, lockMs, now = Date.now })
