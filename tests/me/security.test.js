// /api/me — Keselamatan akaun (docs/API.md §4).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { addPasskey, api, audits, authenticator, codeAt, db, limits, login, mkUser, PASSWORD, roleQ, sessionRows, signedIn, userRow } from '../auth/helpers.js'
import { webauthn } from '../../lib/webauthn.js'
import { hashBackupCode } from '../../queries/credentials.js'
import { ERRORS } from '../../lib/errors.js'

beforeEach(() => limits.clearLoginLimits())

const err = (r, code) => {
  assert.equal(r.status, ERRORS[code]?.status ?? 409, JSON.stringify(r.body))
  assert.equal(r.body.code, code)
}
/** Signed in at full stage, then TOTP switched on directly (a TOTP user's own sign-in would stop at password_ok). */
const signedInWithTotp = async () => {
  const s = await signedIn()
  await db.run('UPDATE users SET totp_enabled = 1, totp_secret_enc = ? WHERE id = ?', ['enc', s.user.id])
  return s
}
const grant = async (userId, clientId, key) => {
  const role = await roleQ.findAppRole(db, clientId, key)
  await roleQ.setDirectRole(db, { userId, appId: role.appId, roleId: role.id })
}
const reg = (challenge, id = crypto.randomBytes(12).toString('base64url')) => ({
  id,
  rawId: id,
  type: 'public-key',
  response: { clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge })).toString('base64url') },
})
/** Stub the registration ceremony: succeeds for any response whose challenge matches expectedChallenge. */
const stubRegistration = () => {
  const orig = webauthn.verifyRegistration
  webauthn.verifyRegistration = async ({ response, expectedChallenge }) => {
    const got = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url')).challenge
    if (got !== expectedChallenge) throw new Error('bad challenge')
    return { credentialId: response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] }
  }
  return () => (webauthn.verifyRegistration = orig)
}

test('every route needs a full session', async () => {
  for (const [m, p] of [['GET', '/api/me/security'], ['POST', '/api/me/password'], ['POST', '/api/me/passkeys/options'], ['POST', '/api/me/totp/setup'], ['GET', '/api/me/sessions'], ['POST', '/api/me/sessions/end-others'], ['POST', '/api/me/passkey-nudge/dismiss']]) {
    err(await api(m, p, m === 'GET' ? {} : { body: {} }), 'not_authenticated')
  }
  const u = await mkUser({ totpSecret: true })
  const r = await login(u.username) // password_ok only
  err(await api('GET', '/api/me/security', { cookie: r.token }), 'wrong_stage')
})

test('GET /security shape', async () => {
  const { user, token } = await signedIn()
  const auth = authenticator()
  await addPasskey(user.id, auth)
  const r = await api('GET', '/api/me/security', { cookie: token })
  assert.equal(r.status, 200)
  assert.equal(r.body.totpEnabled, false)
  assert.equal(r.body.backupCodesRemaining, 0)
  assert.equal(r.body.requires2fa, false)
  assert.equal(r.body.canDisableTotp, true)
  assert.ok(r.body.passwordChangedAt)
  assert.equal(r.body.passkeys.length, 1)
  assert.deepEqual(Object.keys(r.body.passkeys[0]).sort(), ['createdAt', 'deviceName', 'id', 'lastUsedAt'])
  assert.equal(JSON.stringify(r.body).includes(auth.credId), false)
})

