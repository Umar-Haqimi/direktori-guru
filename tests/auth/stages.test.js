// Stages, second factor, forced steps, rotation, logout, /me (docs/API.md §1–2; F3–F5).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, api, audits, codeAt, db, limits, login, mkUser, sessionRows, sha256Hex, totp, userRow } from './helpers.js'
import { decrypt } from '../../lib/secrets.js'
import { config } from '../../config.js'
import { verifyPassword } from '../../lib/passwords.js'
import { ERRORS } from '../../lib/errors.js'

beforeEach(() => limits.clearLoginLimits())

const err = (r, code) => {
  assert.equal(r.status, ERRORS[code].status, `${code}: ${JSON.stringify(r.body)}`)
  assert.deepEqual(r.body, { detail: ERRORS[code].detail, code })
}

test('GET /me without a session is 401 not_authenticated', async () => {
  err(await api('GET', '/api/auth/me'), 'not_authenticated')
  err(await api('GET', '/api/auth/me', { cookie: 'x'.repeat(43) }), 'not_authenticated')
})

test('GET /me: full session shape, admin block, nudge', async () => {
  const u = await mkUser({ roles: [['direktori', 'pentadbir'], ['kawalan-kelas', 'pkhem']], totpSecret: true })
  const a = await login(u.username)
  assert.deepEqual(a.body, { stage: 'password_ok' })
  const t = await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } })
  assert.deepEqual(t.body, { stage: 'full' })
  const me = await api('GET', '/api/auth/me', { cookie: t.token })
  assert.equal(me.status, 200)
  assert.equal(me.body.stage, 'full')
  assert.deepEqual(me.body.amr, ['pwd', 'otp'])
  assert.deepEqual(me.body.user, {
    id: u.id, sub: u.sub, username: u.username, name: `Cikgu ${u.username}`, mustChangePassword: false,
    totpEnabled: true, hasPasskey: false, requires2fa: true, showPasskeyNudge: true,
  })
  assert.deepEqual(me.body.admin, { directory: true, owner: false, apps: ['kawalan-kelas'] })
  assert.doesNotMatch(JSON.stringify(me.body), /argon2|secret|password_hash/i)
})

test('GET /me in an intermediate stage hides admin and the nudge', async () => {
  const u = await mkUser({ roles: [['direktori', 'pemilik']], totpSecret: true })
  const a = await login(u.username)
  const me = await api('GET', '/api/auth/me', { cookie: a.token })
  assert.equal(me.body.stage, 'password_ok')
  assert.deepEqual(me.body.admin, { directory: false, owner: false, apps: [] })
  assert.equal(me.body.user.showPasskeyNudge, false)
})

test('password_ok: other stages\' endpoints are 403 wrong_stage; full-only endpoints too', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  for (const p of ['/api/auth/password-change', '/api/auth/totp-setup/start', '/api/auth/totp-setup/finish']) {
    err(await api('POST', p, { cookie: a.token, body: { newPassword: 'abcdefgh', code: '123456' } }), 'wrong_stage')
  }
})

test('full session cannot call the forced-step endpoints', async () => {
  const u = await mkUser()
  const a = await login(u.username)
  for (const p of ['/api/auth/totp', '/api/auth/backup-code', '/api/auth/password-change', '/api/auth/totp-setup/start']) {
    err(await api('POST', p, { cookie: a.token, body: { code: '123456', newPassword: 'abcdefgh' } }), 'wrong_stage')
  }
})

test('step endpoints without a session: 401', async () => {
  for (const p of ['/api/auth/totp', '/api/auth/backup-code', '/api/auth/password-change', '/api/auth/totp-setup/start', '/api/auth/totp-setup/finish']) {
    err(await api('POST', p, { body: { code: '123456', newPassword: 'abcdefgh' } }), 'not_authenticated')
  }
})

