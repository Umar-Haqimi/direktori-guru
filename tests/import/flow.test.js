// F18: code → preview → confirm, matching outcomes (trap 8), credentials kept (traps 9, 10), checks in order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUNDLE_VEC, KK_VEC, LAP_VEC, VECTOR_PASSWORD, adminSession, api, config, db, exportBundle, get, importCodeLimiter, mkUser,
  newCode, ownerSession, post, sha256Hex, userByName, encryptBundle, sessionFor,
} from './helpers.js'
import { decrypt } from '../../lib/secrets.js'
import { needsRehash, parsePhc } from '../../lib/passwords.js'
import { IMPORT_CODE_TTL_MS, RATE_LIMITS } from '../../config.js'
import { login } from '../auth/helpers.js'

const B32_A = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const B32_B = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U'
const B32_C = 'ORSXG5DTORSXG5DTORSXG5DTORSXG5DT'

const linkOf = (userId, clientId) =>
  db.get('SELECT l.legacy_user_id FROM user_app_links l JOIN apps a ON a.id = l.app_id WHERE l.user_id = ? AND a.client_id = ?', [userId, clientId])
const roleOf = async (username, clientId) =>
  (await db.get(
    `SELECT ar.role_key FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id JOIN apps a ON a.id = ar.app_id
      JOIN users u ON u.id = ur.user_id WHERE u.username = ? AND a.client_id = ?`, [username, clientId]))?.role_key ?? null
const counts = (o) => ({ new: o.new, linked: o.linked, merged: o.merged, leftover: o.leftover })
const preCount = async () => (await db.get('SELECT COUNT(*) AS n FROM users')).n

let admin
const state = {}

test('setup: directory-created accounts that exist before the first import', async () => {
  admin = await adminSession()
  await mkUser({ username: 'siti.aminah', name: 'Siti Aminah bt Yusof' })
  await mkUser({ username: 'ahmad', name: 'Ahmad Rahman' })
  await mkUser({ username: 'razak', name: 'Razak  Ismail' })
})

test('codes: 43-char base64url, hash only stored, TTL = IMPORT_CODE_TTL_MS, bound to the app, 404 for unknown/directory app', async () => {
  const before = Date.now()
  const r = await post('imports/codes', admin.token, { clientId: 'laporan' })
  assert.equal(r.status, 201)
  assert.match(r.body.code, /^[A-Za-z0-9_-]{43}$/)
  const exp = Date.parse(r.body.expiresAt)
  assert.ok(Math.abs(exp - (before + IMPORT_CODE_TTL_MS)) < 5000)
  const row = await db.get('SELECT * FROM import_codes WHERE code_hash = ?', [sha256Hex(r.body.code)])
  assert.ok(row && row.used_at === null)
  const all = JSON.stringify(await db.all('SELECT * FROM import_codes'))
  assert.ok(!all.includes(r.body.code), 'plaintext code is never stored')
  assert.equal((await post('imports/codes', admin.token, { clientId: 'nope' })).status, 404)
  assert.equal((await post('imports/codes', admin.token, { clientId: 'direktori' })).status, 404)
  const a = await db.get("SELECT detail FROM audit_log WHERE action = 'import.code_created' ORDER BY id DESC")
  assert.ok(!a.detail.includes(r.body.code))
  state.lapCode = r.body.code
})

test('directory admin only', async () => {
  const guru = await sessionFor([])
  assert.equal((await post('imports/codes', guru.token, { clientId: 'laporan' })).status, 403)
  assert.equal((await get('imports', guru.token)).status, 403)
  assert.equal((await get('import-leftovers', guru.token)).status, 403)
  assert.equal((await post('import-leftovers/1/ignore', guru.token)).status, 403)
  assert.equal((await api('GET', '/api/admin/imports')).status, 401)
  const mgr = await sessionFor([['kawalan-kelas', 'pkhem']]) // an app manager is not a directory admin
  assert.equal((await post('imports/codes', mgr.token, { clientId: 'kawalan-kelas' })).status, 403)
})

