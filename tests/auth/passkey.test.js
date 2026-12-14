// Passkey sign-in (F2): POST /api/auth/options/passkey, POST /api/auth/passkey.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { addPasskey, api, audits, authenticator, db, limits, login, mkUser, sessionRows } from './helpers.js'
import { ERRORS } from '../../lib/errors.js'

beforeEach(() => limits.clearLoginLimits())

async function setup(o = {}) {
  const user = await mkUser(o)
  const auth = authenticator()
  await addPasskey(user.id, auth)
  const handle = (await db.get('SELECT webauthn_user_handle AS h FROM users WHERE id = ?', [user.id])).h
  return { user, auth, handle }
}
const getOptions = async (ip) => (await api('POST', '/api/auth/options/passkey', { ip })).body.options
const err = (r, code) => {
  assert.equal(r.status, ERRORS[code].status, JSON.stringify(r.body))
  assert.equal(r.body.code, code)
}

test('options: discoverable (no allowCredentials), challenge stored once with a TTL', async () => {
  const r = await api('POST', '/api/auth/options/passkey')
  assert.equal(r.status, 200)
  const o = r.body.options
  assert.equal(o.rpId, 'localhost')
  assert.ok(!o.allowCredentials || o.allowCredentials.length === 0)
  assert.equal(o.userVerification, 'required')
  const row = await db.get("SELECT * FROM auth_challenges WHERE id = ? AND kind = 'webauthn_auth'", [o.challenge])
  assert.equal(row.value, o.challenge)
  assert.equal(row.user_id, null)
  const ttl = Date.parse(row.expires_at) - Date.now()
  assert.ok(ttl > 4 * 60e3 && ttl <= 5 * 60e3)
})

test('passkey sign-in: full session, amr hwk+user, skips TOTP, counter updated, audited', async () => {
  const { user, auth, handle } = await setup({ totpSecret: true })
  const o = await getOptions()
  const r = await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 7, handle) } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(r.body, { stage: 'full' })
  assert.ok(r.token)
  const me = await api('GET', '/api/auth/me', { cookie: r.token })
  assert.deepEqual(me.body.amr, ['hwk', 'user'])
  assert.equal(me.body.user.hasPasskey, true)
  assert.equal(me.body.user.showPasskeyNudge, false)
  const pk = await db.get('SELECT counter, last_used_at FROM passkeys WHERE user_id = ?', [user.id])
  assert.equal(pk.counter, 7)
  assert.ok(pk.last_used_at)
  assert.equal((await audits('login.passkey')).filter((a) => a.actor_id === user.id).length, 1)
  assert.ok((await audits('login.success')).some((a) => a.actor_id === user.id))
})

test('passkey counts as two-factor: a role needing 2FA goes straight to full', async () => {
  const { auth, handle } = await setup({ roles: [['direktori', 'pemilik']] })
  const o = await getOptions()
  const r = await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle) } })
  assert.deepEqual(r.body, { stage: 'full' })
})

test('passkey with a temporary password still forces the password change', async () => {
  const { user, auth, handle } = await setup({ mustChange: true })
  const o = await getOptions()
  const r = await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle) } })
  assert.deepEqual(r.body, { stage: 'needs_password_change' })
  const p = await api('POST', '/api/auth/password-change', { cookie: r.token, body: { newPassword: 'Kata-Baharu-456' } })
  assert.deepEqual(p.body, { stage: 'full' })
  assert.deepEqual((await api('GET', '/api/auth/me', { cookie: p.token })).body.amr, ['hwk', 'user'])
  assert.equal((await sessionRows(user.id)).length, 1)
})

test('a challenge is single use: replaying the same assertion fails', async () => {
  const { auth, handle } = await setup()
  const o = await getOptions()
  const resp = auth.get(o.challenge, 3, handle)
  assert.equal((await api('POST', '/api/auth/passkey', { body: { response: resp } })).status, 200)
  err(await api('POST', '/api/auth/passkey', { body: { response: resp } }), 'passkey_failed')
})

