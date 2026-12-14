// /api/interaction (API §3) and the authorization request's hard refusals: PKCE required, exact redirect URIs.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { BASE, Browser, ISSUER, REDIRECTS, api, audits, authUrl, config, db, mkUser, stop } from './helpers.js'

after(stop)

/** Start an authorization and stop at the interaction: returns { uid, b }. */
async function startInteraction(b, clientId = 'kawalan-kelas', o = {}) {
  const a = await authUrl(clientId, o)
  const res = await b.fetch(a.url.href)
  assert.equal(res.status, 303)
  const to = new URL(res.headers.get('location'), ISSUER)
  assert.match(to.pathname, /^\/api\/interaction\/[\w-]+$/)
  return { uid: to.pathname.split('/').pop(), to }
}

test('GET /api/interaction/:uid is a 303 to the SPA sign-in page', async () => {
  const b = new Browser()
  const { uid } = await startInteraction(b)
  const r = await b.fetch(`${ISSUER}/api/interaction/${uid}`)
  assert.equal(r.status, 303)
  assert.equal(r.headers.get('location'), `${config.origin}/log-masuk?uid=${uid}`)
})

test('the _interaction cookie is path-scoped to /api/interaction/<uid>', async () => {
  const b = new Browser()
  const { uid } = await startInteraction(b)
  assert.equal(b.jar.get('_interaction')?.path, `/api/interaction/${uid}`)
})

test('details: none → partial → full; user only when full', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']], totpSecret: true })
  const b = new Browser()
  const { uid } = await startInteraction(b)
  const d0 = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.deepEqual(d0, { uid, client: { clientId: 'kawalan-kelas', name: 'Kawalan Kelas' }, session: 'none', canFinish: false, noAccess: false, user: null })
  const r = await b.signIn(u.username) // password only: partial
  assert.equal(r.body.stage, 'password_ok')
  const d1 = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.equal(d1.session, 'partial')
  assert.equal(d1.canFinish, false)
  assert.equal(d1.noAccess, false)
  assert.equal(d1.user, null)
  await b.signIn(u.username, undefined, u.secret)
  const d2 = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.equal(d2.session, 'full')
  assert.equal(d2.canFinish, true)
  assert.deepEqual(d2.user, { name: `Cikgu ${u.username}`, username: u.username })
})

test('finish is refused for no session and for a partial session; no code is ever issued', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']], totpSecret: true })
  const b = new Browser()
  const { uid } = await startInteraction(b)
  let r = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 401)
  assert.equal((await r.json()).code, 'not_authenticated')
  const s = await b.signIn(u.username) // partial: password_ok, TOTP still owed
  assert.equal(s.body.stage, 'password_ok')
  r = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 401)
  assert.equal((await r.json()).code, 'not_authenticated')
  assert.equal((await audits('oidc.signin')).filter((x) => x.actor_id === u.id).length, 0)
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM oidc_store WHERE model = 'AuthorizationCode'")).n), 0)
  // every other partial stage too
  const m = await mkUser({ roles: [['kawalan-kelas', 'guru']], mustChange: true })
  const b2 = new Browser()
  const i2 = await startInteraction(b2)
  assert.equal((await b2.signIn(m.username)).body.stage, 'needs_password_change')
  assert.equal((await b2.json('POST', `/api/interaction/${i2.uid}/finish`)).status, 401)
})

test('finish needs the provider cookie and the matching uid (no finishing by uid alone)', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const victim = new Browser()
  const { uid } = await startInteraction(victim)
  // attacker: a full session of their own, but not the victim's _interaction cookie
  const attacker = new Browser()
  assert.equal((await attacker.signIn(u.username)).body.stage, 'full')
  let r = await attacker.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 400)
  assert.equal((await r.json()).code, 'interaction_expired')
  r = await attacker.json('GET', `/api/interaction/${uid}/details`)
  assert.equal(r.status, 400)
  // same browser, other uid than the cookie's
  const other = await startInteraction(victim)
  assert.notEqual(other.uid, uid)
  r = await victim.json('POST', `/api/interaction/NOT-THE-UID/finish`)
  assert.ok([400, 401].includes(r.status))
  r = await victim.json('POST', `/api/interaction/${uid}/abort`)
  assert.equal(r.status, 400)
  assert.equal((await r.json()).code, 'interaction_expired')
})

