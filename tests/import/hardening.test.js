// D-IMP-1 / T13 review: origin-based merge, credential shield, row validation, temp expiry, audit, legacy-id identity,
// leftover claim races, revoke on replace.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { api, KK_VEC, LAP_VEC, adminSession, config, db, encryptBundle, fixtureDb, get, kk, mkUser, newCode, ownerSession, post, sessionFor, tmpPath, userByName } from './helpers.js'
import { decrypt, encrypt } from '../../lib/secrets.js'
import { TEMP_PASSWORD_DAYS } from '../../config.js'
import { createSession } from '../../queries/sessions.js'
import { findAppRole, setDirectRole } from '../../queries/roles.js'

const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const EVIL = '$argon2id$v=19$m=4194304,t=1,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g'
const U = (o) => ({
  legacy_id: 1, username: 'x', name: 'X', role: 'guru', disabled: false, password_hash: KK_VEC.phc,
  password_changed_at: '2026-01-01T00:00:00.000Z', must_change_password: false, totp_secret: null, totp_last_step: null, ...o,
})
const bundleOf = (clientId, code, users) =>
  encryptBundle({ format: 'direktori-import/1', app: clientId, exported_at: new Date().toISOString(), users }, code)
async function imp(token, clientId, users, path = 'imports/confirm') {
  const code = await newCode(token, clientId)
  return post(path, token, { clientId, code, bundle: bundleOf(clientId, code, users) })
}
const NEWER = '2026-12-01T00:00:00.000Z'
const auditOf = (id) => db.all("SELECT action, detail FROM audit_log WHERE target_type = 'user' AND target_id = ? ORDER BY id", [String(id)])
const byId = (id) => db.get('SELECT * FROM users WHERE id = ?', [id])

let admin
test('setup', async () => {
  admin = await adminSession()
})

test('B1: a directory-created account is only linked; its credentials never change', async () => {
  const u = await mkUser({ username: 'dir.guru', name: 'Dir Guru' })
  const before = await byId(u.id)
  let r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 1, username: 'dir.guru', name: 'Dir Guru' })])
  assert.equal(r.body.summary.linked, 1)
  r = await imp(admin.token, 'laporan', [U({ legacy_id: 1, username: 'dir.guru', name: 'Dir Guru', password_hash: LAP_VEC.phc, password_changed_at: NEWER, totp_secret: B32, totp_last_step: 1 })])
  assert.deepEqual([r.body.summary.linked, r.body.summary.merged], [1, 0])
  const after = await byId(u.id)
  assert.deepEqual([after.password_hash, after.totp_enabled, after.password_changed_at], [before.password_hash, 0, before.password_changed_at])
})

