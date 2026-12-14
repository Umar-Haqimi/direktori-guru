// docs/API.md §6.1 roles panel + the P0 admin authorisation matrix for users routes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actor, api, audits, db, manager, mkUser, owner, pentadbir, roleQ, teacher } from './helpers.js'

const U = '/api/admin/users'
const put = (token, id, clientId, roleKey) => api('PUT', `${U}/${id}/roles/${clientId}`, { cookie: token, body: { roleKey } })
const directKey = async (id, clientId) => (await roleQ.getDirectRole(db, id, (await db.get('SELECT id FROM apps WHERE client_id = ?', [clientId])).id))?.key ?? null

test('panel: options, direct, inherited from a group, effective, canEdit', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'panel.one', roles: [['kawalan-kelas', 'guru']] })
  const role = await roleQ.findAppRole(db, 'kawalan-kelas', 'ketua')
  const g = await db.run("INSERT INTO teacher_groups (name, created_at) VALUES ('Panel', ?)", [new Date().toISOString()])
  await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, u.id])
  await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, role.id])

  const r = await api('GET', `${U}/${u.id}/roles`, { cookie: a.token })
  assert.equal(r.status, 200)
  const kk = r.body.apps.find((x) => x.clientId === 'kawalan-kelas')
  assert.equal(kk.name, 'Kawalan Kelas')
  assert.equal(kk.canEdit, true)
  assert.equal(kk.direct, 'guru')
  assert.deepEqual(kk.inherited, [{ key: 'ketua', label: 'Ketua', group: { id: g.lastInsertId, name: 'Panel' } }])
  assert.equal(kk.effective, 'ketua')
  assert.deepEqual(kk.options.map((o) => o.key), ['pemilik', 'ketua', 'pkhem', 'guru'])
  assert.deepEqual(kk.options.find((o) => o.key === 'pemilik'), { key: 'pemilik', label: 'Pemilik', rank: 100, protected: true, requires2fa: true })
  assert.ok(r.body.apps.some((x) => x.clientId === 'direktori'))
  assert.equal(r.body.apps.find((x) => x.clientId === 'laporan').direct, null)
  assert.equal(r.body.apps.find((x) => x.clientId === 'laporan').effective, null)
  assert.equal((await api('GET', `${U}/9999/roles`, { cookie: a.token })).status, 404)
})

test('PUT: grant, replace, clear; audit rows; response is the panel app', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'put.one' })
  let r = await put(a.token, u.id, 'kawalan-kelas', 'guru')
  assert.equal(r.status, 200)
  assert.equal(r.body.app.clientId, 'kawalan-kelas')
  assert.equal(r.body.app.direct, 'guru')
  r = await put(a.token, u.id, 'kawalan-kelas', 'pkhem')
  assert.equal(r.body.app.direct, 'pkhem')
  assert.equal((await db.all('SELECT 1 FROM user_roles WHERE user_id = ?', [u.id])).length, 1, 'replaces, never accumulates')
  r = await put(a.token, u.id, 'kawalan-kelas', null)
  assert.equal(r.body.app.direct, null)
  const g = (await audits('role.granted')).filter((x) => x.target_id === String(u.id))
  const v = (await audits('role.revoked')).filter((x) => x.target_id === String(u.id))
  assert.deepEqual(g.map((x) => JSON.parse(x.detail).roleKey), ['guru', 'pkhem'])
  assert.deepEqual(v.map((x) => JSON.parse(x.detail).roleKey), ['guru', 'pkhem'])
  assert.ok(g[0].app_id)
  assert.equal((await put(a.token, u.id, 'kawalan-kelas', 'nonsuch')).status, 404)
  assert.equal((await put(a.token, u.id, 'no-such-app', 'guru')).status, 404)
  assert.equal((await put(a.token, 99999, 'kawalan-kelas', 'guru')).status, 404)
  assert.equal((await api('PUT', `${U}/${u.id}/roles/kawalan-kelas`, { cookie: a.token, body: {} })).status, 422)
  // a role in an INACTIVE app can be pre-assigned before cutover
  assert.equal((await put(a.token, u.id, 'laporan', 'normal')).status, 200)
})