test('password change: checks, rotates the session, ends others, audits', async () => {
  const { user, token } = await signedIn()
  const other = await login(user.username)
  const NEW = 'Kata-Baharu-456'
  err(await api('POST', '/api/me/password', { cookie: token, body: { currentPassword: 'salah-salah', newPassword: NEW } }), 'bad_password')
  err(await api('POST', '/api/me/password', { cookie: token, body: { currentPassword: PASSWORD, newPassword: 'pendek' } }), 'weak_password')
  err(await api('POST', '/api/me/password', { cookie: token, body: { currentPassword: PASSWORD, newPassword: PASSWORD } }), 'same_password')
  assert.equal((await api('POST', '/api/me/password', { cookie: token, body: { currentPassword: PASSWORD } })).status, 422)
  assert.equal((await audits('password.changed')).filter((a) => a.actor_id === user.id).length, 0)

  const r = await api('POST', '/api/me/password', { cookie: token, body: { currentPassword: PASSWORD, newPassword: NEW } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { ok: true })
  assert.ok(r.token && r.token !== token, 'cookie rotated')
  assert.equal((await api('GET', '/api/auth/me', { cookie: token })).status, 401) // old token dead
  assert.equal((await api('GET', '/api/auth/me', { cookie: other.token })).status, 401) // other session ended
  const me = await api('GET', '/api/auth/me', { cookie: r.token })
  assert.equal(me.body.stage, 'full')
  assert.equal((await sessionRows(user.id)).length, 1)
  assert.equal((await audits('password.changed')).filter((a) => a.actor_id === user.id).length, 1)
  assert.equal((await login(user.username, NEW)).status, 200)
  assert.equal((await login(user.username, PASSWORD)).status, 401)
})

test('passkey registration: options exclude existing credentials, challenge stored with TTL, add + audit', async () => {
  const { user, token } = await signedIn()
  const existing = authenticator()
  await addPasskey(user.id, existing)
  const o = await api('POST', '/api/me/passkeys/options', { cookie: token })
  assert.equal(o.status, 200)
  const opts = o.body.options
  assert.deepEqual(opts.excludeCredentials.map((c) => c.id), [existing.credId])
  assert.equal(opts.rp.id, 'localhost')
  const row = await db.get("SELECT * FROM auth_challenges WHERE id = ? AND kind = 'webauthn_reg'", [opts.challenge])
  assert.equal(row.user_id, user.id)
  const ttl = Date.parse(row.expires_at) - Date.now()
  assert.ok(ttl > 4 * 60e3 && ttl <= 5 * 60e3)

  const restore = stubRegistration()
  try {
    const r = await api('POST', '/api/me/passkeys', { cookie: token, body: { response: reg(opts.challenge), deviceName: '  Telefon saya ' } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.deviceName, 'Telefon saya')
    assert.ok(r.body.id && r.body.createdAt)
    assert.equal(r.body.lastUsedAt, null)
    assert.equal((await audits('passkey.added')).filter((a) => a.actor_id === user.id).length, 1)
    // single use: replaying the same challenge fails
    err(await api('POST', '/api/me/passkeys', { cookie: token, body: { response: reg(opts.challenge) } }), 'passkey_failed')
    assert.ok(!(await db.get('SELECT id FROM auth_challenges WHERE id = ?', [opts.challenge])))
    // default device name from the user agent
    const o2 = (await api('POST', '/api/me/passkeys/options', { cookie: token })).body.options
    const r2 = await api('POST', '/api/me/passkeys', { cookie: token, body: { response: reg(o2.challenge) } })
    assert.equal(r2.body.deviceName, 'Chrome di Android')
  } finally {
    restore()
  }
})

test('passkey registration: unknown, expired, foreign or failing challenges are refused', async () => {
  const a = await signedIn()
  const b = await signedIn()
  const restore = stubRegistration()
  try {
    err(await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg('nope') } }), 'passkey_failed')
    // a challenge issued to another user cannot be used
    const ob = (await api('POST', '/api/me/passkeys/options', { cookie: b.token })).body.options
    err(await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg(ob.challenge) } }), 'passkey_failed')
    // expired
    const oa = (await api('POST', '/api/me/passkeys/options', { cookie: a.token })).body.options
    await db.run('UPDATE auth_challenges SET expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), oa.challenge])
    err(await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg(oa.challenge) } }), 'passkey_failed')
    // verification failure still burns the challenge
    const oa2 = (await api('POST', '/api/me/passkeys/options', { cookie: a.token })).body.options
    err(await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg('other-challenge') } }), 'passkey_failed')
    assert.ok(await db.get('SELECT id FROM auth_challenges WHERE id = ?', [oa2.challenge]))
    // duplicate credential id
    const first = await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg(oa2.challenge, 'dup-cred') } })
    assert.equal(first.status, 201)
    const oa3 = (await api('POST', '/api/me/passkeys/options', { cookie: a.token })).body.options
    err(await api('POST', '/api/me/passkeys', { cookie: a.token, body: { response: reg(oa3.challenge, 'dup-cred') } }), 'passkey_failed')
  } finally {
    restore()
  }
})