const LAP_USERS = [
  { id: 1, username: 'ali.hassan', name: 'Ali Hassan', role: 'normal', changed: '2026-09-01T00:00:00.000Z', totp: B32_A, step: 500 },
  { id: 2, username: 'siti.aminah', name: 'Siti Aminah binti Yusof', role: 'admin', changed: '2026-08-01T00:00:00.000Z' },
  { id: 3, username: 'ahmad', name: 'Ahmad Fauzi', role: 'normal', changed: '2026-08-01T00:00:00.000Z' },
  { id: 4, username: 'Bad Name!', name: 'Bad Name', role: 'normal', changed: '2026-08-01T00:00:00.000Z' },
  { id: 5, username: 'Ali.Hassan', name: 'Ali Hassan', role: 'normal', changed: '2026-08-01T00:00:00.000Z' },
  { id: 6, username: 'nora', name: 'Nora Binti Ali', role: 'admin', changed: '2026-09-15T00:00:00.000Z', totp: B32_C },
]

test('Laporan: preview has exact counts, writes nothing, does not consume the code; confirm applies it', async () => {
  const file = await exportBundle('lap', LAP_USERS, state.lapCode)
  state.lapFile = file
  const users0 = await preCount()
  const p = await post('imports/preview', admin.token, { clientId: 'laporan', code: state.lapCode, bundle: file })
  assert.equal(p.status, 200, JSON.stringify(p.body))
  assert.deepEqual(p.body.counts, { new: 2, linked: 1, merged: 0, leftover: 3 })
  assert.equal(p.body.clientId, 'laporan')
  const by = (n) => p.body.rows.find((r) => r.username === n)
  assert.equal(by('ali.hassan').outcome, 'new')
  assert.equal(by('ali.hassan').user, null)
  assert.equal(by('siti.aminah').outcome, 'linked')
  assert.equal(by('siti.aminah').user.username, 'siti.aminah')
  assert.deepEqual([by('ahmad').outcome, by('ahmad').reason], ['leftover', 'name_mismatch'])
  assert.deepEqual([by('Bad Name!').outcome, by('Bad Name!').reason], ['leftover', 'invalid_username'])
  assert.deepEqual([by('Ali.Hassan').outcome, by('Ali.Hassan').reason], ['leftover', 'duplicate'])
  assert.equal(by('nora').outcome, 'new')
  assert.equal(await preCount(), users0, 'preview creates nothing')
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM imports')).n, 0)
  assert.equal((await db.get('SELECT used_at FROM import_codes WHERE code_hash = ?', [sha256Hex(state.lapCode)])).used_at, null)

  const c = await post('imports/confirm', admin.token, { clientId: 'laporan', code: state.lapCode, bundle: file })
  assert.equal(c.status, 201, JSON.stringify(c.body))
  assert.deepEqual(counts(c.body.summary), { new: 2, linked: 1, merged: 0, leftover: 3 })
  assert.deepEqual(c.body.summary.totpSourceChanged, [])
  assert.deepEqual(c.body.summary.passwordKeptFrom, [])
  assert.equal(await preCount(), users0 + 2)
  state.lapImportId = c.body.importId
})

test('Laporan: users, hashes kept as-is, TOTP re-encrypted with the directory key, links and roles', async () => {
  const ali = await userByName('ali.hassan')
  assert.equal(ali.password_hash, LAP_VEC.phc)
  assert.equal(ali.password_changed_at, '2026-09-01T00:00:00.000Z')
  assert.equal(ali.totp_enabled, 1)
  assert.equal(ali.totp_last_step, 500)
  assert.ok(ali.totp_secret_enc.startsWith('v1.'), 'directory dot format')
  assert.equal(decrypt(ali.totp_secret_enc, config.keys.totp), B32_A)
  assert.equal(ali.status, 'active')
  assert.equal((await linkOf(ali.id, 'laporan')).legacy_user_id, 1)
  assert.equal(await roleOf('ali.hassan', 'laporan'), 'normal')
  const siti = await userByName('siti.aminah')
  assert.equal(siti.password_hash.startsWith('$argon2id'), true)
  assert.notEqual(siti.password_hash, LAP_VEC.phc, 'a linked account keeps the directory credentials')
  assert.equal((await linkOf(siti.id, 'laporan')).legacy_user_id, 2)
  assert.equal(await roleOf('siti.aminah', 'laporan'), 'admin')
  assert.equal(await userByName('ahmad').then((u) => linkOf(u.id, 'laporan')), null)
  assert.equal(await userByName('bad name!'), null)
  assert.equal(await roleOf('nora', 'laporan'), 'admin')
  assert.equal(await userByName('nora').then((u) => u.sub.startsWith('u_')), true)
})