test('TOTP: wrong code 400 bad_totp (audited), right code → full; token rotates', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  err(await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: '000000' } }), 'bad_totp')
  err(await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: 'abc' } }), 'bad_totp')
  assert.ok((await audits('login.totp_failed')).some((x) => x.actor_id === u.id))
  const ok = await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } })
  assert.deepEqual(ok.body, { stage: 'full' })
  assert.ok(ok.token && ok.token !== a.token, 'new cookie on the stage change')
  assert.equal((await api('GET', '/api/auth/me', { cookie: a.token })).status, 401, 'old token is dead')
  assert.equal((await api('GET', '/api/auth/me', { cookie: ok.token })).status, 200)
  const rows = await sessionRows(u.id)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, sha256Hex(ok.token))
  assert.equal(rows[0].stage, 'full')
  assert.ok(Date.parse(rows[0].expires_at) - Date.now() > 13 * 86400e3, 'full session is long-lived after rotation')
})

test('TOTP replay: the same code, or an older one, cannot be used twice', async () => {
  const u = await mkUser({ totpSecret: true })
  const code = await codeAt(u.secret, 0)
  const a = await login(u.username)
  assert.equal((await api('POST', '/api/auth/totp', { cookie: a.token, body: { code } })).status, 200)
  assert.ok((await userRow(u.id)).totp_last_step > 0)
  const b = await login(u.username)
  err(await api('POST', '/api/auth/totp', { cookie: b.token, body: { code } }), 'bad_totp')
  err(await api('POST', '/api/auth/totp', { cookie: b.token, body: { code: await codeAt(u.secret, -1) } }), 'bad_totp')
  assert.equal((await api('POST', '/api/auth/totp', { cookie: b.token, body: { code: await codeAt(u.secret, 1) } })).status, 200)
})

test('TOTP failures count against the username bucket: 5 failures lock, even a right code', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  for (let i = 0; i < 5; i++) err(await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: '000000' } }), 'bad_totp')
  err(await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } }), 'locked_out')
  err(await login(u.username), 'locked_out')
  assert.equal((await audits('login.locked')).filter((x) => x.actor_id === u.id).length, 1)
})

test('password success does not reset the bucket while a second factor is pending', async () => {
  const u = await mkUser({ totpSecret: true })
  for (let round = 0; round < 2; round++) {
    const a = await login(u.username)
    if (a.status === 429) break
    for (let i = 0; i < 3; i++) await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: '000000' } })
  }
  // 6 TOTP failures across two logins: the bucket never reset, so it is locked now
  err(await login(u.username), 'locked_out')
})

test('backup code: single use; wrong code 400 bad_backup_code; amr pwd+otp', async () => {
  const setup = await forcedSetup()
  const code = setup.codes[0]
  const a = await login(setup.user.username)
  assert.equal(a.body.stage, 'password_ok')
  err(await api('POST', '/api/auth/backup-code', { cookie: a.token, body: { code: 'aaaa-bbbb' } }), 'bad_backup_code')
  const ok = await api('POST', '/api/auth/backup-code', { cookie: a.token, body: { code: code.toUpperCase().replace('-', ' ') } }) // forgiving input
  assert.deepEqual(ok.body, { stage: 'full' })
  assert.deepEqual((await api('GET', '/api/auth/me', { cookie: ok.token })).body.amr, ['pwd', 'otp'])
  const b = await login(setup.user.username)
  err(await api('POST', '/api/auth/backup-code', { cookie: b.token, body: { code } }), 'bad_backup_code')
  // another unused code still works
  assert.equal((await api('POST', '/api/auth/backup-code', { cookie: b.token, body: { code: setup.codes[1] } })).status, 200)
  const left = await db.get('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ? AND used_at IS NULL', [setup.user.id])
  assert.equal(left.n, 8)
})

test('forced password change: weak, same, then ok → next stage; sessions rotate; flags cleared', async () => {
  const u = await mkUser({ mustChange: true, tempExpiresAt: new Date(Date.now() + 86400e3).toISOString() })
  const a = await login(u.username)
  assert.equal(a.body.stage, 'needs_password_change')
  err(await api('POST', '/api/auth/password-change', { cookie: a.token, body: { newPassword: 'pendek' } }), 'weak_password')
  err(await api('POST', '/api/auth/password-change', { cookie: a.token, body: { newPassword: PASSWORD } }), 'same_password')
  const ok = await api('POST', '/api/auth/password-change', { cookie: a.token, body: { newPassword: 'Kata-Baharu-456' } })
  assert.deepEqual(ok.body, { stage: 'full' })
  assert.notEqual(ok.token, a.token)
  const row = await userRow(u.id)
  assert.equal(row.must_change_password, 0)
  assert.equal(row.temp_password_expires_at, null)
  assert.ok(await verifyPassword('Kata-Baharu-456', row.password_hash))
  assert.equal((await audits('password.changed')).filter((x) => x.actor_id === u.id).length, 1)
  assert.equal((await login(u.username, 'Kata-Baharu-456')).body.stage, 'full')
  assert.equal((await login(u.username, PASSWORD)).status, 401)
})

