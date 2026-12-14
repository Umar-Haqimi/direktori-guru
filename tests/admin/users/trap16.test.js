// SPEC trap 16 / docs/API.md §6 refusals. This file's DB has exactly the owners each test creates.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { api, db, manager, mkUser, owner, pentadbir, roleQ, userRow } from './helpers.js'

const U = '/api/admin/users'
const put = (token, id, clientId, roleKey) => api('PUT', `${U}/${id}/roles/${clientId}`, { cookie: token, body: { roleKey } })
const holds = async (id, key) => {
  const r = await roleQ.findAppRole(db, 'direktori', key)
  return !!(await db.get('SELECT 1 AS x FROM user_roles WHERE user_id = ? AND app_role_id = ?', [id, r.id]))
}

// every test starts with no owners and no other actors' leftovers that could count
beforeEach(async () => {
  await db.run("DELETE FROM user_roles WHERE app_role_id IN (SELECT ar.id FROM app_roles ar JOIN apps a ON a.id = ar.app_id WHERE a.client_id = 'direktori' AND ar.role_key = 'pemilik')")
})

test('disabling yourself → 409 self_lockout (owner and pentadbir)', async () => {
  const o = await owner()
  const r = await api('POST', `${U}/${o.user.id}/disable`, { cookie: o.token })
  assert.equal(r.status, 409)
  assert.equal(r.body.code, 'self_lockout')
  assert.equal((await userRow(o.user.id)).status, 'active')
  const p = await pentadbir()
  assert.equal((await api('POST', `${U}/${p.user.id}/disable`, { cookie: p.token })).body.code, 'self_lockout')
})

test('disabling the last ACTIVE pemilik → 409 last_owner; allowed once another active owner exists', async () => {
  const p = await pentadbir()
  const sole = await mkUser({ username: 'sole.owner', roles: [['direktori', 'pemilik']] })
  const r = await api('POST', `${U}/${sole.id}/disable`, { cookie: p.token })
  assert.equal(r.status, 409)
  assert.equal(r.body.code, 'last_owner')
  assert.equal((await userRow(sole.id)).status, 'active')

  // a disabled holder does not count: still the last active one
  const ghost = await mkUser({ username: 'ghost.owner', status: 'disabled', roles: [['direktori', 'pemilik']] })
  void ghost
  assert.equal((await api('POST', `${U}/${sole.id}/disable`, { cookie: p.token })).body.code, 'last_owner')

  // with a second active owner the Pemilik may disable the other (a pentadbir still can't: protected_role)
  const o = await owner()
  const r2 = await api('POST', `${U}/${sole.id}/disable`, { cookie: o.token })
  assert.equal(r2.status, 200)
  assert.equal((await api('POST', `${U}/${o.user.id}/disable`, { cookie: o.token })).body.code, 'self_lockout')
})

test('removing the last active pemilik via PUT roles → 409 last_owner (counts active holders only)', async () => {
  const o = await owner()
  // a DISABLED second holder must not make the removal look safe
  await mkUser({ username: 'disabled.owner', status: 'disabled', roles: [['direktori', 'pemilik']] })
  for (const key of [null, 'pentadbir']) {
    const r = await put(o.token, o.user.id, 'direktori', key)
    assert.equal(r.status, 409, String(key))
    assert.equal(r.body.code, 'last_owner', String(key))
  }
  assert.ok(await holds(o.user.id, 'pemilik'))

  // with another ACTIVE owner, removing yourself is still self_lockout
  await mkUser({ username: 'active.owner2', roles: [['direktori', 'pemilik']] })
  const r = await put(o.token, o.user.id, 'direktori', null)
  assert.equal(r.status, 409)
  assert.equal(r.body.code, 'self_lockout')
  assert.ok(await holds(o.user.id, 'pemilik'))
})

test('the Pemilik removes another owner when two are active', async () => {
  const o = await owner()
  const other = await mkUser({ username: 'other.owner', roles: [['direktori', 'pemilik']] })
  const r = await put(o.token, other.id, 'direktori', 'pentadbir')
  assert.equal(r.status, 200)
  assert.ok(!(await holds(other.id, 'pemilik')))
})

test('removing your own pentadbir → 409 self_lockout; promoting self is not a way out', async () => {
  const p = await pentadbir()
  for (const key of [null, 'pengguna']) {
    const r = await put(p.token, p.user.id, 'direktori', key)
    assert.equal(r.status, 409, String(key))
    assert.equal(r.body.code, 'self_lockout', String(key))
  }
  assert.ok(await holds(p.user.id, 'pentadbir'))
  assert.equal((await put(p.token, p.user.id, 'direktori', 'pemilik')).body.code, 'protected_role')
  // keeping the same role is a harmless no-op, and other apps are unaffected
  assert.equal((await put(p.token, p.user.id, 'direktori', 'pentadbir')).status, 200)
  assert.equal((await put(p.token, p.user.id, 'kawalan-kelas', 'guru')).status, 200)
})

test('removing someone ELSE\'s pentadbir is fine', async () => {
  const p = await pentadbir()
  const q = await mkUser({ username: 'other.admin', roles: [['direktori', 'pentadbir']] })
  assert.equal((await put(p.token, q.id, 'direktori', null)).status, 200)
})

test('an app manager granting a protected role → 403 protected_role (any app)', async () => {
  const m = await manager('kawalan-kelas', 'ketua')
  const t = await mkUser({ username: 'prot.target' })
  const r = await put(m.token, t.id, 'kawalan-kelas', 'pemilik')
  assert.equal(r.status, 403)
  assert.equal(r.body.code, 'protected_role')
  assert.equal((await put(m.token, t.id, 'direktori', 'pemilik')).status, 403)
  assert.equal(await db.get('SELECT 1 AS x FROM user_roles WHERE user_id = ?', [t.id]), null)
})