test('B1/B5/B4/revoke: an import-created account is merged, audited, its sessions end, temp expiry set', async () => {
  let r = await imp(admin.token, 'laporan', [U({ legacy_id: 2, username: 'imp.guru', name: 'Imp Guru', password_hash: LAP_VEC.phc, password_changed_at: '2026-02-01T00:00:00.000Z' })])
  assert.equal(r.body.summary.new, 1)
  const u = await userByName('imp.guru')
  assert.equal(u.origin, 'import')
  const created = await auditOf(u.id)
  assert.deepEqual(created.map((a) => [a.action, JSON.parse(a.detail)]), [['user.created', { via: 'import', clientId: 'laporan' }]])
  await createSession(db, { userId: u.id, stage: 'full', amr: ['pwd'] })
  const sess = await sessionFor([]) // unrelated session must survive
  r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 2, username: 'imp.guru', name: 'Imp Guru', password_changed_at: NEWER, must_change_password: true, totp_secret: B32, totp_last_step: 3 })])
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.summary.merged, 1)
  const after = await userByName('imp.guru')
  assert.equal(after.password_hash, KK_VEC.phc)
  assert.equal(decrypt(after.totp_secret_enc, config.keys.totp), B32)
  const exp = Date.parse(after.temp_password_expires_at)
  assert.ok(Math.abs(exp - (Date.now() + TEMP_PASSWORD_DAYS * 86400000)) < 60000, after.temp_password_expires_at)
  const log = await auditOf(u.id)
  const upd = log.find((a) => a.action === 'user.updated')
  assert.deepEqual(JSON.parse(upd.detail), { via: 'import', clientId: 'kawalan-kelas', replaced: ['password', 'totp'] })
  assert.ok(!JSON.stringify(log).includes(B32) && !JSON.stringify(log).includes('argon2'))
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [u.id])).n, 0)
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [sess.user.id])).n, 1)
  // adoption of TOTP only: reported in totpSourceChanged
  await imp(admin.token, 'laporan', [U({ legacy_id: 3, username: 'adopt.guru', name: 'Adopt Guru', password_changed_at: '2026-01-05T00:00:00.000Z' })])
  r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 3, username: 'adopt.guru', name: 'Adopt Guru', password_changed_at: '2026-01-01T00:00:00.000Z', password_hash: LAP_VEC.phc, totp_secret: B32, totp_last_step: 1 })])
  const a = await userByName('adopt.guru')
  assert.equal(r.body.summary.totpSourceChanged.length, 1)
  assert.deepEqual([r.body.summary.totpSourceChanged[0].adopted, r.body.summary.totpSourceChanged[0].keptFrom], [true, 'kawalan-kelas'])
  assert.equal(a.totp_enabled, 1)
})

test('keptFrom names the app the kept credentials came from', async () => {
  await imp(admin.token, 'laporan', [U({ legacy_id: 4, username: 'kept.guru', name: 'Kept Guru', password_changed_at: '2026-03-01T00:00:00.000Z' })])
  await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 4, username: 'kept.guru', name: 'Kept Guru', password_hash: LAP_VEC.phc, password_changed_at: '2026-04-01T00:00:00.000Z' })])
  // laporan re-export, older than what KK put in: kept credentials came from kawalan-kelas
  const r = await imp(admin.token, 'laporan', [U({ legacy_id: 4, username: 'kept.guru', name: 'Kept Guru', password_changed_at: '2026-03-01T00:00:00.000Z' })])
  assert.deepEqual(r.body.summary.passwordKeptFrom.map((x) => x.keptFrom), ['kawalan-kelas'])
})

test('B2: import never changes credentials of directory admins or protected-role holders (owner or pentadbir importing)', async () => {
  const owner = await ownerSession()
  const victim = await sessionFor([['direktori', 'pentadbir']])
  const holder = await userByName((await mkUser({ username: 'holder.kk', name: 'Holder Kk' })).username)
  await db.run("UPDATE users SET origin = 'import' WHERE id IN (?, ?, ?)", [owner.user.id, victim.user.id, holder.id])
  const kkOwner = await findAppRole(db, 'kawalan-kelas', 'pemilik')
  const app = await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")
  await setDirectRole(db, { userId: holder.id, appId: app.id, roleId: kkOwner.id })
  const targets = [owner.user, victim.user, holder]
  const snap = new Map()
  for (const t of targets) snap.set(t.id, await byId(t.id))
  for (const [i, t] of targets.entries()) {
    const cur = await byId(t.id)
    await imp(owner.token, 'laporan', [U({ legacy_id: 800 + i, username: cur.username, name: cur.name, password_hash: LAP_VEC.phc, password_changed_at: '2026-01-02T00:00:00.000Z', role: 'normal' })])
    const r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 800 + i, username: cur.username, name: cur.name, password_changed_at: NEWER, totp_secret: B32, totp_last_step: 1, role: 'guru' })])
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.summary.merged, 0)
    const after = await byId(t.id)
    const was = snap.get(t.id)
    assert.deepEqual([after.password_hash, after.password_changed_at, after.totp_enabled, after.totp_secret_enc], [was.password_hash, was.password_changed_at, was.totp_enabled, was.totp_secret_enc], cur.username)
    assert.ok(await db.get('SELECT 1 AS x FROM user_app_links l JOIN apps a ON a.id = l.app_id WHERE l.user_id = ? AND a.client_id = ?', [t.id, 'kawalan-kelas']), 'still linked')
  }
  // the owner importing over the owner
  const r = await imp(owner.token, 'kawalan-kelas', [U({ legacy_id: 899, username: (await byId(owner.user.id)).username, name: (await byId(owner.user.id)).name, password_changed_at: NEWER })])
  assert.equal(r.body.summary.merged, 0)
  assert.equal((await byId(owner.user.id)).password_hash, snap.get(owner.user.id).password_hash)
})

