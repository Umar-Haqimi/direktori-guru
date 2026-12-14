// middleware/limits.js acquireIp: once the IP locks, queued waiters get their 429 at once (not after 10 s).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { limits } from './helpers.js'

beforeEach(() => limits.clearLoginLimits())

test('300 parallel bad passwords from one IP: only 20 evaluated, the rest 429 well under 10 s', async () => {
  const ip = '203.0.113.9'
  let evaluated = 0
  const t0 = Date.now()
  const results = await Promise.all(
    Array.from({ length: 300 }, async () => {
      let release
      try {
        release = await limits.acquireIp(ip)
      } catch (e) {
        return e.status ?? e.code ?? 'err'
      }
      try {
        evaluated++
        await new Promise((r) => setTimeout(r, 20)) // the password check
        limits.recordIpFailure(ip)
        return 'evaluated'
      } finally {
        release()
      }
    }),
  )
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`)
  assert.equal(evaluated, 20)
  assert.equal(results.filter((r) => r === 'evaluated').length, 20)
  assert.equal(results.filter((r) => r !== 'evaluated').length, 280)
  assert.ok(results.every((r) => r === 'evaluated' || r === 429), JSON.stringify([...new Set(results)]))
})
