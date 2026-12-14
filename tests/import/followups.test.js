// T16 follow-ups on routes/admin/imports.js: (a) a stored leftover payload is type-checked like a bundle row,
// (b) the origin backstop (`changes !== 1`) answers 409 in Malay instead of a 500.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adminSession, config, db, exportBundle, get, newCode, post } from './helpers.js'
import { encrypt } from '../../lib/secrets.js'

const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
let admin
const open = async (legacyId) => (await get('import-leftovers?status=open', admin.token)).body.items.find((l) => l.legacyUserId === legacyId)
const resolvedAt = async (id) => (await db.get('SELECT resolved_at FROM import_leftovers WHERE id = ?', [id])).resolved_at

async function importLeftover(clientId, kind, row) {
  const code = await newCode(admin.token, clientId)
  const file = await exportBundle(kind, [row], code)
  const r = await post('imports/confirm', admin.token, { clientId, code, bundle: file })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return open(row.id)
}

test('setup', async () => {
  admin = await adminSession()
})

test('(a) leftover with a tampered payload: link/create answer 400 bundle_corrupt and the leftover stays open', async () => {
  const target = (await import('./helpers.js')).mkUser
  await target({ username: 'sasaran.a', name: 'Sasaran A' })
  const tamper = [
    { must_change_password: 'false' },
    { must_change_password: 1 },
    { disabled: 'no' },
    { disabled: null },
    { totp_secret: 'bukan-base32!!' },
    { totp_secret: 12345 },
  ]
  let id = 100
  for (const patch of tamper) {
    id += 1
    const left = await importLeftover('kawalan-kelas', 'kk', { id, username: `Nama Salah ${id}!`, name: `Orang ${id}`, role: 'guru', changed: '2026-10-01T00:00:00.000Z' })
    assert.ok(left, 'leftover exists')
    const raw = await db.get('SELECT payload_enc FROM import_leftovers WHERE id = ?', [left.id])
    assert.ok(raw.payload_enc)
    const { decrypt } = await import('../../lib/secrets.js')
    const payload = { ...JSON.parse(decrypt(raw.payload_enc, config.keys.leftovers)), ...patch }
    await db.run('UPDATE import_leftovers SET payload_enc = ? WHERE id = ?', [encrypt(JSON.stringify(payload), config.keys.leftovers), left.id])

    const users0 = (await db.get('SELECT COUNT(*) AS n FROM users')).n
    const t = await db.get("SELECT id FROM users WHERE username = 'sasaran.a'")
    const link = await post(`import-leftovers/${left.id}/link`, admin.token, { userId: t.id })
    assert.deepEqual([link.status, link.body.code], [400, 'bundle_corrupt'], JSON.stringify(patch))
    const create = await post(`import-leftovers/${left.id}/create`, admin.token, { username: `baru.${id}` })
    assert.deepEqual([create.status, create.body.code], [400, 'bundle_corrupt'], JSON.stringify(patch))
    assert.equal(await resolvedAt(left.id), null, 'leftover stays open')
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, users0)
  }
})

test('(a) an untampered payload (with TOTP) still resolves', async () => {
  const left = await importLeftover('laporan', 'lap', { id: 120, username: 'Nama Salah 120!', name: 'Orang Sah', role: 'normal', changed: '2026-10-01T00:00:00.000Z', totp: B32, step: 42 })
  const r = await post(`import-leftovers/${left.id}/create`, admin.token, { username: 'orang.sah' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
})

test('(b) origin backstop: a refused credential write is 409 with a Malay detail, not 500, and rolls back', async () => {
  // an import-created account from Laporan (older password), then a Kawalan Kelas leftover with a newer password linked to it
  const code = await newCode(admin.token, 'laporan')
  const lap = await exportBundle('lap', [{ id: 130, username: 'merge.target', name: 'Merge Target', role: 'normal', changed: '2026-01-01T00:00:00.000Z' }], code)
  assert.equal((await post('imports/confirm', admin.token, { clientId: 'laporan', code, bundle: lap })).status, 201)
  const left = await importLeftover('kawalan-kelas', 'kk', { id: 131, username: 'merge.target', name: 'Nama Lain Sekali', role: 'guru', changed: '2026-10-01T00:00:00.000Z' })
  assert.equal(left.reason, 'name_mismatch')
  const target = await db.get("SELECT id, password_hash FROM users WHERE username = 'merge.target'")
  // simulate the race: the credential UPDATE matches no row (as if origin changed under us)
  await db.exec("CREATE TRIGGER no_pw BEFORE UPDATE OF password_hash ON users WHEN OLD.username = 'merge.target' BEGIN SELECT RAISE(IGNORE); END")
  try {
    const r = await post(`import-leftovers/${left.id}/link`, admin.token, { userId: target.id })
    assert.equal(r.status, 409, JSON.stringify(r.body))
    assert.equal(r.body.code, 'credential_write_refused')
    assert.match(r.body.detail, /Kelayakan akaun/)
  } finally {
    await db.exec('DROP TRIGGER no_pw')
  }
  assert.equal(await resolvedAt(left.id), null)
  assert.equal((await db.get('SELECT password_hash FROM users WHERE id = ?', [target.id])).password_hash, target.password_hash)
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM user_app_links WHERE user_id = ?', [target.id])).n, 1)
})