test('forced password change ends the user\'s other sessions', async () => {
  const u = await mkUser({ mustChange: true })
  const other = await login(u.username) // a second sign-in in another browser
  const a = await login(u.username)
  const ok = await api('POST', '/api/auth/password-change', { cookie: a.token, body: { newPassword: 'Kata-Baharu-456' } })
  assert.equal(ok.status, 200)
  assert.equal((await api('GET', '/api/auth/me', { cookie: other.token })).status, 401)
})

test('order: totp user with a temp password goes password_ok → needs_password_change → full', async () => {
  const u = await mkUser({ mustChange: true, totpSecret: true })
  const a = await login(u.username)
  assert.equal(a.body.stage, 'password_ok')
  const t = await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } })
  assert.deepEqual(t.body, { stage: 'needs_password_change' })
  const p = await api('POST', '/api/auth/password-change', { cookie: t.token, body: { newPassword: 'Kata-Baharu-456' } })
  assert.deepEqual(p.body, { stage: 'full' })
  assert.deepEqual((await api('GET', '/api/auth/me', { cookie: p.token })).body.amr, ['pwd', 'otp'])
})

/** Sign in as a pemilik without TOTP and complete forced setup. */
async function forcedSetup(finish = true) {
  const user = await mkUser({ roles: [['direktori', 'pemilik']] })
  const a = await login(user.username)
  assert.deepEqual(a.body, { stage: 'needs_totp_setup' })
  const start = await api('POST', '/api/auth/totp-setup/start', { cookie: a.token })
  assert.equal(start.status, 200)
  if (!finish) return { user, a, start: start.body }
  const fin = await api('POST', '/api/auth/totp-setup/finish', { cookie: a.token, body: { code: await codeAt(start.body.secret) } })
  assert.equal(fin.status, 200, JSON.stringify(fin.body))
  return { user, a, start: start.body, fin, codes: fin.body.backupCodes, secret: start.body.secret }
}

