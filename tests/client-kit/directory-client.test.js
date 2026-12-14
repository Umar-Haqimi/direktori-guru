// client-kit/lib/directory-client.js against the REAL in-process directory (createServer on a random port).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, db, mkUser, stop, ISSUER, REDIRECTS, SECRETS, netFetch, revokeUser, oc } from '../oidc/helpers.js'
import {
  createDirectoryClient, DirectoryConfigError, DirectoryStateError, DirectoryNonceError, DirectoryAuthorizationError, safeNext,
} from '../../client-kit/lib/directory-client.js'

after(stop)
const { default: roleQ } = { default: await import('../../queries/roles.js') }
const asUser = (u) => ({ username: u.username, password: u.password, secret: u.secret })
const mk = (o = {}) =>
  createDirectoryClient({
    issuer: ISSUER, clientId: 'kawalan-kelas', clientSecret: SECRETS['kawalan-kelas'], redirectUri: REDIRECTS['kawalan-kelas'],
    postLogoutRedirectUri: 'https://kelas.umarh.my/', allowInsecure: true, fetch: netFetch, timeoutSeconds: 2, ...o,
  })

async function signIn(kit, u, browser = new Browser()) {
  const { url, pending } = await kit.start({ next: '/kelas/3' })
  const nav = await browser.navigate(url, { user: asUser(u) })
  assert.ok(nav.callback, 'reached the callback')
  return { browser, pending, nav, ...(await kit.callback(nav.callback.href, pending)) }
}
const newUser = (extra = {}) => mkUser({ roles: [['kawalan-kelas', 'guru']], ...extra })

test('config: https required unless allowInsecure; missing values rejected', () => {
  const base = { clientId: 'a', clientSecret: 's', redirectUri: 'https://x/cb' }
  assert.throws(() => createDirectoryClient({ ...base, issuer: 'http://auth.example.test' }), DirectoryConfigError)
  assert.throws(() => createDirectoryClient({ ...base, issuer: 'https://auth.example.test', clientSecret: '' }), DirectoryConfigError)
  assert.doesNotThrow(() => createDirectoryClient({ ...base, issuer: 'https://auth.example.test' }))
  assert.equal(safeNext('//evil.com'), '/')
  assert.equal(safeNext('https://evil.com'), '/')
  assert.equal(safeNext('/a?b=1'), '/a?b=1')
})

test('start builds a PKCE S256 URL without max_age / prompt / response_mode', async () => {
  const kit = mk()
  const { url, pending } = await kit.start({ next: 'https://evil.com' })
  const p = new URL(url).searchParams
  assert.equal(p.get('code_challenge_method'), 'S256')
  assert.equal(p.get('state'), pending.state)
  assert.equal(p.get('nonce'), pending.nonce)
  assert.equal(p.get('code_challenge'), await oc.calculatePKCECodeChallenge(pending.codeVerifier))
  for (const k of ['max_age', 'prompt', 'response_mode']) assert.equal(p.has(k), false)
  assert.equal(pending.next, '/')
  const again = await kit.start()
  assert.notEqual(again.pending.state, pending.state)
})

test('start → sign-in → callback gives claims and tokens', async () => {
  const kit = mk()
  const u = await newUser()
  const r = await signIn(kit, u)
  assert.equal(r.claims.sub, u.sub)
  assert.equal(r.claims.preferred_username, u.username)
  assert.equal(r.claims.role, 'guru')
  assert.deepEqual(r.claims.roles, ['guru'])
  assert.ok(r.claims.name)
  assert.ok(r.tokens.accessToken && r.tokens.refreshToken && r.tokens.idToken)
  assert.equal(r.next, '/kelas/3')
})

test('recheck ok returns fresh claims and a rotated refresh token', async () => {
  const kit = mk()
  const r = await signIn(kit, await newUser())
  const c = await kit.recheck({ refreshToken: r.tokens.refreshToken })
  assert.equal(c.status, 'ok')
  assert.equal(c.claims.sub, r.claims.sub)
  assert.notEqual(c.tokens.refreshToken, r.tokens.refreshToken)
  const c2 = await kit.recheck({ refreshToken: c.tokens.refreshToken })
  assert.equal(c2.status, 'ok')
})

test('recheck signed_out after revokeUser', async () => {
  const kit = mk()
  const u = await newUser()
  const r = await signIn(kit, u)
  await revokeUser(u.id)
  assert.deepEqual(await kit.recheck({ refreshToken: r.tokens.refreshToken }), { status: 'signed_out' })
})

