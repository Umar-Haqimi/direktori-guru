// POST /api/auth/password — F1, F5, F6 (docs/API.md §2).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, api, audits, db, hashPassword, limits, login, mkUser, sessionRows, sha256Hex, userRow, config } from './helpers.js'
import { deps } from '../../routes/auth.js'
import { ERRORS } from '../../lib/errors.js'

beforeEach(() => limits.clearLoginLimits())

test('correct password, no 2FA: full session, cookie flags, hashed token, audit', async () => {
  const u = await mkUser()
  const r = await login(u.username)
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { stage: 'full' })
  assert.ok(r.token && r.token.length >= 40)
  assert.match(r.setCookie, /HttpOnly/i)
  assert.match(r.setCookie, /SameSite=Lax/i)
  assert.match(r.setCookie, /Path=\//)
  assert.equal(/Secure/i.test(r.setCookie), config.cookieSecure)
  const rows = await sessionRows(u.id)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, sha256Hex(r.token), 'only sha256(token) is stored')
  assert.notEqual(rows[0].id, r.token)
  assert.equal(rows[0].stage, 'full')
  assert.deepEqual(JSON.parse(rows[0].amr), ['pwd'])
  assert.ok(Date.parse(rows[0].expires_at) - Date.now() > 13 * 86400e3)
  assert.ok((await userRow(u.id)).last_login_at)
  const a = (await audits('login.success')).filter((x) => x.actor_id === u.id)
  assert.equal(a.length, 1)
  assert.doesNotMatch(JSON.stringify(a[0]), new RegExp(PASSWORD))
})

test('username is case-insensitive and trimmed', async () => {
  const u = await mkUser({ username: 'ahmad.zaki' })
  const r = await login('  Ahmad.Zaki ')
  assert.equal(r.body.stage, 'full')
  assert.ok(u)
})

test('unknown user, wrong password, disabled user: identical 401 bad_credentials', async () => {
  const u = await mkUser()
  const d = await mkUser({ status: 'disabled' })
  const results = [await login('tiada.siapa'), await login(u.username, 'salah-salah-1'), await login(d.username)]
  for (const r of results) {
    assert.equal(r.status, 401)
    assert.deepEqual(r.body, { detail: ERRORS.bad_credentials.detail, code: 'bad_credentials' })
    assert.equal(r.token, null)
  }
  assert.equal((await sessionRows(d.id)).length, 0)
})

test('equal timing: dummyVerify runs for unknown and disabled users, verifyPassword for real ones', async () => {
  const u = await mkUser()
  const d = await mkUser({ status: 'disabled' })
  const calls = { dummy: 0, verify: 0 }
  const { dummyVerify, verifyPassword } = deps
  deps.dummyVerify = async (p) => (calls.dummy++, dummyVerify(p))
  deps.verifyPassword = async (p, h) => (calls.verify++, verifyPassword(p, h))
  try {
    await login('tiada.siapa')
    assert.deepEqual(calls, { dummy: 1, verify: 0 })
    await login(d.username)
    assert.deepEqual(calls, { dummy: 2, verify: 0 })
    await login(u.username, 'salah-salah-1')
    assert.deepEqual(calls, { dummy: 2, verify: 1 })
  } finally {
    Object.assign(deps, { dummyVerify, verifyPassword })
  }
})

test('failed sign-ins are audited without the password', async () => {
  await login('tiada.siapa', 'RAHSIA-unik-777')
  const a = (await audits('login.failed')).find((x) => x.actor_name === 'tiada.siapa')
  assert.ok(a)
  assert.doesNotMatch(JSON.stringify(a), /RAHSIA/)
})

test('lockout per username: 5 failures, then 429 even with the right password; success resets before that', async () => {
  const u = await mkUser()
  for (let i = 0; i < 4; i++) assert.equal((await login(u.username, 'salah-salah-1', { ip: `10.1.0.${i}` })).status, 401)
  assert.equal((await login(u.username, PASSWORD, { ip: '10.1.0.9' })).status, 200) // success resets the bucket
  for (let i = 0; i < 5; i++) assert.equal((await login(u.username, 'salah-salah-1', { ip: `10.1.1.${i}` })).status, 401)
  const locked = await login(u.username, PASSWORD, { ip: '10.1.2.1' })
  assert.equal(locked.status, 429)
  assert.deepEqual(locked.body, { detail: ERRORS.locked_out.detail, code: 'locked_out' })
  assert.equal(locked.token, null)
  assert.equal((await audits('login.locked')).filter((x) => x.actor_id === u.id).length, 1)
})

test('lockout also counts unknown usernames (no enumeration)', async () => {
  for (let i = 0; i < 5; i++) await login('hantu.hantu', 'x-x-x-x-x-x', { ip: `10.2.0.${i}` })
  assert.equal((await login('hantu.hantu', 'x-x-x-x-x-x', { ip: '10.2.1.1' })).status, 429)
})