test('PUT: a directory admin may grant pentadbir (non-protected) but not pemilik', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'put.admin' })
  assert.equal((await put(a.token, u.id, 'direktori', 'pentadbir')).status, 200)
  const r = await put(a.token, u.id, 'direktori', 'pemilik')
  assert.equal(r.status, 403)
  assert.equal(r.body.code, 'protected_role')
  assert.equal(await directKey(u.id, 'direktori'), 'pentadbir')
})

test('PUT: the Pemilik grants a protected role; one holder per app (protected_taken)', async () => {
  const o = await owner()
  const x = await mkUser({ username: 'lap.owner1' })
  const y = await mkUser({ username: 'lap.owner2' })
  assert.equal((await put(o.token, x.id, 'laporan', 'owner')).status, 200)
  const r = await put(o.token, y.id, 'laporan', 'owner')
  assert.equal(r.status, 409)
  assert.equal(r.body.code, 'protected_taken')
  assert.equal(await directKey(y.id, 'laporan'), null)
  assert.equal((await put(o.token, x.id, 'laporan', 'owner')).status, 200, 're-granting to the holder is a no-op')
  assert.equal((await put(o.token, x.id, 'laporan', null)).status, 200)
  assert.equal((await put(o.token, y.id, 'laporan', 'owner')).status, 200, 'free again once released')
})

test('app manager: scope of GET list / detail / panel', async () => {
  const m = await manager('kawalan-kelas', 'pkhem')
  const target = await mkUser({ username: 'scoped.t', roles: [['kawalan-kelas', 'guru'], ['laporan', 'admin'], ['direktori', 'pentadbir']] })
  const l = await api('GET', `${U}?q=scoped.t`, { cookie: m.token })
  assert.equal(l.status, 200)
  assert.deepEqual(l.body.items[0].roles.map((r) => r.clientId), ['kawalan-kelas'], 'roles of other apps and the directory are hidden')
  const d = await api('GET', `${U}/${target.id}`, { cookie: m.token })
  assert.equal(d.status, 200)
  assert.deepEqual(d.body.user.roles.map((r) => r.clientId), ['kawalan-kelas'])
  assert.deepEqual(d.body.groups, [])
  const p = await api('GET', `${U}/${target.id}/roles`, { cookie: m.token })
  assert.deepEqual(p.body.apps.map((x) => x.clientId), ['kawalan-kelas'])
  assert.equal(p.body.apps[0].canEdit, true)
  assert.equal(JSON.stringify(p.body).includes('laporan'), false)
  // filters cannot probe other apps or groups
  assert.equal((await api('GET', `${U}?app=laporan`, { cookie: m.token })).status, 403)
  assert.equal((await api('GET', `${U}?app=direktori&role=pentadbir`, { cookie: m.token })).status, 403)
  assert.equal((await api('GET', `${U}?group=1`, { cookie: m.token })).status, 403)
  // an unscoped role filter only matches within the manager's apps
  const byRole = await api('GET', `${U}?role=admin&q=scoped.t`, { cookie: m.token })
  assert.deepEqual(byRole.body.items, [], 'laporan:admin is not visible to a Kawalan manager')
  assert.equal((await api('GET', `${U}?role=guru&q=scoped.t`, { cookie: m.token })).body.total, 1)
})

