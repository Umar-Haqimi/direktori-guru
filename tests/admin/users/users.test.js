// docs/API.md §6.1: list, create, detail, edit, disable/enable, reset password, reset 2FA.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api, audits, config, db, login, mkUser, owner, pentadbir, revoked, sessionRows, userRow, PASSWORD } from './helpers.js'
import { verifyPassword } from '../../../lib/passwords.js'

const U = '/api/admin/users'

test('list: search, filters, paging and UserRow shape', async () => {
  const a = await pentadbir()
  const ali = await mkUser({ username: 'ali.list', name: 'Ali bin Abu', roles: [['kawalan-kelas', 'guru']] })
  const siti = await mkUser({ username: 'siti.list', name: 'Siti Aminah', status: 'disabled', roles: [['laporan', 'normal']] })
  await db.run("UPDATE users SET staff_no = 'S-77' WHERE id = ?", [ali.id])
  const g = await db.run("INSERT INTO teacher_groups (name, created_at) VALUES ('Senarai', ?)", [new Date().toISOString()])
  await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, siti.id])

  const q = async (qs) => (await api('GET', `${U}?${qs}`, { cookie: a.token })).body
  assert.deepEqual((await q('q=ali.list')).items.map((u) => u.username), ['ali.list'])
  assert.deepEqual((await q('q=Siti+Aminah')).items.map((u) => u.username), ['siti.list'])
  assert.deepEqual((await q('q=S-77')).items.map((u) => u.username), ['ali.list'])
  assert.equal((await q('q=%25')).total, 0, 'LIKE wildcards are escaped')
  assert.ok((await q('status=disabled')).items.every((u) => u.status === 'disabled'))
  assert.deepEqual((await q('app=kawalan-kelas&q=list')).items.map((u) => u.username), ['ali.list'])
  assert.deepEqual((await q('role=normal&q=list')).items.map((u) => u.username), ['siti.list'])
  assert.deepEqual((await q('app=kawalan-kelas&role=normal&q=list')).items, [])
  assert.deepEqual((await q(`group=${g.lastInsertId}`)).items.map((u) => u.username), ['siti.list'])
  const paged = await q('q=list&pageSize=1&page=2')
  assert.equal(paged.total, 2)
  assert.equal(paged.items.length, 1)
  assert.equal(paged.page, 2)

  const row = (await q('q=ali.list')).items[0]
  assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'disabledAt', 'id', 'lastLoginAt', 'mustChangePassword', 'name', 'passkeyCount', 'phone', 'roles', 'staffNo', 'status', 'sub', 'totpEnabled', 'username'])
  assert.deepEqual(row.roles, [{ clientId: 'kawalan-kelas', appName: 'Kawalan Kelas', roleKey: 'guru', label: 'Guru', source: 'direct' }])
  assert.equal((await api('GET', `${U}?pageSize=1000`, { cookie: a.token })).status, 422)
})

test('create teacher: slip, temp password hashed, audit without the password', async () => {
  const a = await pentadbir()
  const r = await api('POST', U, { cookie: a.token, body: { name: '  Ahmad   Zaki ', username: 'Ahmad.Zaki', staffNo: 'T1', phone: '012' } })
  assert.equal(r.status, 201)
  const { user, slip } = r.body
  assert.equal(user.username, 'ahmad.zaki')
  assert.equal(user.name, 'Ahmad Zaki')
  assert.equal(user.mustChangePassword, true)
  assert.deepEqual(Object.keys(slip).sort(), ['address', 'expiresAt', 'name', 'tempPassword', 'username'])
  assert.equal(slip.address, config.origin)
  assert.equal(slip.tempPassword.length, 12)
  const days = (Date.parse(slip.expiresAt) - Date.now()) / 86400000
  assert.ok(days > 6.99 && days <= 7.001)

  const row = await userRow(user.id)
  assert.notEqual(row.password_hash, slip.tempPassword)
  assert.ok(row.password_hash.startsWith('$argon2id$'))
  assert.ok(await verifyPassword(slip.tempPassword, row.password_hash))
  assert.equal(row.must_change_password, 1)
  assert.equal(row.temp_password_expires_at, slip.expiresAt)
  const all = JSON.stringify(await db.all('SELECT * FROM audit_log'))
  assert.ok(!all.includes(slip.tempPassword), 'the temp password is never audited')
  const [au] = (await audits('user.created')).filter((x) => x.target_id === String(user.id))
  assert.equal(au.actor_id, a.user.id)

  // the teacher can sign in with the slip and is forced to change it
  const l = await login('ahmad.zaki', slip.tempPassword)
  assert.equal(l.body.stage, 'needs_password_change')
})