test('B2: leftover link never replaces credentials of a shielded or directory account', async () => {
  const victim = await sessionFor([['direktori', 'pentadbir']])
  await db.run("UPDATE users SET origin = 'import' WHERE id = ?", [victim.user.id])
  await imp(admin.token, 'laporan', [U({ legacy_id: 810, username: (await byId(victim.user.id)).username, name: (await byId(victim.user.id)).name })])
  await mkUser({ username: 'lo.other', name: 'Lo Other' })
  await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 811, username: 'lo.other', name: 'Nama Berbeza Sekali', password_hash: LAP_VEC.phc, password_changed_at: NEWER, totp_secret: B32, totp_last_step: 1 })])
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 811)
  const owner = await ownerSession() // a non-owner admin may not link into protected holders; the owner may, and still changes nothing
  const before = await byId(victim.user.id)
  const r = await post(`import-leftovers/${left.id}/link`, owner.token, { userId: victim.user.id })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const after = await byId(victim.user.id)
  assert.deepEqual([after.password_hash, after.totp_enabled], [before.password_hash, before.totp_enabled])
  assert.equal((await db.get('SELECT payload_enc FROM import_leftovers WHERE id = ?', [left.id])).payload_enc, null)
})

test('B3: row validation rejects the whole bundle as bundle_corrupt', async () => {
  const soon = new Date(Date.now() + 3600e3).toISOString()
  const cases = {
    'argon2 m too large': { password_hash: EVIL },
    'argon2 t too large': { password_hash: KK_VEC.phc.replace(/t=\d+/, 't=11') },
    'argon2 p too large': { password_hash: KK_VEC.phc.replace(/p=\d+/, 'p=9') },
    'not a phc': { password_hash: 'plain' },
    'hash too long': { password_hash: `${KK_VEC.phc}${'A'.repeat(260)}` },
    'bad date': { password_changed_at: 'not a date' },
    'future date': { password_changed_at: soon },
    'empty name': { name: '  ' },
    'long role': { role: 'r'.repeat(33) },
    'long username': { username: 'u'.repeat(256) },
    'long name': { name: 'n'.repeat(256) },
    'short totp': { totp_secret: 'AA', totp_last_step: 1 },
    'huge totp': { totp_secret: 'A'.repeat(300), totp_last_step: 1 },
    'legacy id too big': { legacy_id: 2 ** 31 },
    'step too big': { totp_secret: B32, totp_last_step: 9e15 },
  }
  for (const [label, o] of Object.entries(cases)) {
    const r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 5, username: 'val.guru', name: 'Val Guru', ...o })], 'imports/preview')
    assert.deepEqual([r.status, r.body.code], [400, 'bundle_corrupt'], label)
  }
  const many = Array.from({ length: 5001 }, (_, i) => U({ legacy_id: i + 1, username: `m${i}`, name: 'M' }))
  const r = await imp(admin.token, 'kawalan-kelas', many, 'imports/preview')
  assert.deepEqual([r.status, r.body.code], [400, 'bundle_corrupt'])
  assert.equal(await userByName('val.guru'), null)
  // date is stored normalised
  const ok = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 6, username: 'norm.guru', name: 'Norm Guru', password_changed_at: '2026-05-05' })])
  assert.equal(ok.status, 201)
  assert.equal((await userByName('norm.guru')).password_changed_at, '2026-05-05T00:00:00.000Z')
})

