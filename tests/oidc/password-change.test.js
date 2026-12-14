// POST /api/me/password also ends every app grant / refresh token (D-OIDC-15) and keeps this device signed in.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, mkUser, oc, oidcError, PASSWORD, api, sessionRows, stop } from './helpers.js'

after(stop)

test('own password change: app refresh tokens die, other sessions die, current directory session survives', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const kk = await b.appLogin('kawalan-kelas', { user: { username: u.username, password: u.password } })
  assert.ok(kk.tokens.refresh_token)
  const other = await new Browser().signIn(u.username)
  assert.equal(other.status, 200)
  assert.equal((await sessionRows(u.id)).length, 2)
  const { createdAt } = (await sessionRows(u.id)).map((r) => ({ createdAt: r.created_at, id: r.id })).sort((a, c) => a.createdAt.localeCompare(c.createdAt))[0]

  const r = await api('POST', '/api/me/password', { cookie: b.token, body: { currentPassword: PASSWORD, newPassword: 'Kata-Baharu-456' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))

  assert.equal(await oidcError(oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)), 'invalid_grant')
  const rows = await sessionRows(u.id)
  assert.equal(rows.length, 1, 'only the current device remains')
  assert.ok(rows[0].created_at <= createdAt, 'sign-in time carried over')
  const me = await api('GET', '/api/auth/me', { cookie: r.token })
  assert.equal(me.status, 200)
  assert.equal(me.body.stage, 'full')
})