test('lockout per IP: 20 failures across usernames lock the IP, even for a good login', async () => {
  const u = await mkUser()
  for (let i = 0; i < 20; i++) assert.equal((await login(`orang.${i}`, 'salah-salah-1', { ip: '10.3.0.1' })).status, 401)
  const r = await login(u.username, PASSWORD, { ip: '10.3.0.1' })
  assert.equal(r.status, 429)
  assert.equal(r.body.code, 'locked_out')
  assert.equal((await login(u.username, PASSWORD, { ip: '10.3.0.2' })).status, 200) // other IPs unaffected
})

test('temporary password: usable within 7 days, forces the change stage', async () => {
  const u = await mkUser({ mustChange: true, tempExpiresAt: new Date(Date.now() + 86400e3).toISOString() })
  const r = await login(u.username)
  assert.deepEqual(r.body, { stage: 'needs_password_change' })
  const rows = await sessionRows(u.id)
  assert.ok(Date.parse(rows[0].expires_at) - Date.now() <= 10 * 60e3 + 1000, 'intermediate stage lives 10 minutes')
})

test('expired temporary password: 401 temp_expired for the right password only', async () => {
  const u = await mkUser({ mustChange: true, tempExpiresAt: new Date(Date.now() - 1000).toISOString() })
  const bad = await login(u.username, 'salah-salah-1')
  assert.equal(bad.body.code, 'bad_credentials') // a wrong password never learns about the expiry
  const r = await login(u.username)
  assert.equal(r.status, 401)
  assert.deepEqual(r.body, { detail: ERRORS.temp_expired.detail, code: 'temp_expired' })
  assert.equal(r.token, null)
  assert.equal((await sessionRows(u.id)).length, 0)
})

test('rehash: a hash with non-default parameters is replaced after a correct password', async () => {
  const weak = await hashPassword(PASSWORD, { memory: 19456, passes: 2, parallelism: 1 })
  const u = await mkUser({ hash: weak })
  assert.equal((await userRow(u.id)).password_hash, weak)
  assert.equal((await login(u.username)).status, 200)
  const after = (await userRow(u.id)).password_hash
  assert.notEqual(after, weak)
  assert.match(after, /m=65536,t=3,p=1/)
  assert.equal((await login(u.username)).status, 200) // the new hash verifies
})

test('a stale session cookie on sign-in is ended (no fixation)', async () => {
  const u = await mkUser()
  const first = await login(u.username)
  const second = await login(u.username, PASSWORD, { cookie: first.token })
  assert.notEqual(second.token, first.token)
  const me = await api('GET', '/api/auth/me', { cookie: first.token })
  assert.equal(me.status, 401)
})

test('validation: missing fields are 422', async () => {
  const r = await api('POST', '/api/auth/password', { body: { username: 'x' } })
  assert.equal(r.status, 422)
  assert.ok(Array.isArray(r.body.detail))
})

test('db row left untouched on failure', async () => {
  const u = await mkUser()
  await login(u.username, 'salah-salah-1')
  assert.equal((await userRow(u.id)).last_login_at, null)
  assert.ok(db)
})

test('concurrent bad passwords for one username: at most 5 evaluated, the rest 429 locked_out (D-SEC-7)', async () => {
  const u = await mkUser()
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => login(u.username, 'salah-' + i, { ip: '10.7.7.' + i })))
  const n401 = rs.filter((r) => r.status === 401).length
  assert.ok(n401 <= 5, `evaluated: ${n401}`)
  assert.equal(n401 + rs.filter((r) => r.status === 429 && r.body.code === 'locked_out').length, 50)
})

test('IP limit holds under continuous in-flight guesses: at most 20 evaluated, the rest 429', async () => {
  const total = 60
  const statuses = []
  const inflight = new Set()
  for (let i = 0; i < total; i++) {
    const p = login('spray.' + i, 'bad-pass-' + i, { ip: '10.9.9.8' }).then((r) => {
      statuses.push(r.status)
      inflight.delete(p)
    })
    inflight.add(p)
    if (inflight.size >= 20) await Promise.race(inflight)
  }
  await Promise.all(inflight)
  assert.equal(statuses.length, total)
  assert.ok(statuses.filter((s) => s === 401).length <= 20, JSON.stringify(statuses))
  assert.equal(statuses.filter((s) => s !== 401 && s !== 429).length, 0)
  assert.equal(statuses.filter((s) => s === 429).length, total - statuses.filter((s) => s === 401).length)
})

test('25 simultaneous correct logins from one IP all succeed (waiters queue, not refused)', async () => {
  const users = []
  for (let i = 0; i < 25; i++) users.push(await mkUser())
  const rs = await Promise.all(users.map((u) => login(u.username, PASSWORD, { ip: '10.9.9.7' })))
  assert.deepEqual(rs.map((r) => r.status), Array(25).fill(200))
})