test('B6: a legacy-id match with a different username and name is a name_mismatch leftover; hash untouched', async () => {
  await mkUser({ username: 'p3.target', name: 'Target Tiga' })
  await imp(admin.token, 'laporan', [U({ legacy_id: 903, username: 'p3.target', name: 'Target Tiga', role: 'normal' })])
  await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 903, username: 'p3.target', name: 'Target Tiga' })])
  const before = await userByName('p3.target')
  const r = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 903, username: 'someone.else', name: 'Orang Lain Langsung', password_hash: LAP_VEC.phc, password_changed_at: NEWER })])
  assert.equal(r.body.summary.leftover, 1)
  const lo = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 903)
  assert.equal(lo.reason, 'name_mismatch')
  assert.equal((await userByName('p3.target')).password_hash, before.password_hash)
  // same username, other name: still the same person
  const ok = await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 903, username: 'p3.target', name: 'Nama Lain', password_changed_at: NEWER })], 'imports/preview')
  assert.equal(ok.body.rows[0].outcome, 'linked')
})

test('B7: racing leftover actions: exactly one wins, the rest are 409 leftover_resolved; payload cleared', async () => {
  await mkUser({ username: 'race.x', name: 'Bukan Sama' })
  await imp(admin.token, 'laporan', [U({ legacy_id: 960, username: 'race.x', name: 'Lain Nama', role: 'normal' })])
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 960)
  const t1 = await mkUser({ username: 'race.t1', name: 'T1' })
  const t2 = await mkUser({ username: 'race.t2', name: 'T2' })
  const rr = await Promise.all([
    post(`import-leftovers/${left.id}/link`, admin.token, { userId: t1.id }),
    post(`import-leftovers/${left.id}/link`, admin.token, { userId: t2.id }),
    post(`import-leftovers/${left.id}/ignore`, admin.token, {}),
    post(`import-leftovers/${left.id}/create`, admin.token, { username: 'race.new' }),
  ])
  const ok = rr.filter((r) => r.status === 200)
  assert.equal(ok.length, 1, rr.map((r) => `${r.status}:${r.body.code}`).join(' '))
  for (const r of rr.filter((r) => r.status !== 200)) assert.deepEqual([r.status, r.body.code], [409, 'leftover_resolved'])
  assert.equal((await db.get('SELECT payload_enc FROM import_leftovers WHERE id = ?', [left.id])).payload_enc, null)
  assert.equal((await post('import-leftovers/999999/ignore', admin.token, {})).status, 404)
})

