// Review round 2: account switch must not sign the new user out, response modes, atomic upsert, forced 2FA on SSO,
// oidc.denied once per interaction, disabled users, cross-client codes.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { BASE, Browser, ISSUER, REDIRECTS, SECRETS, audits, authUrl, codeAt, db, mkUser, oc, oidcError, sessionRows, stop, userinfo } from './helpers.js'

// dynamic: db.js must load after helpers.js has set the environment
const { storeFind, storeUpsert } = await import('../../queries/oidc.js')
const roleQ = await import('../../queries/roles.js')
const { findAppRole } = roleQ

after(stop)
/** appLogin, plus the browser auto-submitting any form the provider returns (the resume step's logout form). */
async function appLoginAutoForm(b, clientId, user) {
  const a = await authUrl(clientId)
  let nav = await b.navigate(a.url.href, { user })
  for (let i = 0; i < 5 && nav.res; i++) {
    const html = await nav.res.text()
    const action = html.match(/action="([^"]+)"/)?.[1]
    assert.ok(action, `unexpected page: ${html.slice(0, 200)}`)
    const fields = Object.fromEntries([...html.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
    const post = await b.fetch(new URL(action, ISSUER).href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })
    nav = await b.navigate(new URL(post.headers.get('location'), ISSUER).href, { user })
  }
  if (!nav.callback) return { nav }
  const tokens = await oc.authorizationCodeGrant(a.cfg, nav.callback, { pkceCodeVerifier: a.verifier, expectedState: a.state, expectedNonce: a.nonce })
  return { nav, tokens, claims: tokens.claims() }
}

const asUser = (u) => ({ username: u.username, password: u.password, secret: u.secret })

test('account switch on a shared browser: B keeps the directory session, no logout audit, B gets B claims', async () => {
  const A = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const B = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  assert.ok((await b.appLogin('kawalan-kelas', { user: asUser(A) })).tokens)
  assert.equal((await b.json('POST', '/api/auth/logout')).status, 200) // directory sign-out; provider cookie survives
  assert.ok(b.jar.has('_session'), 'provider session cookie survives')
  const r = await appLoginAutoForm(b, 'kawalan-kelas', asUser(B))
  assert.ok(r.tokens, JSON.stringify(r.nav.trace))
  assert.equal(r.claims.sub, B.sub)
  assert.equal(r.claims.preferred_username, B.username)
  assert.equal((await sessionRows(B.id)).length, 1, 'B still has the directory session')
  assert.ok(b.token, 'cookie kept')
  assert.equal((await audits('logout')).filter((x) => x.actor_id === B.id).length, 0)
  const me = await (await b.json('GET', '/api/auth/me')).json()
  assert.equal(me.stage, 'full')
})

