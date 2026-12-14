// SPEC §6: the session cookie is HttpOnly, Secure (in production), SameSite=Lax, Path=/, opaque; the logout cookie
// carries the same flags. This file boots config.js in production mode (https issuer) before anything loads it.
import './secret-env.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.NODE_ENV = 'production'
process.env.ISSUER = 'https://auth.example.test'
process.env.ORIGIN = 'https://auth.example.test'
process.env.RP_ID = 'auth.example.test'
process.env.PORT = '8000'

const { api, config, login, mkUser, codeAt } = await import('../auth/helpers.js')

const attrs = (setCookie) => {
  const [nv, ...rest] = setCookie.split(';').map((p) => p.trim())
  const flags = new Map(rest.map((a) => [a.split('=')[0].toLowerCase(), a.includes('=') ? a.slice(a.indexOf('=') + 1) : true]))
  return { name: nv.split('=')[0], value: nv.slice(nv.indexOf('=') + 1), flags }
}

function assertFlags(setCookie) {
  assert.ok(setCookie, 'a Set-Cookie header is present')
  const { name, flags } = attrs(setCookie)
  assert.equal(name, 'dg_session')
  assert.ok(flags.has('httponly'), `HttpOnly: ${setCookie}`)
  assert.ok(flags.has('secure'), `Secure: ${setCookie}`)
  assert.equal(String(flags.get('samesite')).toLowerCase(), 'lax', `SameSite=Lax: ${setCookie}`)
  assert.equal(flags.get('path'), '/', `Path=/: ${setCookie}`)
  assert.ok(!flags.has('domain'), 'host-only cookie (no Domain)')
}

test('config is in production mode with Secure cookies', () => {
  assert.equal(config.isProd, true)
  assert.equal(config.cookieSecure, true)
})

test('every stage of sign-in sets HttpOnly; Secure; SameSite=Lax; Path=/ and an opaque 32-byte token', async () => {
  const u = await mkUser({ totpSecret: true })
  const pw = await login(u.username)
  assert.equal(pw.body.stage, 'password_ok')
  assertFlags(pw.setCookie)
  assert.match(attrs(pw.setCookie).value, /^[A-Za-z0-9_-]{43}$/, '32 random bytes, base64url')
  assert.ok(attrs(pw.setCookie).flags.has('max-age'), 'intermediate stage expires')
  const full = await api('POST', '/api/auth/totp', { cookie: pw.token, body: { code: await codeAt(u.secret) } })
  assert.equal(full.body.stage, 'full')
  assertFlags(full.setCookie)
  assert.notEqual(full.token, pw.token, 'token rotates on a stage change')
  // the full session lasts about 14 days, the intermediate one 10 minutes
  const maxAge = (r) => Number(attrs(r.setCookie).flags.get('max-age'))
  assert.equal(maxAge(pw), 600)
  assert.ok(maxAge(full) >= 13 * 86400 && maxAge(full) <= 14 * 86400)
})

test('logout clears the cookie: Secure, Path=/, expired', async () => {
  const u = await mkUser()
  const s = await login(u.username)
  const out = await api('POST', '/api/auth/logout', { cookie: s.token })
  assert.equal(out.status, 200)
  const { name, flags } = attrs(out.setCookie)
  assert.equal(name, 'dg_session')
  assert.ok(flags.has('secure'))
  assert.equal(flags.get('path'), '/')
  assert.match(out.setCookie, /Max-Age=0|Expires=Thu, 01 Jan 1970/i)
})

// Defect (reported, not fixed here: middleware/auth.js is T8's): clearSessionCookie passes only { path, secure }, so the
// deletion header lacks HttpOnly and SameSite. Harmless in browsers (name/path/Secure match), but not "the same flags".
test('logout clears the cookie with the same flags', { todo: 'clearSessionCookie omits HttpOnly and SameSite (middleware/auth.js)' }, async () => {
  const u = await mkUser()
  const s = await login(u.username)
  const out = await api('POST', '/api/auth/logout', { cookie: s.token })
  assertFlags(out.setCookie)
})
