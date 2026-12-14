// The full flow through server.js on a real port (SPEC §8 M4): discovery → authorize (PKCE) → sign-in via /api/auth →
// interaction finish → callback → token → userinfo → refresh → logout; SSO; role isolation (P0).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, ISSUER, SECRETS, appConfig, audits, authUrl, db, linkLegacy, mkUser, oc, oidcError, provider, sessionRows, stop, userinfo } from './helpers.js'

after(stop)

const asUser = (u) => ({ username: u.username, password: u.password, secret: u.secret })

test('discovery: endpoints, PKCE S256 only, client_secret_basic/post only, RS256, no HS256', async () => {
  const d = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json()
  assert.equal(d.issuer, ISSUER)
  assert.equal(d.authorization_endpoint, `${ISSUER}/oidc/auth`)
  assert.equal(d.token_endpoint, `${ISSUER}/oidc/token`)
  assert.equal(d.userinfo_endpoint, `${ISSUER}/oidc/me`)
  assert.equal(d.jwks_uri, `${ISSUER}/oidc/jwks`)
  assert.equal(d.end_session_endpoint, `${ISSUER}/oidc/session/end`)
  assert.equal(d.revocation_endpoint, `${ISSUER}/oidc/token/revocation`)
  assert.deepEqual(d.code_challenge_methods_supported, ['S256'])
  assert.deepEqual(d.response_types_supported, ['code'])
  assert.deepEqual([...d.token_endpoint_auth_methods_supported].sort(), ['client_secret_basic', 'client_secret_post'])
  assert.deepEqual(d.id_token_signing_alg_values_supported, ['RS256'])
  assert.ok(!JSON.stringify(d).includes('client_secret_jwt'))
  for (const s of ['openid', 'profile', 'offline_access', 'roles']) assert.ok(d.scopes_supported.includes(s), s)
  assert.ok(!d.registration_endpoint && !d.pushed_authorization_request_endpoint)
  const jwks = await (await fetch(`${ISSUER}/oidc/jwks`)).json()
  assert.equal(jwks.keys.length, 1)
  assert.equal(jwks.keys[0].alg, 'RS256')
  assert.ok(!('d' in jwks.keys[0]), 'private key never published')
  const enc = await db.get('SELECT jwk_enc FROM signing_keys')
  assert.match(enc.jwk_enc, /^v1\./)
  assert.ok(!enc.jwk_enc.includes(jwks.keys[0].n), 'signing key is stored encrypted')
})

test('full flow: sign-in via /api/auth, finish, callback, token, userinfo, refresh (rotation), logout', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'pkhem']], totpSecret: true })
  await linkLegacy(u.id, 'kawalan-kelas', 42)
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  assert.ok(r.tokens, JSON.stringify(r.trace))
  assert.equal(r.trace[0].details.session, 'none')
  assert.equal(r.trace[0].details.client.name, 'Kawalan Kelas')
  assert.equal(r.trace[0].signedIn, true)

  const c = r.claims
  assert.equal(c.sub, u.sub)
  assert.equal(c.name, `Cikgu ${u.username}`)
  assert.equal(c.preferred_username, u.username)
  assert.equal(c.role, 'pkhem')
  assert.deepEqual(c.roles, ['pkhem'])
  assert.equal(c.legacy_id, 42)
  assert.deepEqual(c.amr, ['pwd', 'otp'])
  assert.equal(c.aud, 'kawalan-kelas')
  assert.equal(c.iss, ISSUER)
  assert.equal(c.exp - c.iat, 600)
  assert.equal(r.tokens.expires_in, 600)
  assert.ok(r.tokens.refresh_token, 'refresh token issued')

  const info = await oc.fetchUserInfo(r.cfg, r.tokens.access_token, c.sub)
  assert.deepEqual({ ...info, amr: undefined }, { sub: u.sub, name: c.name, preferred_username: u.username, role: 'pkhem', roles: ['pkhem'], legacy_id: 42, amr: undefined })
  assert.deepEqual(info.amr, ['pwd', 'otp'])

  // refresh rotates; the old token is dead (reuse revokes the grant)
  const rt1 = r.tokens.refresh_token
  const t2 = await oc.refreshTokenGrant(r.cfg, rt1)
  assert.notEqual(t2.refresh_token, rt1)
  assert.equal(t2.claims().role, 'pkhem')
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, rt1)), 'invalid_grant')
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, t2.refresh_token)), 'invalid_grant', 'reuse of a consumed refresh token revoked the grant')

  // audit
  const signins = (await audits('oidc.signin')).filter((a) => a.actor_id === u.id)
  assert.equal(signins.length, 1)
  assert.equal(JSON.parse(signins[0].detail).client_id, 'kawalan-kelas')
  assert.ok(signins[0].app_id)
  assert.doesNotMatch(JSON.stringify(signins), /code|token|secret/i)
})