test('create: username rules and uniqueness', async () => {
  const a = await owner()
  const taken = await mkUser({ username: 'sudah.ada' })
  void taken
  const dup = await api('POST', U, { cookie: a.token, body: { name: 'X', username: 'SUDAH.ADA' } })
  assert.equal(dup.status, 409)
  assert.equal(dup.body.code, 'username_taken')
  for (const bad of ['ab', 'has space', 'a'.repeat(33), 'Ü', 'a/b']) {
    const r = await api('POST', U, { cookie: a.token, body: { name: 'X', username: bad } })
    assert.equal(r.status, 422, bad)
    assert.equal(r.body.code, 'invalid_username', bad)
  }
  const noName = await api('POST', U, { cookie: a.token, body: { username: 'valid.one' } })
  assert.equal(noName.status, 422)
  assert.ok(Array.isArray(noName.body.detail))
})

test('detail: groups and links; 404s', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'detail.one' })
  const g = await db.run("INSERT INTO teacher_groups (name, created_at) VALUES ('Butiran', ?)", [new Date().toISOString()])
  await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, u.id])
  const app = await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")
  await db.run('INSERT INTO user_app_links (user_id, app_id, legacy_user_id, linked_at) VALUES (?, ?, 42, ?)', [u.id, app.id, new Date().toISOString()])
  const r = await api('GET', `${U}/${u.id}`, { cookie: a.token })
  assert.equal(r.status, 200)
  assert.equal(r.body.user.username, 'detail.one')
  assert.deepEqual(r.body.groups, [{ id: g.lastInsertId, name: 'Butiran' }])
  assert.deepEqual(r.body.links, [{ clientId: 'kawalan-kelas', legacyUserId: 42 }])
  assert.equal((await api('GET', `${U}/999999`, { cookie: a.token })).status, 404)
  assert.equal((await api('GET', `${U}/abc`, { cookie: a.token })).status, 404)
})

test('edit: fields, username collision, audit', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'edit.me', name: 'Lama' })
  await mkUser({ username: 'edit.other' })
  const r = await api('PATCH', `${U}/${u.id}`, { cookie: a.token, body: { name: 'Baharu  Nama', username: 'edit.new', staffNo: 'S1', phone: null } })
  assert.equal(r.status, 200)
  assert.equal(r.body.user.name, 'Baharu Nama')
  assert.equal(r.body.user.username, 'edit.new')
  assert.equal(r.body.user.staffNo, 'S1')
  assert.equal((await api('PATCH', `${U}/${u.id}`, { cookie: a.token, body: { username: 'edit.other' } })).body.code, 'username_taken')
  assert.equal((await api('PATCH', `${U}/${u.id}`, { cookie: a.token, body: { username: 'No' } })).body.code, 'invalid_username')
  assert.equal((await api('PATCH', `${U}/${u.id}`, { cookie: a.token, body: { username: 'edit.new' } })).status, 200, 'own username is not a collision')
  assert.equal((await api('PATCH', `${U}/99999`, { cookie: a.token, body: { name: 'x' } })).status, 404)
  assert.ok((await audits('user.updated')).some((x) => x.target_id === String(u.id)))
})

test('disable: status, sessions deleted, revokeUser called with the transaction, audit; enable restores', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'disable.me' })
  const s = await login(u.username)
  assert.equal(s.body.stage, 'full')
  assert.equal((await sessionRows(u.id)).length, 1)
  const before = revoked().length

  const r = await api('POST', `${U}/${u.id}/disable`, { cookie: a.token })
  assert.equal(r.status, 200)
  assert.equal(r.body.user.status, 'disabled')
  assert.ok(r.body.user.disabledAt)
  assert.equal((await sessionRows(u.id)).length, 0)
  const calls = revoked().slice(before)
  assert.deepEqual(calls, [{ userId: u.id, hasTx: true }])
  assert.equal((await audits('user.disabled')).filter((x) => x.target_id === String(u.id)).length, 1)
  assert.equal((await login(u.username)).status, 401, 'a disabled account cannot sign in')

  const e = await api('POST', `${U}/${u.id}/enable`, { cookie: a.token })
  assert.equal(e.body.user.status, 'active')
  assert.equal(e.body.user.disabledAt, null)
  assert.equal((await login(u.username)).status, 200)
  assert.equal((await audits('user.enabled')).filter((x) => x.target_id === String(u.id)).length, 1)
  assert.equal((await api('POST', `${U}/9999/disable`, { cookie: a.token })).status, 404)
})