test('leftovers stored with payload encrypted at rest (leftovers key), never plaintext', async () => {
  const rows = await db.all('SELECT * FROM import_leftovers ORDER BY legacy_user_id')
  assert.deepEqual(rows.map((r) => [r.legacy_user_id, r.reason]), [[3, 'name_mismatch'], [4, 'invalid_username'], [5, 'duplicate']])
  for (const r of rows) {
    assert.ok(r.payload_enc.startsWith('v1.'))
    assert.ok(!r.payload_enc.includes('argon2'))
    const payload = JSON.parse(decrypt(r.payload_enc, config.keys.leftovers))
    assert.equal(payload.password_hash, LAP_VEC.phc)
    assert.throws(() => decrypt(r.payload_enc, config.keys.totp))
  }
  const dump = JSON.stringify(await db.all('SELECT * FROM import_leftovers'))
  assert.ok(!dump.includes(LAP_VEC.phc))
})

test('code is single use; the same file is refused as already imported even with the code re-armed', async () => {
  const again = await post('imports/preview', admin.token, { clientId: 'laporan', code: state.lapCode, bundle: state.lapFile })
  assert.deepEqual([again.status, again.body.code], [400, 'import_code_invalid'])
  const users0 = await preCount()
  const used = (await db.get('SELECT * FROM import_codes WHERE code_hash = ?', [sha256Hex(state.lapCode)]))
  assert.ok(used.used_at)
  // re-arm the code (the only way to reach the sha check for the same file) → UNIQUE(app_id, file_sha256) still refuses
  await db.run('UPDATE import_codes SET used_at = NULL WHERE id = ?', [used.id])
  for (const path of ['imports/preview', 'imports/confirm']) {
    const r = await post(path, admin.token, { clientId: 'laporan', code: state.lapCode, bundle: state.lapFile })
    assert.deepEqual([r.status, r.body.code], [409, 'bundle_already_imported'], path)
  }
  assert.equal(await preCount(), users0)
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM imports')).n, 1)
  assert.equal((await db.get('SELECT used_at FROM import_codes WHERE id = ?', [used.id])).used_at, null, 'refusal does not consume the code')
  await db.run('UPDATE import_codes SET used_at = ? WHERE id = ?', [new Date().toISOString(), used.id])
})

const KK_USERS = [
  { id: 10, username: 'ali.hassan', name: 'Ali Hassan', role: 'pkhem', changed: '2026-11-01T00:00:00.000Z', totp: B32_B, step: 900 },
  { id: 11, username: 'nora', name: 'Nora bt Ali', role: 'guru', changed: '2026-01-01T00:00:00.000Z', totp: B32_B },
  { id: 12, username: 'siti.aminah', name: 'Siti Aminah bt. Yusof', role: 'guru', changed: '2026-10-01T00:00:00.000Z' },
  { id: 13, username: 'guru.dua', name: 'Guru Dua', role: 'guru', changed: '2026-10-01T00:00:00.000Z' },
  { id: 14, username: 'baru.guru', name: 'Baru Guru', role: 'ketua', changed: '2026-10-01T00:00:00.000Z', disabled: true, must: true },
  { id: 15, username: 'ahmad', name: 'Ahmad Fauzi', role: 'guru', changed: '2026-10-01T00:00:00.000Z' },
  { id: 16, username: 'razak', name: 'razak ismail', role: 'guru', changed: '2026-10-01T00:00:00.000Z', totp: B32_A },
]