test('passkey rename and remove: owner only (IDOR), 404 otherwise', async () => {
  const a = await signedIn()
  const b = await signedIn()
  await addPasskey(a.user.id, authenticator())
  await addPasskey(b.user.id, authenticator())
  const aId = (await api('GET', '/api/me/security', { cookie: a.token })).body.passkeys[0].id
  const bId = (await api('GET', '/api/me/security', { cookie: b.token })).body.passkeys[0].id

  err(await api('PATCH', `/api/me/passkeys/${bId}`, { cookie: a.token, body: { deviceName: 'Retas' } }), 'not_found')
  err(await api('DELETE', `/api/me/passkeys/${bId}`, { cookie: a.token }), 'not_found')
  err(await api('PATCH', '/api/me/passkeys/abc', { cookie: a.token, body: { deviceName: 'x' } }), 'not_found')
  err(await api('DELETE', '/api/me/passkeys/99999', { cookie: a.token }), 'not_found')
  assert.equal((await db.get('SELECT device_name FROM passkeys WHERE id = ?', [bId])).device_name, 'Ujian')

  const r = await api('PATCH', `/api/me/passkeys/${aId}`, { cookie: a.token, body: { deviceName: 'Kunci pejabat' } })
  assert.equal(r.status, 200)
  assert.equal(r.body.deviceName, 'Kunci pejabat')
  assert.equal((await api('PATCH', `/api/me/passkeys/${aId}`, { cookie: a.token, body: { deviceName: '   ' } })).status, 422)

  const d = await api('DELETE', `/api/me/passkeys/${aId}`, { cookie: a.token })
  assert.deepEqual(d.body, { ok: true })
  assert.ok(!(await db.get('SELECT id FROM passkeys WHERE id = ?', [aId])))
  assert.ok(await db.get('SELECT id FROM passkeys WHERE id = ?', [bId]))
  assert.equal((await audits('passkey.removed')).filter((x) => x.actor_id === a.user.id).length, 1)
})

test('removing the last passkey: 409 only when TOTP is off and a role requires 2FA', async () => {
  const { user, token } = await signedIn()
  const auth = authenticator()
  await addPasskey(user.id, auth)
  await addPasskey(user.id, authenticator())
  await grant(user.id, 'direktori', 'pemilik') // requires_2fa
  const ids = (await api('GET', '/api/me/security', { cookie: token })).body.passkeys.map((p) => p.id)
  assert.equal((await api('DELETE', `/api/me/passkeys/${ids[0]}`, { cookie: token })).status, 200) // not the last
  err(await api('DELETE', `/api/me/passkeys/${ids[1]}`, { cookie: token }), 'totp_required_by_role')
  assert.ok(await db.get('SELECT id FROM passkeys WHERE id = ?', [ids[1]]))
  // with TOTP on, the last passkey can go
  await db.run('UPDATE users SET totp_enabled = 1 WHERE id = ?', [user.id])
  assert.equal((await api('DELETE', `/api/me/passkeys/${ids[1]}`, { cookie: token })).status, 200)
  // a user without a 2FA role may remove their last passkey
  const p = await signedIn()
  await addPasskey(p.user.id, authenticator())
  const pid = (await api('GET', '/api/me/security', { cookie: p.token })).body.passkeys[0].id
  assert.equal((await api('DELETE', `/api/me/passkeys/${pid}`, { cookie: p.token })).status, 200)
})

test('TOTP enable: setup, wrong code, confirm, backup codes hashed, audit', async () => {
  const { user, token } = await signedIn()
  err(await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: '123456' } }), 'bad_totp') // no setup yet
  const s = await api('POST', '/api/me/totp/setup', { cookie: token })
  assert.equal(s.status, 200)
  assert.ok(s.body.secret && s.body.uri.startsWith('otpauth://') && s.body.qr.startsWith('data:image/png'))
  const stored = await db.get("SELECT value FROM auth_challenges WHERE kind = 'totp_setup' AND user_id = ?", [user.id])
  assert.notEqual(stored.value, s.body.secret) // encrypted at rest
  err(await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: '000000' } }), 'bad_totp')
  assert.equal((await userRow(user.id)).totp_enabled, 0)

  const r = await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: await codeAt(s.body.secret) } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.backupCodes.length, 10)
  assert.match(r.body.backupCodes[0], /^[a-z0-9]{4}-[a-z0-9]{4}$/i)
  const rows = await db.all('SELECT code_hash FROM backup_codes WHERE user_id = ?', [user.id])
  assert.equal(rows.length, 10)
  for (const c of r.body.backupCodes) assert.ok(rows.some((x) => x.code_hash === hashBackupCode(user.id, c)))
  assert.ok(!rows.some((x) => r.body.backupCodes.includes(x.code_hash)))
  assert.equal((await userRow(user.id)).totp_enabled, 1)
  assert.equal((await audits('totp.enabled')).filter((a) => a.actor_id === user.id).length, 1)
  const sec = (await api('GET', '/api/me/security', { cookie: token })).body
  assert.equal(sec.totpEnabled, true)
  assert.equal(sec.backupCodesRemaining, 10)
  // the challenge is consumed; setup is refused while TOTP is on
  err(await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: await codeAt(s.body.secret, 1) } }), 'bad_totp')
  assert.equal((await api('POST', '/api/me/totp/setup', { cookie: token })).status, 409)
})