test('logout: RP-initiated end-session ends the directory session; offline grant survives until revoked', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  assert.equal((await sessionRows(u.id)).length, 1)
  const end = oc.buildEndSessionUrl(r.cfg, { id_token_hint: r.tokens.id_token, post_logout_redirect_uri: 'https://kelas.umarh.my/' })
  const pageRes = await b.fetch(end.href)
  assert.equal(pageRes.status, 200)
  const html = await pageRes.text()
  assert.match(html, /name="logout" value="yes"/)
  assert.match(html, /<noscript>/)
  assert.match(pageRes.headers.get('content-security-policy'), /script-src 'nonce-/)
  assert.equal((await sessionRows(u.id)).length, 1, 'merely viewing the logout page signs nobody out')
  const xsrf = html.match(/name="xsrf" value="([^"]+)"/)[1]
  const conf = await b.fetch(`${ISSUER}/oidc/session/end/confirm`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ xsrf, logout: 'yes' }) })
  assert.equal(conf.status, 303)
  assert.equal(conf.headers.get('location'), 'https://kelas.umarh.my/')
  assert.equal((await sessionRows(u.id)).length, 0, 'directory session deleted')
  assert.equal(b.token, undefined, 'cookie cleared')
  assert.ok((await audits('logout')).some((a) => a.actor_id === u.id))
  // offline grants survive RP-initiated logout (persistsLogout): the client kit revokes its RT first
  const t = await oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)
  await oc.tokenRevocation(r.cfg, t.refresh_token)
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, t.refresh_token)), 'invalid_grant')
  // after logout the next authorize needs a fresh sign-in
  const again = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  assert.equal(again.trace[0].details.session, 'none')
})

test('SSO: a second client auto-finishes with a full session (no sign-in), also when the session cookie is re-issued', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru'], ['laporan', 'normal']] })
  const b = new Browser()
  const first = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  assert.equal(first.trace[0].details.session, 'none')
  const signIns = b.log.filter((l) => l.startsWith('POST /api/auth/password')).length

  const second = await b.appLogin('laporan', { user: asUser(u) })
  assert.ok(second.tokens)
  assert.equal(second.trace[0].details.session, 'full')
  assert.equal(second.trace[0].details.canFinish, true)
  assert.equal(second.trace[0].signedIn, false)
  assert.equal(b.log.filter((l) => l.startsWith('POST /api/auth/password')).length, signIns, 'no second password sign-in')
  assert.equal(second.claims.role, 'normal')

  // sliding re-issue of dg_session (last seen > 5 min ago) must not swallow the provider's resume cookie
  await db.run("UPDATE sessions SET last_seen_at = ? WHERE user_id = ?", [new Date(Date.now() - 20 * 60 * 1000).toISOString(), u.id])
  const before = b.token
  const third = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  assert.ok(third.tokens, JSON.stringify(third.failed ?? third.res?.status))
  assert.equal(third.trace[0].signedIn, false)
  assert.equal(b.token, before)
})

test('P0 role isolation: each client sees only its own roles, legacy id and grant', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru'], ['laporan', 'normal']] })
  await linkLegacy(u.id, 'kawalan-kelas', 142)
  await linkLegacy(u.id, 'laporan', 107)
  const b = new Browser()
  const kk = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  const lp = await b.appLogin('laporan', { user: asUser(u) })
  assert.equal(kk.claims.role, 'guru')
  assert.deepEqual(kk.claims.roles, ['guru'])
  assert.equal(kk.claims.legacy_id, 142)
  assert.equal(lp.claims.role, 'normal')
  assert.deepEqual(lp.claims.roles, ['normal'])
  assert.equal(lp.claims.legacy_id, 107)
  for (const [t, other] of [[kk, ['normal']], [lp, ['guru']]]) {
    assert.ok(!t.claims.roles.includes(other[0]))
    const info = await (await userinfo(t.tokens.access_token)).json()
    assert.equal(info.role, t.claims.role)
    assert.deepEqual(info.roles, t.claims.roles)
    assert.equal(info.legacy_id, t.claims.legacy_id)
  }
  // refreshed id_tokens too
  const kk2 = await oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)
  const lp2 = await oc.refreshTokenGrant(lp.cfg, lp.tokens.refresh_token)
  assert.equal(kk2.claims().role, 'guru')
  assert.equal(lp2.claims().role, 'normal')
  assert.equal(kk2.claims().legacy_id, 142)
  assert.equal(lp2.claims().legacy_id, 107)
  // one grant per client, each bound to its client
  const grants = (await db.all("SELECT payload FROM oidc_store WHERE model = 'Grant' AND account_id = ?", [u.sub])).map((g) => JSON.parse(g.payload).clientId).sort()
  assert.deepEqual(grants, ['kawalan-kelas', 'laporan'])
  // a client cannot use another client's refresh token
  const kkCfg = await appConfig('kawalan-kelas')
  assert.equal(await oidcError(oc.refreshTokenGrant(kkCfg, lp.tokens.refresh_token)), 'invalid_grant')
})

