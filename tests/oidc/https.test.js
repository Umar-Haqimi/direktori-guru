// Trap 15: behind a TLS-terminating proxy Node sees http, but with an https ISSUER every URL the provider prints is https.
import './https-env.js'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { BASE, Browser, ISSUER, db, mkUser, oc, oidcError, stop, userinfo } from './helpers.js'

after(stop)

test('ISSUER is https for this file', () => {
  assert.match(ISSUER, /^https:\/\//)
})

test('discovery shows only https URLs, whatever the Host / X-Forwarded-* the proxy sent', async () => {
  for (const headers of [{}, { 'x-forwarded-proto': 'http' }, { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' }, { host: 'evil.example' }]) {
    const text = await (await fetch(`${BASE}/.well-known/openid-configuration`, { headers })).text()
    assert.equal((text.match(/http:\/\//g) ?? []).length, 0, JSON.stringify(headers))
    assert.ok(!text.includes('evil.example'))
    const d = JSON.parse(text)
    assert.equal(d.issuer, ISSUER)
    for (const k of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri', 'end_session_endpoint', 'revocation_endpoint']) {
      assert.ok(d[k].startsWith(`${ISSUER}/oidc/`), `${k}: ${d[k]}`)
    }
  }
})

test('the whole flow works with an https issuer; the interaction redirect and cookies stay on the issuer', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const a = await b.fetch(`${ISSUER}/oidc/auth?client_id=kawalan-kelas`)
  assert.equal(a.status, 400) // missing params: an error page, not a crash
  const r = await b.appLogin('kawalan-kelas', { user: { username: u.username, password: u.password } })
  assert.ok(r.tokens)
  assert.equal(r.claims.iss, ISSUER)
  assert.equal(r.claims.role, 'guru')
  assert.equal((await userinfo(r.tokens.access_token)).status, 200)
  const t = await oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)
  assert.ok(t.access_token)
  // provider cookies are Secure when the public scheme is https
  const res = await b.fetch((await (await import('./helpers.js')).authUrl('kawalan-kelas')).url.href)
  assert.match(res.headers.get('set-cookie') ?? '', /secure/i)
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, 'garbage')), 'invalid_grant')
  void db
})