test('a failed disable (self) rolls back: no revoke call, still active', async () => {
  const a = await pentadbir()
  const before = revoked().length
  const r = await api('POST', `${U}/${a.user.id}/disable`, { cookie: a.token })
  assert.equal(r.body.code, 'self_lockout')
  assert.equal(revoked().length, before)
  assert.equal((await userRow(a.user.id)).status, 'active')
})

test('reset password: new slip, temp expiry, sessions ended, old password dead, nothing secret audited', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'reset.pw', mustChange: false })
  await login(u.username)
  const before = revoked().length
  const r = await api('POST', `${U}/${u.id}/reset-password`, { cookie: a.token })
  assert.equal(r.status, 200)
  const { slip } = r.body
  assert.equal(slip.username, 'reset.pw')
  assert.equal(slip.address, config.origin)
  const row = await userRow(u.id)
  assert.equal(row.must_change_password, 1)
  assert.equal(row.temp_password_expires_at, slip.expiresAt)
  assert.ok(row.password_hash.startsWith('$argon2id$'))
  assert.ok(!row.password_hash.includes(slip.tempPassword))
  assert.equal((await sessionRows(u.id)).length, 0)
  assert.equal(revoked().length, before + 1)
  assert.equal((await login(u.username, PASSWORD)).status, 401)
  assert.equal((await login(u.username, slip.tempPassword)).body.stage, 'needs_password_change')
  const rows = JSON.stringify(await db.all('SELECT * FROM audit_log'))
  assert.ok(!rows.includes(slip.tempPassword))
  assert.equal((await audits('user.password_reset')).filter((x) => x.target_id === String(u.id)).length, 1)
  assert.equal((await api('POST', `${U}/${a.user.id}/reset-password`, { cookie: a.token })).body.code, 'self_lockout')
})

test('reset 2FA: TOTP, backup codes and passkeys removed, sessions ended', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'reset.2fa', totpSecret: true })
  await db.run("INSERT INTO backup_codes (user_id, code_hash) VALUES (?, 'x')", [u.id])
  await db.run(
    `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, device_name, created_at)
     VALUES (?, 'cred-reset', x'00', 0, '[]', 'T', ?)`,
    [u.id, new Date().toISOString()],
  )
  await db.run(
    `INSERT INTO sessions (id, user_id, stage, amr, created_at, expires_at, last_seen_at) VALUES ('sess-reset2fa', ?, 'full', '[]', ?, ?, ?)`,
    [u.id, '2026-01-01', '2999-01-01', '2026-01-01'],
  )
  const r = await api('POST', `${U}/${u.id}/reset-2fa`, { cookie: a.token })
  assert.deepEqual(r.body, { ok: true })
  const row = await userRow(u.id)
  assert.equal(row.totp_enabled, 0)
  assert.equal(row.totp_secret_enc, null)
  assert.equal((await db.all('SELECT * FROM backup_codes WHERE user_id = ?', [u.id])).length, 0)
  assert.equal((await db.all('SELECT * FROM passkeys WHERE user_id = ?', [u.id])).length, 0)
  assert.equal((await sessionRows(u.id)).length, 0)
  assert.equal((await audits('user.2fa_reset')).filter((x) => x.target_id === String(u.id)).length, 1)
  assert.equal((await api('POST', `${U}/${a.user.id}/reset-2fa`, { cookie: a.token })).body.code, 'self_lockout')
  assert.equal((await api('POST', `${U}/9999/reset-2fa`, { cookie: a.token })).status, 404)
})

test('a pentadbir cannot disable, reset or edit an account holding a protected role; the Pemilik can', async () => {
  const p = await pentadbir()
  const o = await owner()
  const second = await mkUser({ username: 'owner.two', roles: [['direktori', 'pemilik']] }) // seeded directly
  const lap = await mkUser({ username: 'laporan.owner', roles: [['laporan', 'owner']] })
  for (const target of [second, lap]) {
    for (const [method, path, body] of [
      ['POST', 'disable'],
      ['POST', 'reset-password'],
      ['POST', 'reset-2fa'],
    ].map((x) => [x[0], `${U}/${target.id}/${x[1]}`])) {
      const r = await api(method, path, { cookie: p.token, body })
      assert.equal(r.status, 403, path)
      assert.equal(r.body.code, 'protected_role', path)
    }
    assert.equal((await api('PATCH', `${U}/${target.id}`, { cookie: p.token, body: { name: 'Hijack' } })).body.code, 'protected_role')
  }
  assert.equal((await userRow(lap.id)).status, 'active')
  assert.equal((await api('POST', `${U}/${lap.id}/reset-password`, { cookie: o.token })).status, 200)
})