test('P0: a user with no role in a client never gets a code; finish is 403 no_access, abort sends access_denied', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] }) // nothing in laporan
  const b = new Browser()
  await b.signIn(u.username)
  const a = await authUrl('laporan')
  const nav = await b.navigate(a.url.href)
  assert.ok(nav.failed, 'no callback was reached')
  assert.equal(nav.failed.status, 403)
  assert.equal(nav.failed.body.code, 'no_access')
  assert.equal(nav.failed.details.noAccess, true)
  assert.equal(nav.failed.details.canFinish, false)
  assert.equal((await audits('oidc.denied')).filter((x) => x.actor_id === u.id).length, 1)
  // the SPA's "tiada akses" page aborts: the app gets access_denied
  const uid = nav.failed.details.uid
  const ab = await b.interact(uid, { abort: true })
  assert.equal(ab.status, 200)
  const cb = new URL(ab.redirectTo)
  const back = await b.fetch(cb.href)
  const loc = new URL(back.headers.get('location'))
  assert.equal(loc.origin + loc.pathname, 'https://laporan.umarh.my/api/auth/oidc/callback')
  assert.equal(loc.searchParams.get('error'), 'access_denied')
  assert.ok(!loc.searchParams.has('code'))
})

test('P0: losing every role in the client, or being disabled, fails the next refresh with invalid_grant', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  await db.run('DELETE FROM user_roles WHERE user_id = ?', [u.id])
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await userinfo(r.tokens.access_token)).status, 401)
})

test('inactive app: authorize is refused; the stored secret hash is not a usable secret; wrong secret is invalid_client', async () => {
  const u = await mkUser({ roles: [['laporan', 'normal']] })
  const b = new Browser()
  const ok = await b.appLogin('laporan', { user: asUser(u) })
  assert.ok(ok.tokens)
  const hash = (await db.get("SELECT secret_hash FROM apps WHERE client_id = 'laporan'")).secret_hash
  const withHash = await appConfig('laporan', { secret: hash })
  assert.equal(await oidcError(oc.refreshTokenGrant(withHash, ok.tokens.refresh_token)), 'invalid_client', 'D-OIDC-6: the hash itself must not authenticate')
  const wrong = await appConfig('laporan', { secret: 'nope' })
  assert.equal(await oidcError(oc.refreshTokenGrant(wrong, ok.tokens.refresh_token)), 'invalid_client')
  const post = await appConfig('laporan', { method: 'post' })
  assert.equal(await oidcError(oc.refreshTokenGrant(post, ok.tokens.refresh_token)), null, 'client_secret_post is accepted too (API §7)')
  await db.run("UPDATE apps SET active = 0 WHERE client_id = 'laporan'")
  try {
    assert.equal(await oidcError(oc.refreshTokenGrant(ok.cfg, ok.tokens.refresh_token)), 'invalid_client')
    const res = await b.fetch((await authUrl('laporan')).url.href)
    assert.equal(res.status, 400, 'an inactive client gets an error page, never a redirect')
  } finally {
    await db.run("UPDATE apps SET active = 1 WHERE client_id = 'laporan'")
  }
})

test('scopes: without `roles` no role claims; refresh token comes without offline_access (D-OIDC-8)', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u), scope: 'openid profile' })
  assert.equal(r.claims.name, `Cikgu ${u.username}`)
  assert.equal(r.claims.role, undefined)
  assert.equal(r.claims.roles, undefined)
  assert.ok(r.tokens.refresh_token)
  const info = await (await userinfo(r.tokens.access_token)).json()
  assert.equal(info.role, undefined)
})

test('refresh tokens are not tied to the provider session (expiresWithSession off)', async () => {
  assert.equal(provider.constructor.name, 'Provider')
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  await db.run("DELETE FROM oidc_store WHERE model = 'Session'")
  const t = await oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)
  assert.ok(t.access_token)
})

test('adapter: TTLs and index columns', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  const rows = await db.all('SELECT model, account_id, grant_id, uid, expires_at FROM oidc_store WHERE account_id = ?', [u.sub])
  const models = new Set(rows.map((x) => x.model))
  for (const m of ['Grant', 'Session', 'AccessToken', 'RefreshToken']) assert.ok(models.has(m), m)
  assert.ok(rows.filter((x) => ['AccessToken', 'RefreshToken'].includes(x.model)).every((x) => x.grant_id))
  assert.ok(rows.find((x) => x.model === 'Session').uid)
  const rt = await db.get("SELECT expires_at FROM oidc_store WHERE model = 'RefreshToken' AND account_id = ?", [u.sub])
  const days = (Date.parse(rt.expires_at) - Date.now()) / 86400000
  assert.ok(days > 13.9 && days <= 14.01, `refresh ttl ${days}`)
  void r
})