test('TOTP disable: password required, 409 totp_required_by_role without a passkey, allowed with one', async () => {
  const { user, token } = await signedInWithTotp()
  await db.run('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)', [user.id, 'x'])
  await grant(user.id, 'direktori', 'pemilik')
  err(await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: 'salah-salah' } }), 'bad_password')
  err(await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: PASSWORD } }), 'totp_required_by_role')
  assert.equal((await userRow(user.id)).totp_enabled, 1)
  const sec = (await api('GET', '/api/me/security', { cookie: token })).body
  assert.equal(sec.requires2fa, true)
  assert.equal(sec.canDisableTotp, false)

  await addPasskey(user.id, authenticator())
  const r = await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: PASSWORD } })
  assert.deepEqual(r.body, { ok: true })
  const row = await userRow(user.id)
  assert.equal(row.totp_enabled, 0)
  assert.equal(row.totp_secret_enc, null)
  assert.equal((await db.all('SELECT id FROM backup_codes WHERE user_id = ?', [user.id])).length, 0)
  assert.equal((await audits('totp.disabled')).filter((a) => a.actor_id === user.id).length, 1)
})

test('TOTP disable without a 2FA role works', async () => {
  const { user, token } = await signedInWithTotp()
  assert.equal((await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: PASSWORD } })).status, 200)
  assert.equal((await userRow(user.id)).totp_enabled, 0)
})

test('backup codes: password required, TOTP must be on, replaces all, audited', async () => {
  const off = await signedIn()
  err(await api('POST', '/api/me/backup-codes', { cookie: off.token, body: { password: PASSWORD } }), 'totp_off')
  const { user, token } = await signedInWithTotp()
  err(await api('POST', '/api/me/backup-codes', { cookie: token, body: { password: 'salah-salah' } }), 'bad_password')
  await db.run('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)', [user.id, 'old'])
  const r = await api('POST', '/api/me/backup-codes', { cookie: token, body: { password: PASSWORD } })
  assert.equal(r.status, 200)
  assert.equal(r.body.backupCodes.length, 10)
  const rows = await db.all('SELECT code_hash FROM backup_codes WHERE user_id = ?', [user.id])
  assert.equal(rows.length, 10)
  assert.ok(!rows.some((x) => x.code_hash === 'old'))
  assert.equal((await audits('backup_codes.regenerated')).filter((a) => a.actor_id === user.id).length, 1)
})

test('wrong passwords are rate limited', async () => {
  const { token } = await signedIn()
  for (let i = 0; i < 5; i++) err(await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: 'salah-salah' } }), 'bad_password')
  err(await api('POST', '/api/me/totp/disable', { cookie: token, body: { password: PASSWORD } }), 'locked_out')
})