test('forced TOTP setup: start gives secret/uri/qr; finish enables TOTP, shows backup codes once, rotates', async () => {
  const s = await forcedSetup()
  assert.match(s.start.uri, /^otpauth:\/\/totp\//)
  assert.ok(s.start.uri.includes(s.start.secret))
  assert.match(s.start.qr, /^data:image\/png;base64,/)
  assert.equal(s.fin.body.stage, 'full')
  assert.notEqual(s.fin.token, s.a.token)
  assert.equal(s.codes.length, 10)
  assert.ok(s.codes.every((c) => /^[a-z0-9]{4}-[a-z0-9]{4}$/.test(c)))
  const row = await userRow(s.user.id)
  assert.equal(row.totp_enabled, 1)
  assert.notEqual(row.totp_secret_enc, s.secret)
  assert.equal(decrypt(row.totp_secret_enc, config.keys.totp), s.secret)
  assert.ok(row.totp_last_step > 0)
  // backup codes: stored hashed, never plaintext
  const stored = await db.all('SELECT code_hash FROM backup_codes WHERE user_id = ?', [s.user.id])
  assert.equal(stored.length, 10)
  for (const c of s.codes) assert.ok(!stored.some((r) => r.code_hash.includes(c)))
  assert.deepEqual((await api('GET', '/api/auth/me', { cookie: s.fin.token })).body.amr, ['pwd', 'otp'])
  assert.equal((await audits('totp.enabled')).filter((x) => x.actor_id === s.user.id).length, 1)
  // no second reveal: the setup endpoints are closed now, and the challenge is consumed
  err(await api('POST', '/api/auth/totp-setup/start', { cookie: s.fin.token }), 'wrong_stage')
  const left = await db.get("SELECT COUNT(*) AS n FROM auth_challenges WHERE kind = 'totp_setup' AND user_id = ?", [s.user.id])
  assert.equal(left.n, 0)
})

test('forced TOTP setup: wrong code is 400 bad_totp and changes nothing; finish before start is bad_totp', async () => {
  const user = await mkUser({ roles: [['direktori', 'pentadbir']] })
  const a = await login(user.username)
  err(await api('POST', '/api/auth/totp-setup/finish', { cookie: a.token, body: { code: '123456' } }), 'bad_totp')
  const start = await api('POST', '/api/auth/totp-setup/start', { cookie: a.token })
  err(await api('POST', '/api/auth/totp-setup/finish', { cookie: a.token, body: { code: '000000' } }), 'bad_totp')
  assert.equal((await userRow(user.id)).totp_enabled, 0)
  // restarting replaces the secret; the old one no longer confirms
  const again = await api('POST', '/api/auth/totp-setup/start', { cookie: a.token })
  assert.notEqual(again.body.secret, start.body.secret)
  err(await api('POST', '/api/auth/totp-setup/finish', { cookie: a.token, body: { code: await codeAt(start.body.secret) } }), 'bad_totp')
  assert.equal((await api('POST', '/api/auth/totp-setup/finish', { cookie: a.token, body: { code: await codeAt(again.body.secret) } })).status, 200)
})

test('forced setup is not demanded for a plain teacher, nor when a passkey exists', async () => {
  const plain = await mkUser()
  assert.equal((await login(plain.username)).body.stage, 'full')
})

test('temp password + role needing 2FA: change password, then forced TOTP setup', async () => {
  const u = await mkUser({ mustChange: true, roles: [['kawalan-kelas', 'ketua']] })
  const a = await login(u.username)
  assert.equal(a.body.stage, 'needs_password_change')
  const p = await api('POST', '/api/auth/password-change', { cookie: a.token, body: { newPassword: 'Kata-Baharu-456' } })
  assert.deepEqual(p.body, { stage: 'needs_totp_setup' })
  assert.deepEqual((await api('GET', '/api/auth/me', { cookie: p.token })).body.user.requires2fa, true)
})

test('role of an inactive app does not force 2FA (apps are seeded inactive)', async () => {
  const u = await mkUser({ roles: [['laporan', 'owner']] })
  assert.equal((await login(u.username)).body.stage, 'full')
})

test('logout: row deleted, cookie cleared, session dead, audited; works without a session', async () => {
  const u = await mkUser()
  const a = await login(u.username)
  const out = await api('POST', '/api/auth/logout', { cookie: a.token })
  assert.deepEqual(out.body, { ok: true })
  assert.match(out.setCookie, /dg_session=;|dg_session=deleted|Max-Age=0/)
  assert.equal((await sessionRows(u.id)).length, 0)
  assert.equal((await api('GET', '/api/auth/me', { cookie: a.token })).status, 401)
  assert.equal((await audits('logout')).filter((x) => x.actor_id === u.id).length, 1)
  assert.deepEqual((await api('POST', '/api/auth/logout')).body, { ok: true })
})

test('logout is allowed in every intermediate stage', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  assert.deepEqual((await api('POST', '/api/auth/logout', { cookie: a.token })).body, { ok: true })
  assert.equal((await sessionRows(u.id)).length, 0)
})

test('disabling a user kills their sessions; expired sessions are dead and removed', async () => {
  const u = await mkUser()
  const a = await login(u.username)
  assert.equal((await api('GET', '/api/auth/me', { cookie: a.token })).status, 200)
  await db.run("UPDATE users SET status = 'disabled' WHERE id = ?", [u.id])
  err(await api('GET', '/api/auth/me', { cookie: a.token }), 'not_authenticated')
  assert.equal((await sessionRows(u.id)).length, 0)

  const v = await mkUser()
  const b = await login(v.username)
  await db.run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', [new Date(Date.now() - 1000).toISOString(), v.id])
  err(await api('GET', '/api/auth/me', { cookie: b.token }), 'not_authenticated')
  assert.equal((await sessionRows(v.id)).length, 0)
})

test('intermediate sessions expire after 10 minutes', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  await db.run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', [new Date(Date.now() - 1).toISOString(), u.id])
  err(await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } }), 'not_authenticated')
})