test('a failed attempt also burns the challenge', async () => {
  const { auth, handle } = await setup()
  const o = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle, 'https://evil.example') } }), 'passkey_failed')
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle) } }), 'passkey_failed')
  assert.ok((await audits('login.failed')).some((a) => /passkey/.test(a.detail)))
})

test('expired challenge, unknown challenge and unknown credential are passkey_failed', async () => {
  const { auth, handle } = await setup()
  const o = await getOptions()
  await db.run('UPDATE auth_challenges SET expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), o.challenge])
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle) } }), 'passkey_failed')
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get('bm90LXN0b3JlZA', 1, handle) } }), 'passkey_failed')
  const stranger = authenticator()
  const o2 = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: stranger.get(o2.challenge, 1, handle) } }), 'passkey_failed')
})

test('userHandle of another account is refused', async () => {
  const { auth } = await setup()
  const other = await setup()
  const o = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, other.handle) } }), 'passkey_failed')
})

test('disabled account cannot sign in with a passkey', async () => {
  const { user, auth, handle } = await setup({ status: 'disabled' })
  const o = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, handle) } }), 'passkey_failed')
  assert.equal((await sessionRows(user.id)).length, 0)
})

test('malformed body is 422', async () => {
  assert.equal((await api('POST', '/api/auth/passkey', { body: { response: 'x' } })).status, 422)
  assert.equal((await api('POST', '/api/auth/passkey', { body: {} })).status, 422)
})

test('IP lockout: 20 failures lock passkey options and sign-in (429 locked_out)', async () => {
  for (let i = 0; i < 20; i++) await api('POST', '/api/auth/passkey', { ip: '10.9.9.9', body: { response: { id: 'x', response: { clientDataJSON: 'e30' } } } })
  err(await api('POST', '/api/auth/options/passkey', { ip: '10.9.9.9' }), 'locked_out')
  err(await api('POST', '/api/auth/passkey', { ip: '10.9.9.9', body: { response: { id: 'x', response: { clientDataJSON: 'e30' } } } }), 'locked_out')
  assert.equal((await api('POST', '/api/auth/options/passkey', { ip: '10.9.9.8' })).status, 200)
  assert.ok((await audits('login.locked')).length >= 1)
})

test('password login is also locked per IP after passkey failures share the bucket', async () => {
  const u = await mkUser()
  for (let i = 0; i < 20; i++) await api('POST', '/api/auth/passkey', { ip: '10.9.8.7', body: { response: { id: 'x', response: { clientDataJSON: 'e30' } } } })
  err(await login(u.username, undefined, { ip: '10.9.8.7' }), 'locked_out')
})

test('assertion without userHandle is refused', async () => {
  const { auth } = await setup()
  const o = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o.challenge, 1, undefined) } }), 'passkey_failed')
})

test('counter regression is refused at the route and the stored counter is unchanged', async () => {
  const { user, auth, handle } = await setup()
  const o1 = await getOptions()
  assert.equal((await api('POST', '/api/auth/passkey', { body: { response: auth.get(o1.challenge, 9, handle) } })).status, 200)
  const o2 = await getOptions()
  err(await api('POST', '/api/auth/passkey', { body: { response: auth.get(o2.challenge, 3, handle) } }), 'passkey_failed')
  assert.equal((await db.get('SELECT counter FROM passkeys WHERE user_id = ?', [user.id])).counter, 9)
})

test('options are rate-capped per IP (bounds auth_challenges growth)', async () => {
  const rs = []
  for (let i = 0; i < 121; i++) rs.push((await api('POST', '/api/auth/options/passkey', { ip: '10.4.4.4' })).status)
  assert.equal(rs.filter((s) => s === 200).length, 120)
  assert.equal(rs[120], 429)
  assert.equal((await api('POST', '/api/auth/options/passkey', { ip: '10.4.4.5' })).status, 200)
})
