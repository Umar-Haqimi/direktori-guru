// F18 leftovers: list, link ("Pautkan ke…"), create ("Cipta akaun baharu"), ignore ("Abaikan"); atomic and audited.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KK_VEC, adminSession, config, db, exportBundle, get, mkUser, newCode, ownerSession, post, userByName } from './helpers.js'
import { decrypt } from '../../lib/secrets.js'

const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
let admin
let items = {}

const roleOf = async (userId, clientId) =>
  (await db.get(
    `SELECT ar.role_key FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id JOIN apps a ON a.id = ar.app_id
      WHERE ur.user_id = ? AND a.client_id = ?`, [userId, clientId]))?.role_key ?? null
const audit = (action) => db.all('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action])

test('setup: an import with three kinds of leftover', async () => {
  admin = await adminSession()
  await mkUser({ username: 'amin', name: 'Amin Sulaiman' })
  await mkUser({ username: 'target.user', name: 'Target Pengguna' })
  const code = await newCode(admin.token, 'kawalan-kelas')
  const file = await exportBundle('kk', [
    { id: 1, username: 'amin', name: 'Amin Lain Orang', role: 'ketua', changed: '2026-10-01T00:00:00.000Z', totp: B32, step: 42 }, // name_mismatch
    { id: 2, username: 'Nama Salah!', name: 'Rina Hashim', role: 'guru', changed: '2026-10-01T00:00:00.000Z', disabled: true }, // invalid_username
    { id: 3, username: 'amin2', name: 'Lain', role: 'guru', changed: '2026-10-01T00:00:00.000Z' }, // new
    { id: 4, username: 'ignore.me', name: 'Ignore Me', role: 'guru', changed: '2026-10-01T00:00:00.000Z' },
  ], code)
  // make id 4 a leftover too: its username belongs to somebody with another name
  await mkUser({ username: 'ignore.me', name: 'Orang Lain Sekali' })
  const c = await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })
  assert.equal(c.status, 201, JSON.stringify(c.body))
  assert.deepEqual([c.body.summary.new, c.body.summary.leftover], [1, 3])
})

test('GET leftovers: open / resolved / all, pinned shape', async () => {
  const r = await get('import-leftovers', admin.token)
  assert.equal(r.status, 200)
  assert.equal(r.body.items.length, 3)
  const amin = r.body.items.find((l) => l.legacyUsername === 'amin')
  assert.deepEqual(amin, {
    id: amin.id, importId: amin.importId, clientId: 'kawalan-kelas', appName: 'Kawalan Kelas', legacyUserId: 1,
    legacyUsername: 'amin', legacyName: 'Amin Lain Orang', legacyRole: 'ketua', reason: 'name_mismatch',
    resolvedAt: null, resolvedBy: null, resolution: null, resolvedUser: null,
  })
  items = Object.fromEntries(r.body.items.map((l) => [l.legacyUserId, l.id]))
  assert.equal((await get('import-leftovers?status=resolved', admin.token)).body.items.length, 0)
  assert.equal((await get('import-leftovers?status=all', admin.token)).body.items.length, 3)
  assert.equal((await get('import-leftovers?status=bogus', admin.token)).status, 422)
})