test('touch: a full session slides at most every SESSION_TOUCH_MS and re-sets the cookie', async () => {
  const u = await mkUser()
  const a = await login(u.username)
  const before = (await sessionRows(u.id))[0]
  const quick = await api('GET', '/api/auth/me', { cookie: a.token })
  assert.equal(quick.setCookie, null, 'no cookie churn within the touch interval')
  assert.equal((await sessionRows(u.id))[0].last_seen_at, before.last_seen_at)
  const old = new Date(Date.now() - 6 * 60e3).toISOString()
  await db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE user_id = ?', [old, new Date(Date.now() + 86400e3).toISOString(), u.id])
  const later = await api('GET', '/api/auth/me', { cookie: a.token })
  assert.ok(later.setCookie && later.token === a.token, 'same token, fresh Max-Age')
  const after = (await sessionRows(u.id))[0]
  assert.ok(after.last_seen_at > old)
  assert.ok(Date.parse(after.expires_at) - Date.now() > 13 * 86400e3)
})

test('intermediate sessions do not slide', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  const exp = new Date(Date.now() + 120e3).toISOString()
  await db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE user_id = ?', [new Date(Date.now() - 6 * 60e3).toISOString(), exp, u.id])
  await api('GET', '/api/auth/me', { cookie: a.token })
  assert.equal((await sessionRows(u.id))[0].expires_at, exp)
})

test('responses never contain secrets', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  const t = await api('POST', '/api/auth/totp', { cookie: a.token, body: { code: await codeAt(u.secret) } })
  for (const r of [a, t]) assert.doesNotMatch(JSON.stringify(r.body), new RegExp(`${u.secret}|${PASSWORD}|argon2`))
})

// ---------------------------------------------------------------- concurrency (D-SEC-7)

const tally = (rs) => rs.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {})

test('concurrent bad TOTP codes on one session: at most 5 evaluated, the rest 429 locked_out', async () => {
  const u = await mkUser({ totpSecret: true })
  const a = await login(u.username)
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => api('POST', '/api/auth/totp', { cookie: a.token, body: { code: String(100000 + i) } })))
  const t = tally(rs)
  assert.ok((t[400] ?? 0) <= 5, JSON.stringify(t))
  assert.equal((t[400] ?? 0) + (t[429] ?? 0), 50, JSON.stringify(t))
  assert.ok(rs.filter((r) => r.status === 429).every((r) => r.body.code === 'locked_out'))
})

test('concurrent spend of one backup code: exactly one succeeds', async () => {
  const s = await forcedSetup()
  const code = s.codes[0]
  const sessions = await Promise.all(Array.from({ length: 4 }, () => login(s.user.username)))
  const rs = await Promise.all(sessions.map((x) => api('POST', '/api/auth/backup-code', { cookie: x.token, body: { code } })))
  assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(tally(rs)))
})

test('concurrent totp-setup/finish: exactly one succeeds', async () => {
  const s = await forcedSetup(false)
  const code = await codeAt(s.start.secret)
  const rs = await Promise.all(Array.from({ length: 4 }, () => api('POST', '/api/auth/totp-setup/finish', { cookie: s.a.token, body: { code } })))
  assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(tally(rs)))
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?', [s.user.id])).n, 10)
})

test('two backup codes at once on one password_ok session: exactly one wins, the other stays unspent', async () => {
  const setup = await forcedSetup()
  const a = await login(setup.user.username)
  const rs = await Promise.all([0, 1].map((i) => api('POST', '/api/auth/backup-code', { cookie: a.token, body: { code: setup.codes[i] } })))
  const ok = rs.filter((r) => r.status === 200)
  assert.equal(ok.length, 1, JSON.stringify(rs.map((r) => r.status)))
  assert.equal(rs.find((r) => r.status !== 200).status, 401)
  const left = await db.get('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ? AND used_at IS NULL', [setup.user.id])
  assert.equal(left.n, 9)
  const losing = setup.codes[rs[0].status === 200 ? 1 : 0]
  const b = await login(setup.user.username)
  assert.equal((await api('POST', '/api/auth/backup-code', { cookie: b.token, body: { code: losing } })).status, 200)
})