test('app manager PUT: own app non-protected ok; everything else refused', async () => {
  const m = await manager('kawalan-kelas', 'pkhem')
  const t = await mkUser({ username: 'mgr.target' })
  assert.equal((await put(m.token, t.id, 'kawalan-kelas', 'guru')).status, 200)
  assert.equal((await put(m.token, t.id, 'kawalan-kelas', 'ketua')).status, 200)
  assert.equal((await put(m.token, t.id, 'kawalan-kelas', null)).status, 200)

  let r = await put(m.token, t.id, 'kawalan-kelas', 'pemilik')
  assert.equal(r.status, 403)
  assert.equal(r.body.code, 'protected_role')
  for (const [cid, key] of [['laporan', 'normal'], ['laporan', 'owner'], ['direktori', 'pentadbir'], ['direktori', 'pemilik'], ['no-such-app', 'x']]) {
    r = await put(m.token, t.id, cid, key)
    assert.equal(r.status, 403, `${cid}:${key}`)
    assert.equal(r.body.code, 'forbidden', `${cid}:${key}`)
  }
  assert.equal(await directKey(t.id, 'laporan'), null)
  assert.equal(await directKey(t.id, 'direktori'), null)
})

test('app manager cannot demote or replace a protected role (currentRole is checked)', async () => {
  const m = await manager('kawalan-kelas', 'pkhem')
  const o = await mkUser({ username: 'kk.pemilik', roles: [['kawalan-kelas', 'pemilik']] })
  for (const key of [null, 'guru', 'ketua']) {
    const r = await put(m.token, o.id, 'kawalan-kelas', key)
    assert.equal(r.status, 403, String(key))
    assert.equal(r.body.code, 'protected_role', String(key))
  }
  assert.equal(await directKey(o.id, 'kawalan-kelas'), 'pemilik')
  // a manager of ANOTHER app can't touch it at all
  const other = await manager('laporan', 'admin')
  assert.equal((await put(other.token, o.id, 'kawalan-kelas', null)).body.code, 'forbidden')
})

test('a manager of an INACTIVE app has no admin area', async () => {
  const m = await actor([['laporan', 'admin']])
  const r = await api('GET', U, { cookie: m.token })
  assert.equal(r.status, 403)
})

test('authorisation matrix: every users route as anonymous / plain user / app manager / pentadbir', async () => {
  const t = await mkUser({ username: 'matrix.t' })
  const pl = await teacher()
  const mg = await manager()
  const dir = await pentadbir()
  const routes = [
    ['GET', U, undefined, { area: true }],
    ['POST', U, { name: 'M', username: 'matrix.new' }],
    ['GET', `${U}/${t.id}`, undefined, { area: true }],
    ['PATCH', `${U}/${t.id}`, { name: 'M2' }],
    ['POST', `${U}/${t.id}/disable`, {}],
    ['POST', `${U}/${t.id}/enable`, {}],
    ['POST', `${U}/${t.id}/reset-password`, {}],
    ['POST', `${U}/${t.id}/reset-2fa`, {}],
    ['GET', `${U}/${t.id}/roles`, undefined, { area: true }],
    ['PUT', `${U}/${t.id}/roles/laporan`, { roleKey: 'normal' }, { manager: false }],
    ['POST', `${U}/csv/preview`, { csv: 'nama,nama_pengguna\nA B,ab.cd' }],
    ['POST', `${U}/csv/import`, { csv: 'nama,nama_pengguna\nA B,ab.cd' }],
  ]
  for (const [method, path, body, o = {}] of routes) {
    const tag = `${method} ${path}`
    assert.equal((await api(method, path, { body })).status, 401, `anonymous ${tag}`)
    const p = await api(method, path, { cookie: pl.token, body })
    assert.equal(p.status, 403, `plain user ${tag}`)
    assert.equal(p.body.code, 'forbidden', `plain user ${tag}`)
    const m = await api(method, path, { cookie: mg.token, body })
    if (o.area) assert.equal(m.status, 200, `manager ${tag}`)
    else {
      assert.equal(m.status, 403, `manager ${tag}`)
      assert.equal(m.body.code, 'forbidden', `manager ${tag}`)
    }
    const d = await api(method, path, { cookie: dir.token, body })
    assert.ok(d.status < 300, `directory admin ${tag}: ${d.status} ${JSON.stringify(d.body)}`)
  }
  // nothing the manager attempted changed the target
  const row = await db.get('SELECT status, name FROM users WHERE id = ?', [t.id])
  assert.deepEqual(row, { status: 'active', name: 'M2' })
})