test('B5: leftover "create" audits user.created via import and keeps origin=import with a temp expiry', async () => {
  await imp(admin.token, 'laporan', [U({ legacy_id: 970, username: 'Nama Salah!', name: 'Rina Z', role: 'normal', must_change_password: true, password_changed_at: '2020-01-01T00:00:00.000Z' })])
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 970)
  const r = await post(`import-leftovers/${left.id}/create`, admin.token, { username: 'rina.z' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const u = await userByName('rina.z')
  assert.equal(u.origin, 'import')
  assert.ok(Date.parse(u.temp_password_expires_at) > Date.now())
  assert.deepEqual(JSON.parse((await auditOf(u.id)).find((a) => a.action === 'user.created').detail), { via: 'import', clientId: 'laporan' })
})

test('export scripts: default out under /tmp, mode 0600, never overwrite', async () => {
  const out = tmpPath('exists.bundle')
  writeFileSync(out, 'keep')
  const dbPath = fixtureDb('kk', [{ id: 1, username: 'a', name: 'A', role: 'guru', changed: '2026-01-01T00:00:00.000Z' }])
  const env = { APP_DB_PATH: dbPath, APP_SECRET: KK_VEC.app_secret_value }
  await assert.rejects(kk.main(['--code', 'A'.repeat(43), '--out', out], env, () => {}), /already exists/)
  assert.equal(readFileSync(out, 'utf8'), 'keep')
  const fresh = tmpPath('fresh.bundle')
  await kk.main(['--code', 'A'.repeat(43), '--out', fresh], env, () => {})
  assert.equal(statSync(fresh).mode & 0o777, 0o600)
})

async function groupAdmin(username) {
  await imp(admin.token, 'kawalan-kelas', [U({ legacy_id: 1201 + username.length, username, name: 'Group Admin' })])
  const x = await userByName(username)
  const role = await findAppRole(db, 'direktori', 'pentadbir')
  const g = await api('POST', '/api/admin/groups', { cookie: admin.token, body: { name: `Pentadbir ${username}` } })
  const gid = g.body.group?.id ?? g.body.id
  assert.equal((await api('PUT', `/api/admin/groups/${gid}/roles`, { cookie: admin.token, body: { appRoleIds: [role.id] } })).status, 200)
  assert.equal((await api('POST', `/api/admin/groups/${gid}/members`, { cookie: admin.token, body: { userIds: [x.id] } })).status, 200)
  return x
}

test('D-IMP-1: a directory role held through a GROUP shields the account on confirm', async () => {
  const x = await groupAdmin('grp.admin')
  const before = await byId(x.id)
  const r = await imp(admin.token, 'laporan', [U({ legacy_id: 1201 + 'grp.admin'.length, username: 'grp.admin', name: 'Group Admin', password_hash: LAP_VEC.phc, password_changed_at: NEWER, totp_secret: B32, totp_last_step: 1 })])
  assert.deepEqual([r.body.summary.linked, r.body.summary.merged], [1, 0], JSON.stringify(r.body))
  const after = await byId(x.id)
  assert.deepEqual([after.password_hash, after.totp_secret_enc, after.totp_enabled], [before.password_hash, before.totp_secret_enc, before.totp_enabled])
})

test('D-IMP-1: a directory role held through a GROUP shields the account on leftover link', async () => {
  const x = await groupAdmin('grp.admin2')
  const before = await byId(x.id)
  await mkUser({ username: 'zz.nobody', name: 'Zz Nobody' })
  await imp(admin.token, 'laporan', [U({ legacy_id: 5551, username: 'zz.nobody', name: 'Nama Lain Sekali', password_hash: LAP_VEC.phc, password_changed_at: NEWER, totp_secret: B32, totp_last_step: 1 })])
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 5551)
  const owner = await ownerSession()
  const r = await post(`import-leftovers/${left.id}/link`, owner.token, { userId: x.id })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const after = await byId(x.id)
  assert.deepEqual([after.password_hash, after.totp_secret_enc, after.totp_enabled], [before.password_hash, before.totp_secret_enc, before.totp_enabled])
})

test('hostile leftover payload is re-validated: create is 400 bundle_corrupt and the leftover stays open', async () => {
  await imp(admin.token, 'laporan', [U({ legacy_id: 5561, username: 'Nama Salah!', name: 'Hostile', role: 'normal' })])
  const left = (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === 5561)
  const payload = { password_hash: EVIL, password_changed_at: 'garbage', must_change_password: false, totp_secret: null, totp_last_step: null, disabled: false }
  await db.run('UPDATE import_leftovers SET payload_enc = ? WHERE id = ?', [encrypt(JSON.stringify(payload), config.keys.leftovers), left.id])
  const r = await post(`import-leftovers/${left.id}/create`, admin.token, { username: 'hostile.x' })
  assert.deepEqual([r.status, r.body.code], [400, 'bundle_corrupt'])
  const raw = await db.get('SELECT resolved_at FROM import_leftovers WHERE id = ?', [left.id])
  assert.equal(raw.resolved_at, null)
  assert.ok(!(await userByName('hostile.x')))
})