test('Kawalan Kelas after Laporan: merged (newer hash wins, TOTP follows), linked, new, leftover', async () => {
  const code = await newCode(admin.token, 'kawalan-kelas')
  const file = await exportBundle('kk', KK_USERS, code)
  const p = await post('imports/preview', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })
  assert.equal(p.status, 200, JSON.stringify(p.body))
  assert.deepEqual(p.body.counts, { new: 2, linked: 2, merged: 2, leftover: 1 })
  const c = await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })
  assert.equal(c.status, 201, JSON.stringify(c.body))
  const s = c.body.summary
  assert.deepEqual(counts(s), { new: 2, linked: 2, merged: 2, leftover: 1 })

  const ali = await userByName('ali.hassan')
  const nora = await userByName('nora')
  const siti = await userByName('siti.aminah')
  // ali: KK password is newer → KK hash + KK TOTP kept; Laporan authenticator entry stops working
  assert.equal(ali.password_hash, KK_VEC.phc)
  assert.equal(decrypt(ali.totp_secret_enc, config.keys.totp), B32_B)
  assert.equal(ali.totp_last_step, 900)
  // nora: Laporan password is newer → kept, and so is Laporan's TOTP
  assert.equal(nora.password_hash, LAP_VEC.phc)
  assert.equal(decrypt(nora.totp_secret_enc, config.keys.totp), B32_C)
  // siti (directory-created): only linked, her directory credentials are never touched
  assert.notEqual(siti.password_hash, KK_VEC.phc)
  assert.notEqual(siti.password_hash, LAP_VEC.phc)
  const sort = (a) => [...a].sort((x, y) => x.username.localeCompare(y.username))
  assert.deepEqual(sort(s.passwordKeptFrom), sort([
    { userId: ali.id, username: 'ali.hassan', keptFrom: 'kawalan-kelas' },
    { userId: nora.id, username: 'nora', keptFrom: 'laporan' },
  ]))
  assert.deepEqual(sort(s.totpSourceChanged), sort([
    { userId: ali.id, username: 'ali.hassan', name: 'Ali Hassan', keptFrom: 'kawalan-kelas', adopted: false },
    { userId: nora.id, username: 'nora', name: 'Nora Binti Ali', keptFrom: 'laporan', adopted: false },
  ]))
  // links and roles in both apps
  assert.equal((await linkOf(ali.id, 'kawalan-kelas')).legacy_user_id, 10)
  assert.equal((await linkOf(ali.id, 'laporan')).legacy_user_id, 1)
  assert.equal(await roleOf('ali.hassan', 'kawalan-kelas'), 'pkhem')
  assert.equal(await roleOf('ali.hassan', 'laporan'), 'normal')
  // razak: linked → directory credentials kept, no TOTP taken from the bundle
  const razak = await userByName('razak')
  assert.notEqual(razak.password_hash, KK_VEC.phc)
  assert.equal(razak.totp_enabled, 0)
  assert.equal((await linkOf(razak.id, 'kawalan-kelas')).legacy_user_id, 16)
  // new: disabled flag and must-change carried over
  const baru = await userByName('baru.guru')
  assert.deepEqual([baru.status, baru.must_change_password, baru.password_hash], ['disabled', 1, KK_VEC.phc])
  assert.ok(baru.disabled_at)
  assert.equal(await roleOf('baru.guru', 'kawalan-kelas'), 'ketua')
  // history
  const h = await get('imports', admin.token)
  assert.equal(h.status, 200)
  assert.equal(h.body.items.length, 2)
  assert.deepEqual(h.body.items[0].summary, s)
  assert.deepEqual(h.body.items[0].importedBy, { id: admin.user.id, name: (await db.get('SELECT name FROM users WHERE id = ?', [admin.user.id])).name })
  assert.equal(h.body.items[0].clientId, 'kawalan-kelas')
  assert.equal(h.body.items[1].appName, 'Laporan Disiplin')
  const audit = await db.all("SELECT * FROM audit_log WHERE action = 'import.completed' ORDER BY id")
  assert.equal(audit.length, 2)
  assert.deepEqual(JSON.parse(audit[1].detail), { clientId: 'kawalan-kelas', new: 2, linked: 2, merged: 2, leftover: 1 })
})

test('a new export of the same app links by legacy id (even with a changed name) and keeps directory roles', async () => {
  await db.run("UPDATE users SET name = 'Ali H. Renamed' WHERE username = 'ali.hassan'")
  const code = await newCode(admin.token, 'kawalan-kelas')
  const file = await exportBundle('kk', [{ ...KK_USERS[0], role: 'guru', changed: '2026-12-01T00:00:00.000Z' }], code)
  const c = await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })
  assert.equal(c.status, 201)
  assert.deepEqual(counts(c.body.summary), { new: 0, linked: 0, merged: 1, leftover: 0 })
  assert.equal(await roleOf('ali.hassan', 'kawalan-kelas'), 'pkhem', 'no demotion by a re-import')
})