test('recheck signed_out after the role is removed', async () => {
  const kit = mk()
  const u = await newUser()
  const r = await signIn(kit, u)
  const app = await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")
  await db.transaction((tx) => roleQ.setDirectRole(tx, { userId: u.id, appId: app.id, roleId: null }))
  assert.deepEqual(await kit.recheck({ refreshToken: r.tokens.refreshToken }), { status: 'signed_out' })
})

test('recheck signed_out after disabling (status flip + revokeUser)', async () => {
  const kit = mk()
  const u = await newUser()
  const r = await signIn(kit, u)
  await db.transaction(async (tx) => {
    await tx.run("UPDATE users SET status = 'disabled' WHERE id = ?", [u.id])
    await revokeUser(u.id, { tx })
  })
  assert.deepEqual(await kit.recheck({ refreshToken: r.tokens.refreshToken }), { status: 'signed_out' })
})

test('concurrent recheck shares one request: no rotation reuse, grant survives', async () => {
  const kit = mk()
  const r = await signIn(kit, await newUser())
  const rt = r.tokens.refreshToken
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => kit.recheck({ refreshToken: rt })))
  assert.ok(all.every((x) => x.status === 'ok'))
  assert.equal(new Set(all.map((x) => x.tokens.refreshToken)).size, 1)
  const next = await kit.recheck({ refreshToken: all[0].tokens.refreshToken })
  assert.equal(next.status, 'ok', 'grant was not revoked')
})

test('logout revokes the refresh token, builds end-session URL; then recheck is signed_out', async () => {
  const kit = mk()
  const r = await signIn(kit, await newUser())
  const out = await kit.logout({ refreshToken: r.tokens.refreshToken, idToken: r.tokens.idToken })
  assert.equal(out.revoked, true)
  const u = new URL(out.url)
  assert.equal(u.pathname, '/oidc/session/end')
  assert.equal(u.searchParams.get('id_token_hint'), r.tokens.idToken)
  assert.equal(u.searchParams.get('post_logout_redirect_uri'), 'https://kelas.umarh.my/')
  assert.deepEqual(await kit.recheck({ refreshToken: r.tokens.refreshToken }), { status: 'signed_out' })
  assert.equal((await kit.logout({})).revoked, false)
})

test('state, nonce and issuer mismatches throw typed errors', async () => {
  const kit = mk()
  const u = await newUser()
  const { url, pending } = await kit.start()
  const nav = await new Browser().navigate(url, { user: asUser(u) })
  const cb = nav.callback.href
  await assert.rejects(kit.callback(cb, { ...pending, state: 'other' }), DirectoryStateError)
  await assert.rejects(kit.callback(Object.assign(new URL(cb), { search: '' }).href + `?code=x&state=${pending.state}&iss=https://evil.example`, pending), DirectoryStateError)
  await assert.rejects(kit.callback(cb, { ...pending, createdAt: Date.now() - 3600e3 }), DirectoryStateError)
  await assert.rejects(kit.callback(cb, null), DirectoryStateError)
  await assert.rejects(kit.callback(cb, { ...pending, nonce: 'wrong-nonce' }), DirectoryNonceError)
  // the code is single use and the nonce check happens after exchange; start over for an error from the directory
  await assert.rejects(kit.callback(`${REDIRECTS['kawalan-kelas']}?error=access_denied&state=${pending.state}`, pending), DirectoryAuthorizationError)
})

test('no role: the directory answers access_denied → DirectoryAuthorizationError', async () => {
  const kit = mk()
  const u = await mkUser()
  const { url, pending } = await kit.start()
  const nav = await new Browser().navigate(url, { user: asUser(u) })
  if (nav.callback) await assert.rejects(kit.callback(nav.callback.href, pending), DirectoryAuthorizationError)
  else assert.ok(nav.failed)
})

test('callback rebuilds the redirect_uri: http:// form, other host, bare query or URLSearchParams all succeed', async () => {
  const kit = mk()
  const u = await newUser()
  const forms = [
    (cb) => 'http://internal.svc:3000' + new URL(cb).pathname + new URL(cb).search, // proxy terminated TLS
    (cb) => 'http://evil.example/other/path' + new URL(cb).search,
    (cb) => new URL(cb).search, // bare "?code=..."
    (cb) => new URL(cb).search.slice(1), // bare "code=..."
    (cb) => new URL(cb).searchParams, // URLSearchParams
    (cb) => new URL(new URL(cb).pathname + new URL(cb).search, 'http://x'), // URL object
  ]
  for (const f of forms) {
    const { url, pending } = await kit.start()
    const nav = await new Browser().navigate(url, { user: asUser(u) })
    const r = await kit.callback(f(nav.callback.href), pending)
    assert.equal(r.claims.sub, u.sub)
  }
})

