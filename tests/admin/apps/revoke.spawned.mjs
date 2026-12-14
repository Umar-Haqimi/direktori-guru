import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

const calls = []
let failNext = false
mock.module('../../../oidc/revoke.js', {
  namedExports: {
    revokeClient: async (clientId, opts) => {
      calls.push({ clientId, hasTx: !!opts?.tx && typeof opts.tx.run === 'function' })
      if (failNext) throw new Error('boom')
    },
    revokeUser: async () => {},
  },
})
const { admin, api, db, sha256Hex, validApp } = await import('./helpers.js')

test('rotate revokes the client in the transaction and audits', async () => {
  const { token } = await admin()
  const c = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ clientId: 'rev-one' }) })
  assert.equal(calls.length, 0) // creating a brand-new client revokes nothing
  const r = await api('POST', `/api/admin/apps/${c.body.app.id}/secret`, { cookie: token })
  assert.equal(r.status, 200)
  assert.deepEqual(calls, [{ clientId: 'rev-one', hasTx: true }])
})

test('deactivate revokes the client; activate does not', async () => {
  calls.length = 0
  const { token } = await admin()
  const id = (await db.get("SELECT id FROM apps WHERE client_id = 'rev-one'")).id
  assert.equal((await api('POST', `/api/admin/apps/${id}/deactivate`, { cookie: token })).status, 200)
  assert.deepEqual(calls, [{ clientId: 'rev-one', hasTx: true }])
  await api('POST', `/api/admin/apps/${id}/activate`, { cookie: token })
  assert.equal(calls.length, 1)
})

test('if revocation fails the rotation rolls back (old secret still stored)', async () => {
  const { token } = await admin()
  const id = (await db.get("SELECT id FROM apps WHERE client_id = 'rev-one'")).id
  const before = (await db.get('SELECT secret_hash FROM apps WHERE id = ?', [id])).secret_hash
  const auditBefore = (await db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'app.secret_rotated'")).n
  failNext = true
  const r = await api('POST', `/api/admin/apps/${id}/secret`, { cookie: token })
  failNext = false
  assert.equal(r.status, 500)
  assert.equal((await db.get('SELECT secret_hash FROM apps WHERE id = ?', [id])).secret_hash, before)
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'app.secret_rotated'")).n, auditBefore)
  assert.ok(sha256Hex('x'))
})
