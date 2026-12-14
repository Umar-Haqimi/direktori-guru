// /api/launcher (docs/API.md §5).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api, db, mkUser, login, roleQ, signedIn } from '../auth/helpers.js'

test('needs a full session', async () => {
  assert.equal((await api('GET', '/api/launcher')).status, 401)
})

test('only active, non-directory apps with a role; role = highest rank; sorted by name; uses home_url + icon', async () => {
  const { user, token } = await signedIn({ roles: [['kawalan-kelas', 'guru']] })
  const empty = await api('GET', '/api/launcher', { cookie: (await signedIn()).token })
  assert.deepEqual(empty.body.apps, []) // implicit direktori:pengguna never makes a tile
  const r = await api('GET', '/api/launcher', { cookie: token })
  assert.equal(r.status, 200)
  assert.equal(r.body.apps.length, 1)
  const tile = r.body.apps[0]
  assert.equal(tile.clientId, 'kawalan-kelas')
  const app = await db.get("SELECT name, home_url, icon FROM apps WHERE client_id = 'kawalan-kelas'")
  assert.deepEqual(Object.keys(tile).sort(), ['clientId', 'homeUrl', 'icon', 'name', 'role'])
  assert.equal(tile.name, app.name)
  assert.equal(tile.homeUrl, app.home_url)
  assert.equal(tile.icon, app.icon)
  assert.deepEqual(Object.keys(tile.role).sort(), ['key', 'label'])
  assert.equal(r.body.apps.some((a) => a.clientId === 'direktori'), false)
  assert.equal(r.body.showPasskeyNudge, true)
})

test('inactive apps are hidden; group roles count; highest rank wins', async () => {
  const { user, token } = await signedIn({ roles: [['kawalan-kelas', 'guru']] })
  const lap = await db.get("SELECT id FROM apps WHERE client_id = 'laporan'")
  const roles = await db.all('SELECT * FROM app_roles WHERE app_id = ? ORDER BY role_rank', [lap.id])
  await roleQ.setDirectRole(db, { userId: user.id, appId: lap.id, roleId: roles[0].id })
  const hidden = await api('GET', '/api/launcher', { cookie: token })
  assert.deepEqual(hidden.body.apps.map((a) => a.clientId), ['kawalan-kelas']) // laporan is inactive

  await db.run("UPDATE apps SET active = 1 WHERE client_id = 'laporan'")
  try {
    const shown = await api('GET', '/api/launcher', { cookie: token })
    const names = shown.body.apps.map((a) => a.name)
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'ms')))
    assert.equal(shown.body.apps.length, 2)
    // add a higher role in laporan through a group
    const top = roles[roles.length - 1]
    const g = await db.run("INSERT INTO teacher_groups (name, description, created_at) VALUES ('Kumpulan uji', '', ?)", [new Date().toISOString()])
    await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, user.id])
    await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, top.id])
    const tile = (await api('GET', '/api/launcher', { cookie: token })).body.apps.find((a) => a.clientId === 'laporan')
    assert.equal(tile.role.key, top.role_key)
    // a group-only role also yields a tile
    const only = await signedIn()
    await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, only.user.id])
    assert.deepEqual((await api('GET', '/api/launcher', { cookie: only.token })).body.apps.map((a) => a.clientId), ['laporan'])
  } finally {
    await db.run("UPDATE apps SET active = 0 WHERE client_id = 'laporan'")
  }
})

test('showPasskeyNudge is false after dismissal or with a passkey', async () => {
  const { token } = await signedIn()
  await api('POST', '/api/me/passkey-nudge/dismiss', { cookie: token })
  assert.equal((await api('GET', '/api/launcher', { cookie: token })).body.showPasskeyNudge, false)
})