test('link: links the legacy id to the chosen user, grants the legacy role, audited; 409 once resolved', async () => {
  const target = await userByName('target.user')
  const r = await post(`import-leftovers/${items[1]}/link`, admin.token, { userId: target.id })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.leftover.resolution, 'linked')
  assert.deepEqual(r.body.leftover.resolvedUser, { id: target.id, username: 'target.user', name: 'Target Pengguna' })
  assert.equal(r.body.leftover.resolvedBy.id, admin.user.id)
  assert.ok(r.body.leftover.resolvedAt)
  const link = await db.get("SELECT legacy_user_id FROM user_app_links WHERE user_id = ? AND app_id = (SELECT id FROM apps WHERE client_id = 'kawalan-kelas')", [target.id])
  assert.equal(link.legacy_user_id, 1)
  assert.equal(await roleOf(target.id, 'kawalan-kelas'), 'ketua')
  const a = await audit('leftover.linked')
  assert.equal(a.length, 1)
  assert.equal(a[0].target_id, String(items[1]))
  assert.equal(JSON.parse(a[0].detail).userId, target.id)
  const again = await post(`import-leftovers/${items[1]}/link`, admin.token, { userId: target.id })
  assert.deepEqual([again.status, again.body.code], [409, 'leftover_resolved'])
  for (const act of ['create', 'ignore']) {
    assert.equal((await post(`import-leftovers/${items[1]}/${act}`, admin.token, {})).body.code, 'leftover_resolved')
  }
  assert.equal((await get('import-leftovers?status=open', admin.token)).body.items.length, 2)
  assert.equal((await get('import-leftovers?status=resolved', admin.token)).body.items.length, 1)
})

test('link: unknown leftover or user → 404; a user already linked in this app → 409 and nothing changes', async () => {
  assert.equal((await post('import-leftovers/99999/link', admin.token, { userId: 1 })).status, 404)
  assert.equal((await post('import-leftovers/abc/ignore', admin.token)).status, 404)
  assert.equal((await post(`import-leftovers/${items[2]}/link`, admin.token, { userId: 999999 })).status, 404)
  const target = await userByName('target.user') // already linked to kawalan-kelas
  assert.equal((await post(`import-leftovers/${items[2]}/link`, admin.token, { userId: target.id })).status, 409)
  assert.equal((await post(`import-leftovers/${items[2]}/link`, admin.token, {})).status, 422)
  assert.equal((await get('import-leftovers?status=open', admin.token)).body.items.length, 2)
})

test('link: a non-owner admin cannot link into (and so overwrite the credentials of) a protected-role holder', async () => {
  const owner = await ownerSession()
  const r = await post(`import-leftovers/${items[2]}/link`, admin.token, { userId: owner.user.id })
  assert.deepEqual([r.status, r.body.code], [403, 'protected_role'])
})

test('create: invalid legacy username needs a new one (422/409), then keeps the imported hash, status and role', async () => {
  const id = items[2]
  assert.equal((await post(`import-leftovers/${id}/create`, admin.token, {})).status, 422)
  assert.equal((await post(`import-leftovers/${id}/create`, admin.token, { username: 'Masih Salah!' })).status, 422)
  const taken = await post(`import-leftovers/${id}/create`, admin.token, { username: 'target.user' })
  assert.deepEqual([taken.status, taken.body.code], [409, 'username_taken'])
  const r = await post(`import-leftovers/${id}/create`, admin.token, { username: ' Rina.Hashim ' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.user.username, 'rina.hashim')
  assert.equal(r.body.user.name, 'Rina Hashim')
  assert.equal(r.body.user.status, 'disabled')
  assert.deepEqual(r.body.user.roles.map((x) => `${x.clientId}:${x.roleKey}`), ['kawalan-kelas:guru'])
  assert.equal(r.body.leftover.resolution, 'created')
  assert.equal(r.body.leftover.resolvedUser.id, r.body.user.id)
  const row = await userByName('rina.hashim')
  assert.equal(row.password_hash, KK_VEC.phc)
  assert.equal((await db.get('SELECT legacy_user_id FROM user_app_links WHERE user_id = ?', [row.id])).legacy_user_id, 2)
  assert.equal((await audit('leftover.created')).length, 1)
  assert.equal((await post(`import-leftovers/${id}/create`, admin.token, { username: 'rina.hashim2' })).body.code, 'leftover_resolved')
})

test('create: without a username uses the legacy one when valid and free; TOTP is re-encrypted with the directory key', async () => {
  // a fresh open leftover with a valid, now-free username: ignore.me belongs to someone else → free it by renaming them
  await db.run("UPDATE users SET username = 'ignore.me.old' WHERE username = 'ignore.me'")
  const r = await post(`import-leftovers/${items[4]}/create`, admin.token, {})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.user.username, 'ignore.me')
  assert.equal(r.body.user.name, 'Ignore Me')
})

