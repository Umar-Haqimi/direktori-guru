import { test, before } from 'node:test'
import assert from 'node:assert/strict'

process.env.APP_DB_TYPE = 'sqlite'
process.env.APP_DB_PATH = ':memory:'
const { db, initDb } = await import('../../../db.js')
const Q = await import('../../../queries/roles.js')
const R = await import('../../../lib/roles.js')

const ids = {}
const at = '2026-01-01T00:00:00.000Z'
async function mkUser(name, status = 'active') {
  const r = await db.run(
    `INSERT INTO users (sub, username, name, status, password_hash, password_changed_at, webauthn_user_handle, created_at)
     VALUES (?, ?, ?, ?, 'x', ?, ?, ?)`,
    [`sub-${name}`, name, name, status, at, `h-${name}`, at],
  )
  return r.lastInsertId
}

before(async () => {
  await initDb()
  ids.u = await mkUser('u1')
  ids.disabled = await mkUser('u2', 'disabled')
  await db.run("UPDATE apps SET active = 1")
})

test('P0: role in one app does not leak into another', async () => {
  const kk = await Q.findAppRole(db, 'kawalan-kelas', 'pkhem')
  const lp = await Q.findAppRole(db, 'laporan', 'normal')
  await db.transaction(async (tx) => {
    await Q.setDirectRole(tx, { userId: ids.u, appId: kk.appId, roleId: kk.id, grantedBy: null })
    await Q.setDirectRole(tx, { userId: ids.u, appId: lp.appId, roleId: lp.id, grantedBy: null })
  })
  const rows = await Q.getUserRoleRows(db, ids.u)
  assert.equal(R.highestRole(rows, 'laporan').key, 'normal')
  assert.equal(R.highestRole(rows, 'kawalan-kelas').key, 'pkhem')
  assert.equal(rows[0].appActive, true)
  assert.equal(typeof rows[0].requires2fa, 'boolean')
  const by = await Q.getRoleRowsBySub(db, 'sub-u1')
  assert.equal(by.user.status, 'active')
  assert.equal(by.rows.length, 2)
  assert.equal(await Q.getRoleRowsBySub(db, 'nope'), null)
})

test('setDirectRole replaces within app; getDirectRole; null clears', async () => {
  const guru = await Q.findAppRole(db, 'kawalan-kelas', 'guru')
  await db.transaction((tx) => Q.setDirectRole(tx, { userId: ids.u, appId: guru.appId, roleId: guru.id, grantedBy: ids.u }))
  assert.equal((await Q.getDirectRole(db, ids.u, guru.appId)).key, 'guru')
  assert.equal((await Q.getUserRoleRows(db, ids.u)).length, 2)
  await db.transaction((tx) => Q.setDirectRole(tx, { userId: ids.u, appId: guru.appId, roleId: null }))
  assert.equal(await Q.getDirectRole(db, ids.u, guru.appId), null)
})

test('group rows, listAppRoles ordering', async () => {
  const g = await db.run("INSERT INTO teacher_groups (name, created_at) VALUES ('G1', ?)", [at])
  const guru = await Q.findAppRole(db, 'kawalan-kelas', 'guru')
  await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, ids.u])
  await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, guru.id])
  const rows = await Q.getUserRoleRows(db, ids.u)
  const grp = rows.find((r) => r.source === 'group')
  assert.equal(grp.groupName, 'G1')
  assert.deepEqual(R.effectiveRoles(rows, 'kawalan-kelas')[0].sources, ['G1'])
  const roles = await Q.listAppRoles(db, 'kawalan-kelas')
  assert.deepEqual(roles.map((r) => r.key), ['pemilik', 'ketua', 'pkhem', 'guru'])
  assert.equal(roles[0].protected, true)
  assert.equal(await Q.findAppRole(db, 'laporan', 'zzz'), null)
})

test('countHolders / countActiveOwners ignore disabled users', async () => {
  const pm = await Q.findAppRole(db, 'direktori', 'pemilik')
  assert.equal(await Q.countActiveOwners(db), 0)
  await db.transaction(async (tx) => {
    await Q.setDirectRole(tx, { userId: ids.u, appId: pm.appId, roleId: pm.id })
    await Q.setDirectRole(tx, { userId: ids.disabled, appId: pm.appId, roleId: pm.id })
  })
  assert.equal(await Q.countHolders(db, pm.id), 2)
  assert.equal(await Q.countActiveOwners(db), 1)
})
