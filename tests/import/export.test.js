// Export scripts: both apps' TOTP formats and keys decrypt via the golden vectors; bundles round-trip via lib/bundle.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUNDLE_VEC, KK_VEC, LAP_VEC, encryptBundle, exportBundle, fixtureDb, kk, lap, tmpPath } from './helpers.js'
import { decryptBundle } from '../../lib/bundle.js'
import { needsRehash, parsePhc, verifyPassword } from '../../lib/passwords.js'

test('Kawalan Kelas vector: dot format with the HKDF(kk-totp-v1) key decrypts to the base32 secret', () => {
  assert.equal(kk.decryptTotp(KK_VEC.totp_encrypted, kk.totpKey(KK_VEC.app_secret_value)), KK_VEC.totp_base32)
  assert.throws(() => kk.decryptTotp(KK_VEC.totp_encrypted, Buffer.alloc(32)))
  assert.throws(() => kk.decryptTotp(LAP_VEC.totp_encrypted, kk.totpKey(KK_VEC.app_secret_value)), /Unrecognised/)
})

test('Laporan vector: colon format with the raw 32-byte key decrypts to the base32 secret', () => {
  assert.equal(lap.decryptTotp(LAP_VEC.totp_encrypted, lap.totpKey(LAP_VEC.app_secret_value)), LAP_VEC.totp_base32)
  assert.throws(() => lap.decryptTotp(KK_VEC.totp_encrypted, lap.totpKey(LAP_VEC.app_secret_value)), /Unrecognised/)
  assert.throws(() => lap.totpKey('c2hvcnQ='), /32/)
})

test('password vectors: both PHC strings verify; needsRehash true for Kawalan Kelas, false for Laporan', async () => {
  assert.ok(await verifyPassword(KK_VEC.password, KK_VEC.phc))
  assert.ok(await verifyPassword(LAP_VEC.password, LAP_VEC.phc))
  assert.equal(needsRehash(KK_VEC.phc), true)
  assert.equal(needsRehash(LAP_VEC.phc), false)
  assert.equal(parsePhc(KK_VEC.phc).memory, 19456)
})

test('KK script: rows → plaintext (TOTP decrypted, disabled, ISO dates) → bundle the directory can decrypt', async () => {
  const code = BUNDLE_VEC.code
  const file = await exportBundle('kk', [
    { id: 1, username: 'a.satu', name: 'A Satu', role: 'pkhem', changed: '2026-11-02 08:00:00', totp: KK_VEC.totp_base32, step: 77, must: true },
    { id: 2, username: 'b.dua', name: 'B Dua', role: 'guru', changed: '2026-10-01T08:00:00.000Z', disabled: true },
  ], code)
  const data = decryptBundle(file, code, { expectedApp: 'kawalan-kelas' })
  assert.equal(data.users.length, 2)
  assert.deepEqual(data.users[0], {
    legacy_id: 1, username: 'a.satu', name: 'A Satu', role: 'pkhem', disabled: false, password_hash: KK_VEC.phc,
    password_changed_at: '2026-11-02T08:00:00.000Z', must_change_password: true, totp_secret: KK_VEC.totp_base32, totp_last_step: 77,
  })
  assert.equal(data.users[1].disabled, true)
  assert.equal(data.users[1].totp_secret, null)
  assert.equal(data.users[1].totp_last_step, null)
  assert.ok(!file.includes(KK_VEC.totp_base32) && !file.includes('argon2'), 'bundle is encrypted')
})

test('Laporan script: full_name, owner/admin/normal roles, never disabled, colon-format TOTP', async () => {
  const code = BUNDLE_VEC.code
  const file = await exportBundle('lap', [{ id: 5, username: 'lapor.satu', name: 'Lapor Satu', role: 'admin', changed: '2026-09-01T00:00:00.000Z', totp: LAP_VEC.totp_base32 }], code)
  const [u] = decryptBundle(file, code, { expectedApp: 'laporan' }).users
  assert.deepEqual(u, {
    legacy_id: 5, username: 'lapor.satu', name: 'Lapor Satu', role: 'admin', disabled: false, password_hash: LAP_VEC.phc,
    password_changed_at: '2026-09-01T00:00:00.000Z', must_change_password: false, totp_secret: LAP_VEC.totp_base32, totp_last_step: 100,
  })
})

test('export script refuses a missing/short code and a wrong app secret', async () => {
  await assert.rejects(kk.main(['--code', 'short'], { APP_SECRET: KK_VEC.app_secret_value }, () => {}), /import code/)
  const dbPath = fixtureDb('kk', [{ id: 1, username: 'x.yz', name: 'X', role: 'guru', changed: '2026-01-01', totp: 'JBSWY3DPEHPK3PXP' }])
  await assert.rejects(
    kk.main(['--code', 'A'.repeat(43), '--out', tmpPath('never.bundle')], { APP_DB_PATH: dbPath, APP_SECRET: LAP_VEC.app_secret_value }, () => {}),
    /Cannot decrypt/,
  )
})

test('script output encrypts with the same construction as lib/bundle.js (byte-for-byte with fixed salt/iv)', () => {
  const salt = Buffer.from(BUNDLE_VEC.salt_hex, 'hex')
  const iv = Buffer.from(BUNDLE_VEC.iv_hex, 'hex')
  assert.equal(kk.encryptBundle(BUNDLE_VEC.plaintext, BUNDLE_VEC.code, { salt, iv }), BUNDLE_VEC.file)
  assert.equal(lap.encryptBundle(BUNDLE_VEC.plaintext, BUNDLE_VEC.code, { salt, iv }), encryptBundle(BUNDLE_VEC.plaintext, BUNDLE_VEC.code, { salt, iv }))
})
