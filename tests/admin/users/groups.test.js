// docs/API.md §6.2 groups (directory admin only) incl. protected roles and trap 16 via groups.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actor, api, audits, db, manager, mkUser, owner, pentadbir, roleQ, teacher } from './helpers.js'

const G = '/api/admin/groups'
const roleId = async (clientId, key) => (await roleQ.findAppRole(db, clientId, key)).id

test('CRUD: create, list, detail, rename, delete; name uniqueness; audit', async () => {
  const a = await pentadbir()
  const c = await api('POST', G, { cookie: a.token, body: { name: '  Guru Sains ', description: 'Jabatan sains' } })
  assert.equal(c.status, 201)
  assert.deepEqual(c.body.group, { id: c.body.group.id, name: 'Guru Sains', description: 'Jabatan sains', memberCount: 0, roles: [] })
  const id = c.body.group.id
  assert.equal((await api('POST', G, { cookie: a.token, body: { name: 'Guru Sains' } })).status, 409)
  assert.equal((await api('POST', G, { cookie: a.token, body: { name: '' } })).status, 422)
  const list = await api('GET', G, { cookie: a.token })
  assert.ok(list.body.items.some((g) => g.id === id))
  const d = await api('GET', `${G}/${id}`, { cookie: a.token })
  assert.deepEqual(d.body.members, [])
  const other = (await api('POST', G, { cookie: a.token, body: { name: 'Guru Bahasa' } })).body.group
  assert.equal((await api('PATCH', `${G}/${id}`, { cookie: a.token, body: { name: 'Guru Bahasa' } })).status, 409)
  const p = await api('PATCH', `${G}/${id}`, { cookie: a.token, body: { name: 'Guru Sains 2', description: '' } })
  assert.equal(p.body.group.name, 'Guru Sains 2')
  assert.equal((await api('PATCH', `${G}/${id}`, { cookie: a.token, body: { name: 'Guru Sains 2' } })).status, 200, 'own name is not a clash')
  assert.equal((await api('DELETE', `${G}/${other.id}`, { cookie: a.token })).status, 200)
  assert.equal((await api('GET', `${G}/${other.id}`, { cookie: a.token })).status, 404)
  assert.equal((await api('DELETE', `${G}/${other.id}`, { cookie: a.token })).status, 404)
  assert.equal((await api('PATCH', `${G}/99999`, { cookie: a.token, body: { name: 'x' } })).status, 404)
  for (const act of ['group.created', 'group.updated', 'group.deleted']) assert.ok((await audits(act)).length >= 1, act)
})

test('members: add (idempotent), remove, 404s, effective roles follow membership', async () => {
  const a = await pentadbir()
  const u1 = await mkUser({ username: 'grp.m1' })
  const u2 = await mkUser({ username: 'grp.m2' })
  const g = (await api('POST', G, { cookie: a.token, body: { name: 'Ahli' } })).body.group
  const ketua = await roleId('kawalan-kelas', 'ketua')
  assert.equal((await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [ketua] } })).status, 200)

  let r = await api('POST', `${G}/${g.id}/members`, { cookie: a.token, body: { userIds: [u1.id, u2.id, u1.id] } })
  assert.equal(r.status, 200)
  assert.equal(r.body.group.memberCount, 2)
  r = await api('POST', `${G}/${g.id}/members`, { cookie: a.token, body: { userIds: [u1.id] } })
  assert.equal(r.body.group.memberCount, 2)
  assert.equal((await audits('group.member_added')).filter((x) => x.target_id === String(g.id)).length, 2)
  assert.equal((await api('POST', `${G}/${g.id}/members`, { cookie: a.token, body: { userIds: [u1.id, 99999] } })).status, 404)
  assert.equal((await api('POST', `${G}/99999/members`, { cookie: a.token, body: { userIds: [u1.id] } })).status, 404)

  const detail = await api('GET', `${G}/${g.id}`, { cookie: a.token })
  assert.deepEqual(detail.body.members.map((m) => m.username).sort(), ['grp.m1', 'grp.m2'])
  assert.deepEqual(Object.keys(detail.body.members[0]).sort(), ['id', 'name', 'status', 'username'])
  const eff = await roleQ.getUserRoleRows(db, u1.id)
  assert.ok(eff.some((x) => x.clientId === 'kawalan-kelas' && x.key === 'ketua' && x.source === 'group'))
  const panel = await api('GET', `/api/admin/users/${u1.id}/roles`, { cookie: a.token })
  assert.equal(panel.body.apps.find((x) => x.clientId === 'kawalan-kelas').effective, 'ketua')

  r = await api('DELETE', `${G}/${g.id}/members/${u1.id}`, { cookie: a.token })
  assert.equal(r.status, 200)
  assert.equal(r.body.group.memberCount, 1)
  assert.equal((await api('DELETE', `${G}/${g.id}/members/${u1.id}`, { cookie: a.token })).status, 404, 'not a member any more')
  assert.equal((await roleQ.getUserRoleRows(db, u1.id)).some((x) => x.source === 'group'), false)
  assert.equal((await audits('group.member_removed')).filter((x) => x.target_id === String(g.id)).length, 1)
})