test('imported hash verifies with its own parameters and is rehashed at first sign-in (D-SEC-6, trap 10)', async () => {
  const code = await newCode(admin.token, 'kawalan-kelas')
  const file = await exportBundle('kk', [{ id: 40, username: 'guru.tiga', name: 'Guru Tiga', role: 'guru', changed: '2026-10-01T00:00:00.000Z' }], code)
  assert.equal((await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })).status, 201)
  assert.equal(needsRehash((await userByName('guru.tiga')).password_hash), true)
  const r = await login('guru.tiga', VECTOR_PASSWORD, { ip: '10.7.7.7' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const after = (await userByName('guru.tiga')).password_hash
  assert.equal(needsRehash(after), false)
  assert.equal(parsePhc(after).memory, 65536)
  assert.equal((await login('guru.tiga', 'salah-salah', { ip: '10.7.7.7' })).status, 401)
})

test('check order: code first, then bundle_corrupt / bundle_wrong_app, then already imported', async () => {
  const code = await newCode(admin.token, 'kawalan-kelas')
  const lapCode = await newCode(admin.token, 'laporan')
  const kkFile = await exportBundle('kk', [{ id: 50, username: 'order.test', name: 'Order Test', role: 'guru', changed: '2026-10-01T00:00:00.000Z' }], code)
  const run = async (body) => {
    const r = await post('imports/preview', admin.token, body, '10.8.8.8')
    return [r.status, r.body.code]
  }
  // import_code_invalid: unknown, wrong app, malformed, garbage bundle with a bad code
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code: 'A'.repeat(43), bundle: kkFile }), [400, 'import_code_invalid'])
  assert.deepEqual(await run({ clientId: 'laporan', code, bundle: kkFile }), [400, 'import_code_invalid'], 'code is bound to its app')
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code: '!!', bundle: kkFile }), [400, 'import_code_invalid'])
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code: 'A'.repeat(43), bundle: 'not json' }), [400, 'import_code_invalid'])
  // bundle_corrupt: valid code, garbage / tampered / encrypted with another code
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: 'not json' }), [400, 'bundle_corrupt'])
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: JSON.stringify({ v: 1 }) }), [400, 'bundle_corrupt'])
  const other = await exportBundle('kk', [{ id: 50, username: 'order.test', name: 'Order Test', role: 'guru', changed: '2026-10-01' }], 'B'.repeat(43))
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: other }), [400, 'bundle_corrupt'])
  const t = JSON.parse(kkFile)
  t.data = (t.data[0] === 'A' ? 'B' : 'A') + t.data.slice(1)
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: JSON.stringify(t) }), [400, 'bundle_corrupt'])
  // bundle_wrong_app: a Laporan bundle presented with a valid Kawalan Kelas code
  const lapFile = await exportBundle('lap', [{ id: 1, username: 'order.test', name: 'Order Test', role: 'normal', changed: '2026-10-01' }], code)
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: lapFile }), [400, 'bundle_wrong_app'])
  const lapOk = await exportBundle('lap', [{ id: 1, username: 'order.test', name: 'Order Test', role: 'normal', changed: '2026-10-01' }], lapCode)
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code: lapCode, bundle: lapOk }), [400, 'import_code_invalid'])
  // expired code
  await db.run('UPDATE import_codes SET expires_at = ? WHERE code_hash = ?', [new Date(Date.now() - 1000).toISOString(), sha256Hex(code)])
  assert.deepEqual(await run({ clientId: 'kawalan-kelas', code, bundle: kkFile }), [400, 'import_code_invalid'])
  assert.deepEqual((await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: kkFile })).body.code, 'import_code_invalid')
  assert.equal(await userByName('order.test'), null)
})

test('vectors: bundle.json imports; tampered_file is bundle_corrupt; sha256 of the file text is recorded', async () => {
  const app = await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")
  await db.run('INSERT INTO import_codes (app_id, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?)', [
    app.id, sha256Hex(BUNDLE_VEC.code), new Date().toISOString(), new Date(Date.now() + 60000).toISOString(),
  ])
  const t = await post('imports/preview', admin.token, { clientId: 'kawalan-kelas', code: BUNDLE_VEC.code, bundle: BUNDLE_VEC.tampered_file })
  assert.deepEqual([t.status, t.body.code], [400, 'bundle_corrupt'])
  const p = await post('imports/preview', admin.token, { clientId: 'kawalan-kelas', code: BUNDLE_VEC.code, bundle: BUNDLE_VEC.file })
  assert.equal(p.status, 200)
  // siti.aminah is already linked to this app (legacy id 12), so the vector's row for her is a duplicate leftover
  assert.deepEqual(p.body.counts, { new: 1, linked: 0, merged: 0, leftover: 1 })
  assert.equal(p.body.exportedAt, BUNDLE_VEC.plaintext.exported_at)
  const c = await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code: BUNDLE_VEC.code, bundle: BUNDLE_VEC.file })
  assert.equal(c.status, 201)
  assert.ok(await db.get('SELECT 1 AS x FROM imports WHERE file_sha256 = ?', [BUNDLE_VEC.file_sha256]))
  const zaki = await userByName('ahmad.zaki')
  assert.equal(decrypt(zaki.totp_secret_enc, config.keys.totp), BUNDLE_VEC.plaintext.users[0].totp_secret)
})

