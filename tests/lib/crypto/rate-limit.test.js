import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter } from '../../../lib/rate-limit.js'

const make = (opts = {}) => {
  let t = 1_000_000
  const rl = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t, ...opts })
  return { rl, advance: (ms) => (t += ms) }
}

test('limits after `limit` hits, retryAfterMs ≈ lockMs, check records nothing', () => {
  const { rl, advance } = make({ lockMs: 300_000 })
  for (let i = 0; i < 5; i++) assert.equal(rl.check('a').limited, false)
  assert.equal(rl.hit('a'), 1)
  assert.equal(rl.hit('a'), 2)
  assert.equal(rl.check('a').limited, false)
  assert.equal(rl.hit('a'), 3)
  const c = rl.check('a')
  assert.equal(c.limited, true)
  assert.equal(c.retryAfterMs, 300_000)
  advance(100_000) // beyond the window but still locked
  assert.deepEqual(rl.check('a'), { limited: true, retryAfterMs: 200_000 })
  assert.equal(rl.check('b').limited, false)
  advance(200_000)
  assert.deepEqual(rl.check('a'), { limited: false, retryAfterMs: 0 })
  assert.equal(rl.hit('a'), 1)
})

test('lockMs defaults to windowMs', () => {
  const { rl } = make()
  for (let i = 0; i < 3; i++) rl.hit('k')
  assert.equal(rl.check('k').retryAfterMs, 60_000)
})

test('hits outside the window expire', () => {
  const { rl, advance } = make()
  rl.hit('k')
  rl.hit('k')
  advance(60_001)
  assert.equal(rl.hit('k'), 1)
  assert.equal(rl.check('k').limited, false)
})

test('reset and clear', () => {
  const { rl } = make()
  for (let i = 0; i < 3; i++) rl.hit('a')
  for (let i = 0; i < 3; i++) rl.hit('b')
  rl.reset('a')
  assert.equal(rl.check('a').limited, false)
  assert.equal(rl.check('b').limited, true)
  rl.clear()
  assert.equal(rl.check('b').limited, false)
})

test('sweep drops old entries', () => {
  const { rl, advance } = make()
  rl.hit('old')
  advance(30_000)
  rl.hit('new')
  advance(40_000)
  rl.sweep()
  assert.equal(rl.hit('old'), 1)
  assert.equal(rl.hit('new'), 2) // still inside its window
})