test('devices: list with current marker, no token leak, end one (owner only), end others keeps current', async () => {
  const { user, token } = await signedIn()
  const s2 = await login(user.username, PASSWORD, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604.1' } })
  const s3 = await login(user.username)
  const stranger = await signedIn()
  const list = await api('GET', '/api/me/sessions', { cookie: token })
  assert.equal(list.status, 200)
  assert.equal(list.body.items.length, 3)
  assert.equal(list.body.items.filter((d) => d.current).length, 1)
  const cur = list.body.items.find((d) => d.current)
  const rows = await sessionRows(user.id)
  const mine = rows.find((r) => r.id === cur.id)
  assert.ok(mine)
  assert.deepEqual(Object.keys(cur).sort(), ['createdAt', 'current', 'deviceName', 'id', 'ip', 'lastSeenAt', 'userAgent'])
  assert.equal(cur.deviceName, 'Chrome di Android')
  assert.ok(!JSON.stringify(list.body).includes(token)) // the cookie token itself is never exposed
  const iphone = list.body.items.find((d) => d.deviceName === 'Safari di iPhone')
  assert.ok(iphone)

  const strangerId = (await api('GET', '/api/me/sessions', { cookie: stranger.token })).body.items[0].id
  err(await api('DELETE', `/api/me/sessions/${strangerId}`, { cookie: token }), 'not_found')
  assert.equal((await sessionRows(stranger.user.id)).length, 1)
  err(await api('DELETE', '/api/me/sessions/does-not-exist', { cookie: token }), 'not_found')

  assert.deepEqual((await api('DELETE', `/api/me/sessions/${iphone.id}`, { cookie: token })).body, { ok: true })
  assert.equal((await api('GET', '/api/auth/me', { cookie: s2.token })).status, 401)
  assert.equal((await audits('session.ended')).filter((a) => a.actor_id === user.id).length, 1)

  const e = await api('POST', '/api/me/sessions/end-others', { cookie: token })
  assert.deepEqual(e.body, { ended: 1 })
  assert.equal((await api('GET', '/api/auth/me', { cookie: s3.token })).status, 401)
  assert.equal((await api('GET', '/api/auth/me', { cookie: token })).status, 200) // current survives
  assert.equal((await api('GET', '/api/auth/me', { cookie: stranger.token })).status, 200)
  assert.deepEqual((await api('POST', '/api/me/sessions/end-others', { cookie: token })).body, { ended: 0 })
})

test('devices: ending the current session signs this browser out', async () => {
  const { token } = await signedIn()
  const id = (await api('GET', '/api/me/sessions', { cookie: token })).body.items[0].id
  assert.equal((await api('DELETE', `/api/me/sessions/${id}`, { cookie: token })).status, 200)
  assert.equal((await api('GET', '/api/auth/me', { cookie: token })).status, 401)
})

test('passkey nudge dismiss clears the flag', async () => {
  const { user, token } = await signedIn()
  assert.equal((await api('GET', '/api/auth/me', { cookie: token })).body.user.showPasskeyNudge, true)
  const r = await api('POST', '/api/me/passkey-nudge/dismiss', { cookie: token })
  assert.deepEqual(r.body, { ok: true })
  assert.ok((await userRow(user.id)).passkey_nudge_at)
  assert.equal((await api('GET', '/api/auth/me', { cookie: token })).body.user.showPasskeyNudge, false)
})

test('state-changing requests need an allowed Origin', async () => {
  const { token } = await signedIn()
  const r = await api('POST', '/api/me/passkey-nudge/dismiss', { cookie: token, headers: { origin: 'https://evil.example' } })
  assert.equal(r.status, 403)
})

test('TOTP enable: refuses while the username is locked, without evaluating the code', async () => {
  const { user, token } = await signedIn()
  const s = await api('POST', '/api/me/totp/setup', { cookie: token })
  for (let i = 0; i < 5; i++) err(await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: '000000' } }), 'bad_totp')
  // locked now: even the right code is refused and nothing is switched on
  err(await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: await codeAt(s.body.secret) } }), 'locked_out')
  assert.equal((await userRow(user.id)).totp_enabled, 0)
  limits.clearLoginLimits()
  assert.equal((await api('POST', '/api/me/totp/enable', { cookie: token, body: { code: await codeAt(s.body.secret) } })).status, 200)
})

test('passkey registration: the challenge is burned when verification throws', async () => {
  const { token } = await signedIn()
  const o = (await api('POST', '/api/me/passkeys/options', { cookie: token })).body.options
  assert.ok(await db.get('SELECT id FROM auth_challenges WHERE id = ?', [o.challenge]))
  const orig = webauthn.verifyRegistration
  webauthn.verifyRegistration = async () => {
    throw new Error('attestation rejected')
  }
  try {
    err(await api('POST', '/api/me/passkeys', { cookie: token, body: { response: reg(o.challenge) } }), 'passkey_failed')
  } finally {
    webauthn.verifyRegistration = orig
  }
  assert.ok(!(await db.get('SELECT id FROM auth_challenges WHERE id = ?', [o.challenge])))
})
