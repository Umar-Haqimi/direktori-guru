// SPEC §6 / M8: security headers, CSP, CSRF, body limits and the /api 404 shape, against the real server.js dispatcher.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { BASE, ISSUER, config, mkUser, login, stop } from '../oidc/helpers.js'

after(stop)

const ORIGIN = config.origin
const call = (path, { method = 'GET', headers = {}, body } = {}) =>
  fetch(BASE + path, { method, headers, body, redirect: 'manual' })
const json = (path, { origin = ORIGIN, headers = {}, body = {} } = {}) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

// fetch() rejects when the server answers 413 and closes before the whole body is sent; node:http lets us read the answer.
const rawPost = (path, body, cookie) =>
  new Promise((ok, no) => {
    const req = http.request(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'content-length': Buffer.byteLength(body), ...(cookie ? { cookie: `dg_session=${cookie}` } : {}) } }, (res) => {
      let text = ''
      res.on('data', (d) => (text += d))
      res.on('end', () => ok({ status: res.statusCode, text }))
      res.on('error', () => ok({ status: res.statusCode, text }))
    })
    req.on('error', (e) => (req.res ? undefined : no(e)))
    req.end(body)
  })

test('CSP on API and page responses: self only, frame-ancestors none, no inline script', async () => {
  for (const path of ['/api/health', '/api/nowhere', '/log-masuk']) {
    const csp = (await call(path)).headers.get('content-security-policy')
    assert.ok(csp, `CSP on ${path}`)
    const d = Object.fromEntries(csp.split(';').map((x) => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]))
    assert.equal(d['default-src'], "'self'")
    assert.equal(d['script-src'], "'self'", 'no unsafe-inline / eval for scripts')
    assert.equal(d['frame-ancestors'], "'none'")
    assert.equal(d['object-src'], "'none'")
    assert.equal(d['base-uri'], "'self'")
    assert.equal(d['form-action'], "'self'")
    assert.ok(!/unsafe-eval/.test(csp))
  }
  const r = await call('/api/health')
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('referrer-policy'), 'same-origin')
})

test('/oidc and discovery are not frameable either (X-Frame-Options + frame-ancestors)', async () => {
  for (const path of ['/oidc/jwks', '/.well-known/openid-configuration', '/oidc/auth?client_id=x']) {
    const r = await call(path)
    assert.equal(r.headers.get('x-frame-options'), 'DENY', path)
    assert.match(r.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/, path)
  }
})

test('every /api response is Cache-Control: no-store (success, 404, 401, 403, 413)', async () => {
  const res = [
    await call('/api/health'),
    await call('/api/nowhere'),
    await call('/api/auth/me'),
    await json('/api/auth/password', { origin: 'https://evil.example' }),
    await json('/api/auth/password', { body: 'x'.repeat(70 * 1024) }),
  ]
  assert.deepEqual(res.map((r) => r.status), [200, 404, 401, 403, 413])
  for (const r of res) assert.equal(r.headers.get('cache-control'), 'no-store')
})

test('/api 404 is JSON { detail, code } for every method, never the SPA', async () => {
  for (const method of ['GET', 'POST', 'DELETE']) {
    const r = await call('/api/does/not/exist', { method, headers: { origin: ORIGIN } })
    assert.equal(r.status, 404)
    assert.match(r.headers.get('content-type'), /application\/json/)
    assert.deepEqual(await r.json(), { detail: 'Tidak dijumpai.', code: 'not_found' })
  }
})