test('finish for a user with no role in the client is 403 no_access, nothing granted', async () => {
  const u = await mkUser({ roles: [['laporan', 'normal']] })
  const b = new Browser()
  await b.signIn(u.username)
  const { uid } = await startInteraction(b, 'kawalan-kelas')
  const d = await (await b.json('GET', `/api/interaction/${uid}/details`)).json()
  assert.equal(d.noAccess, true)
  const r = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 403)
  assert.deepEqual(await r.json(), { detail: 'Anda tiada akses ke aplikasi ini.', code: 'no_access' })
  const grants = await db.all("SELECT id FROM oidc_store WHERE model = 'Grant' AND account_id = ?", [u.sub])
  assert.equal(grants.length, 0)
  // a user whose only role elsewhere is the implicit directory role has none in an app either
  const plain = await mkUser()
  const b2 = new Browser()
  await b2.signIn(plain.username)
  const i2 = await startInteraction(b2, 'laporan')
  assert.equal((await b2.json('POST', `/api/interaction/${i2.uid}/finish`)).status, 403)
})

test('finish response: redirectTo is an absolute URL back into /oidc/auth/<uid>; a foreign Origin is refused', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  await b.signIn(u.username)
  const { uid } = await startInteraction(b)
  const cookie = [...b.jar].map(([n, c]) => `${n}=${c.value}`).join('; ')
  const evil = await fetch(`${BASE}/api/interaction/${uid}/finish`, { method: 'POST', headers: { origin: 'https://evil.example', cookie } })
  assert.equal(evil.status, 403)
  const r = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 200)
  const { redirectTo } = await r.json()
  assert.equal(new URL(redirectTo).pathname, `/oidc/auth/${uid}`)
  assert.match(redirectTo, /^https?:\/\//)
})

test('PKCE is required: no challenge → invalid_request to the app; plain is refused', async () => {
  const b = new Browser()
  const before = Number((await db.get("SELECT COUNT(*) AS n FROM oidc_store WHERE model = 'Interaction'")).n)
  const none = await b.fetch((await authUrl('kawalan-kelas', { pkce: false })).url.href)
  assert.equal(none.status, 303)
  const loc = new URL(none.headers.get('location'))
  assert.equal(loc.origin + loc.pathname, REDIRECTS['kawalan-kelas'])
  assert.equal(loc.searchParams.get('error'), 'invalid_request')
  assert.match(loc.searchParams.get('error_description'), /PKCE/)
  const plain = await b.fetch((await authUrl('kawalan-kelas', { pkce: false, extra: { code_challenge: 'x'.repeat(43), code_challenge_method: 'plain' } })).url.href)
  const l2 = new URL(plain.headers.get('location'))
  assert.equal(l2.searchParams.get('error'), 'invalid_request')
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM oidc_store WHERE model = 'Interaction'")).n), before, 'no interaction was started')
})

test('an unknown redirect_uri is refused with an error page, never redirected to', async () => {
  const b = new Browser()
  for (const uri of ['https://evil.example/cb', 'https://kelas.umarh.my/api/auth/oidc/callback/', 'https://kelas.umarh.my/api/auth/oidc/callback?x=1', 'http://kelas.umarh.my/api/auth/oidc/callback', 'https://kelas.umarh.my/api/auth/oidc/callback#a']) {
    const res = await b.fetch((await authUrl('kawalan-kelas', { redirectUri: uri })).url.href)
    assert.equal(res.status, 400, uri)
    assert.equal(res.headers.get('location'), null, uri)
    assert.match(await res.text(), /redirect_uri|Ralat/i)
  }
  // a registered redirect URI of ANOTHER client is not acceptable either
  const res = await b.fetch((await authUrl('kawalan-kelas', { redirectUri: REDIRECTS.laporan })).url.href)
  assert.equal(res.status, 400)
  // redirect_uri may not be omitted even with a single registered URI
  const a = await authUrl('kawalan-kelas')
  a.url.searchParams.delete('redirect_uri')
  assert.equal((await b.fetch(a.url.href)).status, 400)
})

test('an unregistered or inactive client_id is refused with an error page', async () => {
  const b = new Browser()
  const a = await authUrl('kawalan-kelas')
  a.url.searchParams.set('client_id', 'direktori') // the directory itself is never an OIDC client
  assert.equal((await b.fetch(a.url.href)).status, 400)
  a.url.searchParams.set('client_id', 'nope')
  assert.equal((await b.fetch(a.url.href)).status, 400)
  void api
})

test('finish still resumes when the sliding dg_session cookie is re-issued in the same response', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const b = new Browser()
  await b.signIn(u.username)
  const { uid } = await startInteraction(b)
  await b.json('GET', `/api/interaction/${uid}/details`)
  await db.run('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?', [new Date(Date.now() - 20 * 60 * 1000).toISOString(), u.id])
  const r = await b.json('POST', `/api/interaction/${uid}/finish`)
  assert.equal(r.status, 200)
  const names = r.headers.getSetCookie().map((c) => c.split('=')[0])
  assert.ok(names.includes('dg_session'), 'session cookie slid')
  const resumed = await b.fetch((await r.json()).redirectTo)
  assert.equal(resumed.status, 303)
  assert.match(resumed.headers.get('location'), /code=/)
})
