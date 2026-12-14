// Skeleton smoke test: schema creates and seeds on SQLite, the app answers JSON, the dispatcher routes /oidc.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'

process.env.APP_DB_TYPE = 'sqlite'
process.env.APP_DB_PATH = ':memory:'
const { default: app } = await import('../../app.js')
const { db, initDb } = await import('../../db.js')
const { isOidcPath } = await import('../../server.js')

before(() => initDb())

test('seed: three apps and ten roles with the apps\' own keys', async () => {
  const apps = await db.all('SELECT client_id FROM apps ORDER BY client_id')
  assert.deepEqual(apps.map((a) => a.client_id), ['direktori', 'kawalan-kelas', 'laporan'])
  const roles = await db.all('SELECT a.client_id, r.role_key FROM app_roles r JOIN apps a ON a.id = r.app_id')
  assert.equal(roles.length, 10)
})

test('initDb is idempotent', async () => {
  await initDb()
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM app_roles')).n, 10)
})

test('unknown /api path is a JSON 404 with detail', async () => {
  const res = await app.request('/api/nope')
  assert.equal(res.status, 404)
  assert.equal((await res.json()).code, 'not_found')
})

test('security headers: frame-ancestors none', async () => {
  const res = await app.request('/api/health')
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
})

test('dispatcher sends only OIDC paths to the provider', () => {
  assert.ok(isOidcPath('/oidc/token'))
  assert.ok(isOidcPath('/.well-known/openid-configuration'))
  assert.ok(!isOidcPath('/api/auth/me'))
  assert.ok(!isOidcPath('/oidcx'))
})