test('callback: a really expired pending (clock 11 minutes later) is a state error', async () => {
  const u = await newUser()
  const { url, pending } = await mk().start()
  const nav = await new Browser().navigate(url, { user: asUser(u) })
  const late = mk({ now: () => Date.now() + 11 * 60e3 })
  await assert.rejects(late.callback(nav.callback.href, pending), DirectoryStateError)
  assert.ok((await mk().callback(nav.callback.href, pending)).claims, 'still valid on time')
})

test('callback: a wrong nonce is detected structurally (JWT claim comparison on "nonce")', async () => {
  const kit = mk()
  const { url, pending } = await kit.start()
  const nav = await new Browser().navigate(url, { user: asUser(await newUser()) })
  const err = await kit.callback(nav.callback.href, { ...pending, nonce: 'x'.repeat(20) }).catch((e) => e)
  assert.ok(err instanceof DirectoryNonceError)
  assert.equal(err.cause.code, 'OAUTH_JWT_CLAIM_COMPARISON_FAILED')
  assert.equal(err.cause.cause.cause.claim, 'nonce')
})

test('recheck: a late caller holding the consumed token gets the same settled result (tombstone), no replay', async () => {
  const kit = mk()
  const r = await signIn(kit, await newUser())
  const first = await kit.recheck({ refreshToken: r.tokens.refreshToken })
  assert.equal(first.status, 'ok')
  const late = await kit.recheck({ refreshToken: r.tokens.refreshToken })
  assert.deepEqual(late, first)
  assert.equal((await kit.recheck({ refreshToken: first.tokens.refreshToken })).status, 'ok', 'grant survived the late caller')
})

test('logout: any revocation failure (400/401/429/500) still yields the end-session URL with revoked:false', async () => {
  const u = await newUser()
  for (const [status, error] of [[400, 'invalid_request'], [401, 'invalid_client'], [429, 'temporarily_unavailable'], [500, 'server_error']]) {
    const kit = mk({ fetch: (url, o) => (String(url).includes('/token/revocation') ? Response.json({ error }, { status }) : netFetch(url, o)) })
    const r = await signIn(kit, u)
    const out = await kit.logout({ refreshToken: r.tokens.refreshToken, idToken: r.tokens.idToken })
    assert.equal(out.revoked, false, String(status))
    assert.ok(out.revokeError, 'revokeError exposed')
    const url = new URL(out.url)
    assert.equal(url.pathname, '/oidc/session/end')
    assert.equal(url.searchParams.get('id_token_hint'), r.tokens.idToken)
  }
})

test('recheck unreachable when the server is stopped (and never signed_out); 5xx too', async () => {
  const u = await newUser()
  const kit = mk()
  const r = await signIn(kit, u)
  const warm = await kit.recheck({ refreshToken: r.tokens.refreshToken }) // also warms the discovery cache
  assert.equal(warm.status, 'ok')
  const res503 = mk({ fetch: async () => new Response('bad gateway', { status: 502 }) })
  assert.deepEqual(await res503.recheck({ refreshToken: 'whatever' }), { status: 'unreachable' })
  const refused = mk({ fetch: async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) }) } })
  assert.deepEqual(await refused.recheck({ refreshToken: 'whatever' }), { status: 'unreachable' })
  stop()
  assert.deepEqual(await kit.recheck({ refreshToken: warm.tokens.refreshToken }), { status: 'unreachable' })
  assert.deepEqual(await mk().recheck({ refreshToken: warm.tokens.refreshToken }), { status: 'unreachable' }, 'cold discovery too')
})

test('logout with the directory stopped and a cold cache still yields the end-session URL', async () => {
  // the server was stopped by the previous test
  const out = await mk().logout({ refreshToken: 'rt', idToken: 'idt' })
  assert.equal(out.revoked, false)
  assert.ok(out.revokeError)
  const url = new URL(out.url)
  assert.equal(url.origin + url.pathname, ISSUER.replace(/\/$/, '') + '/oidc/session/end')
  assert.equal(url.searchParams.get('id_token_hint'), 'idt')
  assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://kelas.umarh.my/')
})