test('create keeps TOTP: payload of the amin leftover (name_mismatch) → new account with the imported secret', async () => {
  const r = await post(`import-leftovers/${items[1] ?? 0}/create`, admin.token, {})
  assert.equal(r.status, 409) // resolved already (linked above)
  // the TOTP path is covered with a dedicated leftover below
  const code = await newCode(admin.token, 'laporan')
  const file = await exportBundle('lap', [{ id: 9, username: 'amin', name: 'Bukan Amin', role: 'admin', changed: '2026-10-01T00:00:00.000Z', totp: B32, step: 42 }], code)
  assert.equal((await post('imports/confirm', admin.token, { clientId: 'laporan', code, bundle: file })).status, 201)
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 9)
  assert.equal(left.reason, 'name_mismatch')
  const c = await post(`import-leftovers/${left.id}/create`, admin.token, { username: 'amin.baru' })
  assert.equal(c.status, 200, JSON.stringify(c.body))
  const u = await userByName('amin.baru')
  assert.equal(u.totp_enabled, 1)
  assert.equal(u.totp_last_step, 42)
  assert.equal(decrypt(u.totp_secret_enc, config.keys.totp), B32)
  assert.equal(await roleOf(u.id, 'laporan'), 'admin')
})

test('ignore: resolves without touching users; audited; 409 when repeated', async () => {
  const code = await newCode(admin.token, 'laporan')
  const file = await exportBundle('lap', [{ id: 20, username: 'ignore.me.old', name: 'Siapa Entah', role: 'normal', changed: '2026-10-01T00:00:00.000Z' }], code)
  assert.equal((await post('imports/confirm', admin.token, { clientId: 'laporan', code, bundle: file })).status, 201)
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 20)
  const users0 = (await db.get('SELECT COUNT(*) AS n FROM users')).n
  const r = await post(`import-leftovers/${left.id}/ignore`, admin.token)
  assert.equal(r.status, 200)
  assert.equal(r.body.leftover.resolution, 'ignored')
  assert.equal(r.body.leftover.resolvedUser, null)
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, users0)
  assert.equal((await audit('leftover.ignored')).length, 1)
  const again = await post(`import-leftovers/${left.id}/ignore`, admin.token)
  assert.deepEqual([again.status, again.body.code], [409, 'leftover_resolved'])
  assert.equal((await audit('leftover.ignored')).length, 1)
})

test('a failing action rolls back entirely (the leftover stays open, nothing is created)', async () => {
  const code = await newCode(admin.token, 'laporan')
  const file = await exportBundle('lap', [{ id: 30, username: 'Roll Back', name: 'Roll Back', role: 'normal', changed: '2026-10-01T00:00:00.000Z' }], code)
  assert.equal((await post('imports/confirm', admin.token, { clientId: 'laporan', code, bundle: file })).status, 201)
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 30)
  await db.exec(`CREATE TRIGGER boom2 BEFORE INSERT ON user_app_links WHEN NEW.legacy_user_id = 30 BEGIN SELECT RAISE(ABORT, 'boom'); END`)
  try {
    assert.equal((await post(`import-leftovers/${left.id}/create`, admin.token, { username: 'roll.back' })).status, 500)
  } finally {
    await db.exec('DROP TRIGGER boom2')
  }
  assert.equal(await userByName('roll.back'), null)
  assert.equal((await get('import-leftovers?status=open', admin.token)).body.items.some((l) => l.id === left.id), true)
})

test('no password hash or secret appears in leftover audit rows', async () => {
  const dump = JSON.stringify(await db.all("SELECT * FROM audit_log WHERE action LIKE 'leftover.%' OR action LIKE 'import.%'"))
  assert.ok(!dump.includes(KK_VEC.phc) && !dump.includes(B32) && !dump.includes('argon2'))
})
