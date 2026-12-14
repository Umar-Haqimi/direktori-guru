// Retry hardening: portable LIKE escape, multi-role protection, enable shielding, role dedupe, revoke recorder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { api, db, manager, mkUser, owner, pentadbir, revoked } from './helpers.js'

const U = '/api/admin/users'
const appId = async (cid) => (await db.get('SELECT id FROM apps WHERE client_id = ?', [cid])).id
const roleId = async (cid, key) => (await db.get('SELECT ar.id FROM app_roles ar JOIN apps a ON a.id = ar.app_id WHERE a.client_id = ? AND ar.role_key = ?', [cid, key])).id

test('search SQL has no backslash in its ESCAPE clause; %, _ and ! are matched literally', async () => {
  const src = readFileSync(new URL('../../../queries/admin-users.js', import.meta.url), 'utf8')
  const clauses = src.match(/ESCAPE\s+'[^']*'/g)
  assert.ok(clauses?.length)
  for (const c of clauses) assert.ok(!c.includes('\\'), c)
  const seen = []
  const fake = { get: async (sql) => (seen.push(sql), { n: 0 }), all: async (sql) => (seen.push(sql), []) }
  const { listUserIds } = await import('../../../queries/admin-users.js')
  await listUserIds(fake, { q: 'a', page: 1, pageSize: 10 })
  assert.ok(seen.length && seen.every((s) => !/ESCAPE '[^']*\\/.test(s) && s.includes("ESCAPE '!'")))

  const a = await pentadbir()
  await mkUser({ username: 'lk.pct', name: '100% Cikgu' })
  await mkUser({ username: 'lk.under', name: 'Ali_Baba' })
  await mkUser({ username: 'lk.bang', name: 'Wah! Cikgu' })
  await mkUser({ username: 'lk.plain', name: 'Alixbaba 1000 Cikgu' })
  const q = async (s) => (await api('GET', `${U}?q=${encodeURIComponent(s)}`, { cookie: a.token })).body.items.map((u) => u.username).sort()
  assert.deepEqual(await q('100%'), ['lk.pct'])
  assert.deepEqual(await q('ali_baba'), ['lk.under'])
  assert.deepEqual(await q('wah!'), ['lk.bang'])
  assert.deepEqual(await q('!%'), [])
  assert.deepEqual(await q('!'), ['lk.bang'])
})

test('PUT roles: a protected direct role hidden behind a higher-ranked one still blocks a manager, not the owner', async () => {
  const m = await manager('kawalan-kelas', 'pkhem')
  const app = await appId('kawalan-kelas')
  // a non-protected role that outranks the protected pemilik, so getDirectRole sees only it
  const hi = await db.run("INSERT INTO app_roles (app_id, role_key, label, role_rank, protected) VALUES (?, 'tinggi', 'Tinggi', 500, 0)", [app])
  const t = await mkUser({ username: 'two.roles' })
  const at = new Date().toISOString()
  for (const rid of [hi.lastInsertId, await roleId('kawalan-kelas', 'pemilik')]) {
    await db.run('INSERT INTO user_roles (user_id, app_role_id, granted_at) VALUES (?, ?, ?)', [t.id, rid, at])
  }
  assert.equal((await db.all('SELECT 1 FROM user_roles WHERE user_id = ?', [t.id])).length, 2)
  const r = await api('PUT', `${U}/${t.id}/roles/kawalan-kelas`, { cookie: m.token, body: { roleKey: 'guru' } })
  assert.equal(r.status, 403)
  assert.equal(r.body.code, 'protected_role')
  assert.equal((await db.all('SELECT 1 FROM user_roles WHERE user_id = ?', [t.id])).length, 2, 'nothing was wiped')
  const o = await owner()
  assert.equal((await api('PUT', `${U}/${t.id}/roles/kawalan-kelas`, { cookie: o.token, body: { roleKey: 'guru' } })).status, 200)
})

test('enable: a pentadbir cannot re-enable a protected-role holder; the owner can', async () => {
  const t = await mkUser({ username: 'en.owner', status: 'disabled', roles: [['direktori', 'pemilik']] })
  const p = await pentadbir()
  const r = await api('POST', `${U}/${t.id}/enable`, { cookie: p.token })
  assert.equal(r.status, 403)
  assert.equal(r.body.code, 'protected_role')
  assert.equal((await db.get('SELECT status FROM users WHERE id = ?', [t.id])).status, 'disabled')
  const o = await owner()
  assert.equal((await api('POST', `${U}/${t.id}/enable`, { cookie: o.token })).status, 200)
})

test('UserRow.roles lists a role once even when several groups map it', async () => {
  const a = await pentadbir()
  const u = await mkUser({ username: 'dup.groups' })
  const rid = await roleId('kawalan-kelas', 'ketua')
  for (const n of ['Dup A', 'Dup B']) {
    const g = await db.run('INSERT INTO teacher_groups (name, created_at) VALUES (?, ?)', [n, new Date().toISOString()])
    await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, u.id])
    await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, rid])
  }
  const r = await api('GET', `${U}?q=dup.groups`, { cookie: a.token })
  assert.deepEqual(r.body.items[0].roles.map((x) => `${x.clientId}-${x.roleKey}-${x.source}`), ['kawalan-kelas-ketua-group'])
})

test('revoke recorder keeps the real module exports and still records calls', async () => {
  const revokeMod = await import('../../../oidc/revoke.js') // dynamic: resolved after the hook is registered
  assert.equal(typeof revokeMod.revokeClient, 'function')
  const before = revoked().length
  await revokeMod.revokeUser(7, { tx: {} })
  assert.deepEqual(revoked().at(-1), { userId: 7, hasTx: true })
  assert.equal(revoked().length, before + 1)
})