test('a genuine RP-initiated logout still ends the directory session and audits logout', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  const url = new URL(`${ISSUER}/oidc/session/end`)
  url.searchParams.set('id_token_hint', r.tokens.id_token)
  const page = await b.fetch(url.href)
  const html = await page.text()
  const fields = Object.fromEntries([...html.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
  const post = await b.fetch(new URL(html.match(/action="([^"]+)"/)[1], ISSUER).href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })
  assert.ok(post.status >= 300 && post.status < 400)
  assert.equal((await sessionRows(u.id)).length, 0)
  assert.equal((await audits('logout')).filter((x) => x.actor_id === u.id).length, 1)
})

test('a post_logout_redirect_uri on another host whose path looks like /oidc/auth/ cannot suppress the directory logout', async () => {
  const evil = 'https://app.example/oidc/auth/done'
  const row = await db.get("SELECT post_logout_redirect_uris AS p FROM apps WHERE client_id = 'kawalan-kelas'")
  await db.run("UPDATE apps SET post_logout_redirect_uris = ? WHERE client_id = 'kawalan-kelas'", [JSON.stringify([...JSON.parse(row.p || '[]'), evil])])
  try {
    const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
    const b = new Browser()
    const r = await b.appLogin('kawalan-kelas', { user: asUser(u) })
    const url = new URL(`${ISSUER}/oidc/session/end`)
    url.searchParams.set('id_token_hint', r.tokens.id_token)
    url.searchParams.set('post_logout_redirect_uri', evil)
    const html = await (await b.fetch(url.href)).text()
    const fields = Object.fromEntries([...html.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
    const post = await b.fetch(new URL(html.match(/action="([^"]+)"/)[1], ISSUER).href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })
    assert.ok(post.status >= 300 && post.status < 400)
    assert.ok(post.headers.get('location').startsWith(evil), post.headers.get('location'))
    assert.equal((await sessionRows(u.id)).length, 0)
    assert.equal((await audits('logout')).filter((x) => x.actor_id === u.id).length, 1)
  } finally {
    await db.run("UPDATE apps SET post_logout_redirect_uris = ? WHERE client_id = 'kawalan-kelas'", [row.p])
  }
})

test('response_mode form_post and fragment are refused; omitting it works', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  for (const mode of ['form_post', 'fragment']) {
    const b = new Browser()
    const a = await authUrl('kawalan-kelas', { extra: { response_mode: mode } })
    const res = await b.fetch(a.url.href)
    const loc = res.headers.get('location')
    if (res.status >= 300 && res.status < 400) {
      assert.match(loc, /^https:\/\/kelas\.umarh\.my\//, mode)
      const u = new URL(loc)
      const p = new URLSearchParams(u.hash.slice(1) || u.search)
      assert.equal(p.get('error'), 'invalid_request', mode)
      assert.ok(!p.has('code'))
    } else {
      assert.ok(res.status >= 400, `${mode}: ${res.status}`)
      const text = await res.text()
      assert.ok(!text.includes('code='))
      assert.ok(!text.includes('name="code"'))
    }
  }
  const ok = await new Browser().appLogin('kawalan-kelas', { user: asUser(u) })
  assert.ok(ok.tokens)
})

test('storeUpsert: 5 parallel upserts of the same key do not error and leave one row', async () => {
  const id = `race-${Date.now()}`
  await Promise.all(Array.from({ length: 5 }, (_, i) => storeUpsert(db, 'Session', id, { jti: id, n: i, uid: `u${i}` }, 60)))
  const rows = await db.all("SELECT * FROM oidc_store WHERE model = 'Session' AND id = ?", [id])
  assert.equal(rows.length, 1)
  assert.ok((await storeFind(db, 'Session', id)).n >= 0)
})

test('forced 2FA on SSO: a role with requires_2fa granted after sign-in sends the user through TOTP setup', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  const s = await b.signIn(u.username)
  assert.equal(s.body.stage, 'full')
  const before = b.token
  const a = await authUrl('kawalan-kelas')
  const res = await b.fetch(a.url.href)
  const uid = new URL(res.headers.get('location'), ISSUER).pathname.split('/').pop()
  const d0 = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.equal(d0.canFinish, true)
  // ketua requires 2FA; granted now
  const role = await findAppRole(db, 'kawalan-kelas', 'ketua')
  await roleQ.setDirectRole(db, { userId: u.id, appId: role.appId, roleId: role.id })
  const f0 = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(f0.status, 403)
  assert.notEqual(b.token, before, 'finish downgraded the session and reissued the cookie')
  const d = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.equal(d.session, 'partial')
  assert.equal(d.canFinish, false)
  assert.equal(d.user, null)
  assert.equal((await (await b.json('GET', '/api/auth/me')).json()).stage, 'needs_totp_setup')
  assert.equal((await b.json('POST', `/api/interaction/${uid}/finish`)).status, 401) // partial session
  const start = await (await b.json('POST', '/api/auth/totp-setup/start')).json()
  const fin = await b.json('POST', '/api/auth/totp-setup/finish', { code: await codeAt(start.secret) })
  assert.equal(fin.status, 200)
  assert.equal((await fin.json()).stage, 'full')
  const f = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(f.status, 200)
  assert.ok((await f.json()).redirectTo)
})

test('forced 2FA: the 303 into the SPA already downgrades the session, so /auth/me and /details agree', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  await b.signIn(u.username)
  const a = await authUrl('kawalan-kelas')
  const res = await b.fetch(a.url.href)
  const uid = new URL(res.headers.get('location'), ISSUER).pathname.split('/').pop()
  const role = await findAppRole(db, 'kawalan-kelas', 'ketua')
  await roleQ.setDirectRole(db, { userId: u.id, appId: role.appId, roleId: role.id })
  const before = b.token
  const nav = await b.fetch(`${ISSUER}/api/interaction/${uid}`)
  assert.equal(nav.status, 303)
  assert.match(nav.headers.get('location'), /\/log-masuk\?uid=/)
  assert.ok(nav.headers.getSetCookie().some((c) => c.startsWith('dg_session=')), 'the 303 carries the rotated session cookie')
  assert.notEqual(b.token, before)
  const [me, det] = await Promise.all([b.json('GET', '/api/auth/me'), b.json('GET', `/api/interaction/${uid}/details`)])
  assert.equal((await me.json()).stage, 'needs_totp_setup')
  assert.equal((await det.json()).canFinish, false)
  const start = await (await b.json('POST', '/api/auth/totp-setup/start')).json()
  assert.equal((await b.json('POST', '/api/auth/totp-setup/finish', { code: await codeAt(start.secret) })).status, 200)
  const f = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(f.status, 200)
  const out = await b.navigate((await f.json()).redirectTo)
  assert.ok(out.callback?.searchParams.get('code'))
})

test('oidc.denied is written once per interaction from /details, not per poll or again by /finish', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  await b.signIn(u.username)
  const a = await authUrl('laporan')
  const res = await b.fetch(a.url.href)
  const uid = new URL(res.headers.get('location'), ISSUER).pathname.split('/').pop()
  for (let i = 0; i < 3; i++) assert.equal((await (await b.json('GET', `/api/interaction/${uid}/details`)).json()).noAccess, true)
  assert.equal((await audits('oidc.denied')).filter((x) => x.actor_id === u.id).length, 1)
  assert.equal((await b.json('POST', `/api/interaction/${uid}/finish`)).status, 403)
  assert.equal((await audits('oidc.denied')).filter((x) => x.actor_id === u.id).length, 1)
})

test('a disabled user (revokeUser not called) gets invalid_grant on refresh and 401 at /oidc/me', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const r = await new Browser().appLogin('kawalan-kelas', { user: asUser(u) })
  assert.equal((await userinfo(r.tokens.access_token)).status, 200)
  await db.run("UPDATE users SET status = 'disabled' WHERE id = ?", [u.id])
  assert.equal(await oidcError(oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await userinfo(r.tokens.access_token)).status, 401)
})

test('a code issued to one client cannot be redeemed by another', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru'], ['laporan', 'normal']] })
  const b = new Browser()
  const a = await authUrl('kawalan-kelas')
  const nav = await b.navigate(a.url.href, { user: asUser(u) })
  const code = nav.callback.searchParams.get('code')
  const basic = 'Basic ' + Buffer.from(`laporan:${SECRETS.laporan}`).toString('base64')
  for (const redirect_uri of [REDIRECTS['kawalan-kelas'], REDIRECTS.laporan]) {
    const r = await fetch(`${BASE}/oidc/token`, { method: 'POST', headers: { authorization: basic, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri, code_verifier: a.verifier }) })
    assert.equal(r.status, 400)
    assert.equal((await r.json()).error, 'invalid_grant')
  }
})