test('confirm is atomic: a failure mid-import leaves no users, links, import row, and the code unused', async () => {
  await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON users WHEN NEW.username = 'boom.user' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
  try {
    const code = await newCode(admin.token, 'kawalan-kelas')
    const file = await exportBundle('kk', [
      { id: 60, username: 'atomic.ok', name: 'Atomic Ok', role: 'guru', changed: '2026-10-01' },
      { id: 61, username: 'boom.user', name: 'Boom', role: 'guru', changed: '2026-10-01' },
    ], code)
    const imports0 = (await db.get('SELECT COUNT(*) AS n FROM imports')).n
    const r = await post('imports/confirm', admin.token, { clientId: 'kawalan-kelas', code, bundle: file })
    assert.equal(r.status, 500)
    assert.equal(await userByName('atomic.ok'), null)
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM imports')).n, imports0)
    assert.equal((await db.get('SELECT used_at FROM import_codes WHERE code_hash = ?', [sha256Hex(code)])).used_at, null)
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM user_app_links WHERE legacy_user_id IN (60, 61) AND app_id = (SELECT id FROM apps WHERE client_id = 'kawalan-kelas')")).n, 0)
  } finally {
    await db.exec('DROP TRIGGER boom')
  }
})

test('protected role (pemilik): granted only by the directory Pemilik; Pentadbir imports the account without it', async () => {
  const mk = async (id, username, token) => {
    const code = await newCode(token, 'kawalan-kelas')
    const file = encryptBundle({
      format: 'direktori-import/1', app: 'kawalan-kelas', exported_at: new Date().toISOString(),
      users: [{ legacy_id: id, username, name: username, role: 'pemilik', disabled: false, password_hash: KK_VEC.phc,
        password_changed_at: '2026-10-01T00:00:00.000Z', must_change_password: false, totp_secret: null, totp_last_step: null }],
    }, code)
    return post('imports/confirm', token, { clientId: 'kawalan-kelas', code, bundle: file })
  }
  assert.equal((await mk(70, 'kk.pemilik.a', admin.token)).status, 201)
  assert.equal(await roleOf('kk.pemilik.a', 'kawalan-kelas'), null)
  assert.ok(await userByName('kk.pemilik.a'))
  const owner = await ownerSession()
  assert.equal((await mk(71, 'kk.pemilik.b', owner.token)).status, 201)
  assert.equal(await roleOf('kk.pemilik.b', 'kawalan-kelas'), 'pemilik')
  assert.equal((await mk(72, 'kk.pemilik.c', owner.token)).status, 201)
  assert.equal(await roleOf('kk.pemilik.c', 'kawalan-kelas'), null, 'at most one holder')
})

test('rate limit: failed code attempts per IP, RATE_LIMITS.importCodePerIp', async () => {
  importCodeLimiter.clear()
  const body = { clientId: 'kawalan-kelas', code: 'C'.repeat(43), bundle: '{}' }
  for (let i = 0; i < RATE_LIMITS.importCodePerIp.limit; i += 1) {
    assert.equal((await post('imports/preview', admin.token, body, '10.5.5.5')).status, 400)
  }
  const r = await post('imports/preview', admin.token, body, '10.5.5.5')
  assert.deepEqual([r.status, r.body.code], [429, 'locked_out'])
  assert.equal((await post('imports/preview', admin.token, body, '10.5.5.6')).status, 400, 'other IPs are unaffected')
  importCodeLimiter.clear()
})

test('no secret reaches the audit log', async () => {
  const dump = JSON.stringify(await db.all('SELECT * FROM audit_log'))
  for (const s of [state.lapCode, LAP_VEC.phc, KK_VEC.phc, B32_A, B32_B, B32_C, BUNDLE_VEC.code]) assert.ok(!dump.includes(s))
})
