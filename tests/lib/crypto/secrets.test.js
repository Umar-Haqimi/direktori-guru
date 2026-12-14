import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hkdfSync, randomBytes } from 'node:crypto'
import { config } from '../../../config.js'
import {
  encrypt, decrypt, newToken, sha256Hex, hmacHex, safeEqualHex, randomString, newBackupCode, normaliseBackupCode, newSub, newUserHandle,
} from '../../../lib/secrets.js'

const key = config.keys.totp

test('encrypt/decrypt round trip, v1.<iv>.<tag>.<ct>', () => {
  const ct = encrypt('JBSWY3DPEHPK3PXP', key)
  const parts = ct.split('.')
  assert.equal(parts.length, 4)
  assert.equal(parts[0], 'v1')
  assert.equal(Buffer.from(parts[1], 'base64url').length, 12)
  assert.equal(Buffer.from(parts[2], 'base64url').length, 16)
  assert.equal(decrypt(ct, key), 'JBSWY3DPEHPK3PXP')
  assert.notEqual(encrypt('x', key), encrypt('x', key))
  assert.equal(decrypt(encrypt('', key), key), '')
})

test('decrypt rejects tampering, wrong key, bad format', () => {
  const [v, iv, tag, ct] = encrypt('secret', key).split('.')
  const flip = (s) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
  assert.throws(() => decrypt([v, iv, tag, flip(ct)].join('.'), key))
  assert.throws(() => decrypt([v, iv, flip(tag), ct].join('.'), key))
  assert.throws(() => decrypt([v, flip(iv), tag, ct].join('.'), key))
  assert.throws(() => decrypt([v, iv, tag, ct].join('.'), randomBytes(32)))
  assert.throws(() => decrypt(['v2', iv, tag, ct].join('.'), key))
  assert.throws(() => decrypt('garbage', key))
  assert.throws(() => decrypt('', key))
})

test('decrypts the Kawalan Kelas golden vector (HKDF kk-totp-v1)', () => {
  const v = JSON.parse(readFileSync(new URL('../../vectors/kawalan-kelas.json', import.meta.url), 'utf8'))
  const k = Buffer.from(hkdfSync('sha256', Buffer.from(v.app_secret_value, 'base64'), Buffer.alloc(0), 'kk-totp-v1', 32))
  assert.equal(decrypt(v.totp_encrypted, k), v.totp_base32)
})

test('hash helpers', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.match(hmacHex(key, 'x'), /^[0-9a-f]{64}$/)
  assert.equal(hmacHex(key, 'x'), hmacHex(key, 'x'))
  assert.equal(safeEqualHex('abcd', 'abcd'), true)
  assert.equal(safeEqualHex('abcd', 'abce'), false)
  assert.equal(safeEqualHex('abcd', 'abcdef'), false)
  assert.equal(safeEqualHex('', ''), false)
})

test('tokens and ids', () => {
  assert.match(newToken(), /^[A-Za-z0-9_-]{43}$/)
  assert.equal(Buffer.from(newToken(16), 'base64url').length, 16)
  assert.match(newSub(), /^u_[A-Za-z0-9_-]{16}$/)
  assert.equal(Buffer.from(newUserHandle(), 'base64url').length, 32)
  assert.match(randomString(40), /^[abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789]{40}$/)
})

test('backup codes', () => {
  for (let i = 0; i < 20; i++) assert.match(newBackupCode(), /^[abcdefghjkmnpqrstuvwxyz23456789]{4}-[abcdefghjkmnpqrstuvwxyz23456789]{4}$/)
  assert.equal(normaliseBackupCode('ABCD EFGH'), 'abcd-efgh')
  assert.equal(normaliseBackupCode(' abcd-efgh '), 'abcd-efgh')
  assert.equal(normaliseBackupCode('abcdefgh'), 'abcd-efgh')
  const c = newBackupCode()
  assert.equal(normaliseBackupCode(c.toUpperCase()), c)
})