test('PUT roles: replaces the mapping; protected roles → 422; unknown ids → 422; group shape', async () => {
  const a = await pentadbir()
  const g = (await api('POST', G, { cookie: a.token, body: { name: 'Peranan' } })).body.group
  const guru = await roleId('kawalan-kelas', 'guru')
  const normal = await roleId('laporan', 'normal')
  let r = await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [guru, normal] } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.group.roles.map((x) => x.roleKey).sort(), ['guru', 'normal'])
  assert.deepEqual(r.body.group.roles.find((x) => x.roleKey === 'guru'), { appRoleId: guru, clientId: 'kawalan-kelas', appName: 'Kawalan Kelas', roleKey: 'guru', label: 'Guru' })
  r = await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [guru] } })
  assert.deepEqual(r.body.group.roles.map((x) => x.roleKey), ['guru'])
  for (const [cid, key] of [['direktori', 'pemilik'], ['kawalan-kelas', 'pemilik'], ['laporan', 'owner']]) {
    const bad = await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [guru, await roleId(cid, key)] } })
    assert.equal(bad.status, 422, `${cid}:${key}`)
    assert.equal(bad.body.code, 'protected_role')
  }
  assert.equal((await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [999999] } })).status, 422)
  assert.deepEqual((await api('GET', `${G}/${g.id}`, { cookie: a.token })).body.group.roles.map((x) => x.roleKey), ['guru'], 'a refused change leaves the mapping alone')
  assert.equal((await api('PUT', `${G}/99999/roles`, { cookie: a.token, body: { appRoleIds: [] } })).status, 404)
  assert.equal((await api('PUT', `${G}/${g.id}/roles`, { cookie: a.token, body: { appRoleIds: [] } })).body.group.roles.length, 0)
  const ch = (await audits('group.roles_changed')).filter((x) => x.target_id === String(g.id))
  assert.equal(ch.length, 3)
  assert.deepEqual(JSON.parse(ch[0].detail), { added: [guru, normal], removed: [] })
})

test('trap 16 via groups: an admin whose directory-admin right comes from a group cannot cut it off', async () => {
  const via = await actor([]) // no direct roles
  const g = await db.run("INSERT INTO teacher_groups (name, created_at) VALUES ('Admin kumpulan', ?)", [new Date().toISOString()])
  await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, via.user.id])
  await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, await roleId('direktori', 'pentadbir')])
  const gid = g.lastInsertId

  let r = await api('PUT', `${G}/${gid}/roles`, { cookie: via.token, body: { appRoleIds: [] } })
  assert.equal(r.status, 409)
  assert.equal(r.body.code, 'self_lockout')
  r = await api('DELETE', `${G}/${gid}/members/${via.user.id}`, { cookie: via.token })
  assert.equal(r.body.code, 'self_lockout')
  r = await api('DELETE', `${G}/${gid}`, { cookie: via.token })
  assert.equal(r.body.code, 'self_lockout')
  // all three rolled back
  assert.equal((await db.all('SELECT * FROM group_roles WHERE group_id = ?', [gid])).length, 1)
  assert.equal((await db.all('SELECT * FROM group_members WHERE group_id = ?', [gid])).length, 1)
  assert.ok(await db.get('SELECT id FROM teacher_groups WHERE id = ?', [gid]))
  // someone else can do it
  const o = await owner()
  assert.equal((await api('DELETE', `${G}/${gid}/members/${via.user.id}`, { cookie: o.token })).status, 200)
})

test('authorisation: groups are directory-admin only (anonymous / plain user / app manager)', async () => {
  const pl = await teacher()
  const mg = await manager()
  const dir = await pentadbir()
  const g = (await api('POST', G, { cookie: dir.token, body: { name: 'Authz' } })).body.group
  const t = await mkUser({ username: 'grp.authz' })
  const routes = [
    ['GET', G], ['POST', G, { name: 'N2' }], ['GET', `${G}/${g.id}`], ['PATCH', `${G}/${g.id}`, { name: 'N3' }],
    ['POST', `${G}/${g.id}/members`, { userIds: [t.id] }], ['DELETE', `${G}/${g.id}/members/${t.id}`],
    ['PUT', `${G}/${g.id}/roles`, { appRoleIds: [] }], ['DELETE', `${G}/${g.id}`],
  ]
  for (const [method, path, body] of routes) {
    assert.equal((await api(method, path, { body })).status, 401, `anon ${method} ${path}`)
    for (const who of [pl, mg]) {
      const r = await api(method, path, { cookie: who.token, body })
      assert.equal(r.status, 403, `${method} ${path}`)
      assert.equal(r.body.code, 'forbidden')
    }
  }
  assert.equal((await api('GET', `${G}/${g.id}`, { cookie: dir.token })).body.group.name, 'Authz', 'untouched by the refused calls')
  assert.equal((await api('GET', `${G}/${g.id}`, { cookie: dir.token })).body.members.length, 0)
})