test('CSRF: a cross-site POST is refused with a foreign Origin, without Origin (Sec-Fetch-Site), and for form posts', async () => {
  const forbid = async (r, what) => assert.equal(r.status, 403, what)
  await forbid(await json('/api/auth/password', { origin: 'https://evil.example', body: { username: 'a', password: 'b' } }), 'foreign Origin, json')
  await forbid(await json('/api/auth/password', { origin: 'http://127.0.0.1.evil.example', body: { username: 'a', password: 'b' } }), 'look-alike Origin')
  await forbid(await json('/api/auth/password', { origin: null, headers: { 'sec-fetch-site': 'cross-site' }, body: { username: 'a', password: 'b' } }), 'no Origin, Sec-Fetch-Site: cross-site')
  await forbid(
    await call('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' }, body: 'username=a&password=b' }),
    'foreign Origin, form post',
  )
  await forbid(
    await call('/api/auth/password', { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://evil.example' }, body: '{}' }),
    'foreign Origin, text/plain',
  )
  await forbid(
    await call('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=a&password=b' }),
    'form post without Origin',
  )
  // same-origin (and tool/curl-style no-Origin same-site) requests are not blocked by CSRF
  const ok = await json('/api/auth/password', { body: { username: 'nobody', password: 'x' } })
  assert.equal(ok.status, 401)
  const noOrigin = await json('/api/auth/password', { origin: null, body: { username: 'nobody', password: 'x' } })
  assert.equal(noOrigin.status, 401, 'no Origin and no cross-site marker: server-to-server calls pass CSRF')
  assert.equal((await call('/api/health', { headers: { origin: 'https://evil.example' } })).status, 200, 'GET is not state-changing')
})

test('body limit: 64 KB on normal routes (413 too_large), 5 MB on /api/admin/imports/*', async () => {
  const big = await rawPost('/api/auth/password', JSON.stringify({ username: 'a', password: 'p'.repeat(70 * 1024) }))
  assert.equal(big.status, 413)
  assert.deepEqual(JSON.parse(big.text), { detail: 'Permintaan terlalu besar.', code: 'too_large' })
  const under = await json('/api/auth/password', { body: JSON.stringify({ username: 'a', password: 'p'.repeat(60 * 1024) }) })
  assert.notEqual(under.status, 413, '60 KB is below the limit')

  // imports: 1 and 4 MB pass the body limit (the code is then refused), 6 MB is cut off
  const mb = (n) => JSON.stringify({ clientId: 'kawalan-kelas', code: 'c', bundle: 'b'.repeat(n * 1024 * 1024) })
  // (as a signed-in admin, so the handler reads the whole body: an unauthenticated 401 would reset the connection)
  const { adminSession } = await import('../import/helpers.js')
  const { token } = await adminSession()
  for (const n of [1, 4]) {
    const r = await rawPost('/api/admin/imports/preview', mb(n), token)
    assert.deepEqual([r.status, JSON.parse(r.text).code], [400, 'import_code_invalid'], `${n} MB reaches the handler`)
  }
  const six = await rawPost('/api/admin/imports/preview', mb(6), token)
  assert.equal(six.status, 413)
  assert.equal(JSON.parse(six.text).code, 'too_large')
  // the leftover and code routes under /imports/ share the 5 MB limit; other admin routes stay at 64 KB
  const other = await rawPost('/api/admin/apps', JSON.stringify({ name: 'x'.repeat(70 * 1024) }))
  assert.equal(other.status, 413)
})

test('the issuer is fixed in discovery: a spoofed Host or X-Forwarded-* cannot change it', async () => {
  const r = await call('/.well-known/openid-configuration', { headers: { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' } })
  const d = await r.json()
  assert.equal(d.issuer, ISSUER)
  assert.ok(!JSON.stringify(d).includes('evil.example'))
})

test('a failing request never echoes secrets in the error body', async () => {
  const u = await mkUser()
  await login(u.username)
  const r = await json('/api/auth/password', { body: { username: u.username, password: 'Salah-Salah-123' } })
  const text = await r.text()
  assert.ok(!text.includes('Salah-Salah-123'))
})

// D-API-4: the CSRF layer's refusal is the standard { detail, code } JSON of docs/API.md §0, not hono/csrf's plain text.
test('CSRF refusal of a form-like POST is JSON { detail, code }', async () => {
  const r = await call('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' }, body: 'a=b' })
  assert.equal(r.status, 403)
  assert.match(r.headers.get('content-type') ?? '', /application\/json/)
  const body = await r.json()
  assert.ok(body.detail)
  assert.equal(body.code, 'csrf')
})

test('a same-origin form-like POST is not refused by the CSRF layer', async () => {
  const r = await call('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN }, body: 'a=b' })
  const body = await r.json().catch(() => ({}))
  assert.ok(!(r.status === 403 && body.code === 'csrf'), `status ${r.status} ${JSON.stringify(body)}`)
})
