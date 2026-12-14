import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_PARAMS, hashPassword, parsePhc, verifyPassword, needsRehash, dummyVerify, generateTempPassword, checkNewPassword,
} from '../../../lib/passwords.js'

const vec = (n) => JSON.parse(readFileSync(new URL(`../../vectors/${n}.json`, import.meta.url), 'utf8'))
const kk = vec('kawalan-kelas')
const lp = vec('laporan')

// Laporan's PHC already uses the directory defaults (m=65536,t=3,p=1), so only Kawalan Kelas's (m=19456,t=2) needs a rehash.
for (const [name, v, rehash] of [['kawalan-kelas', kk, true], ['laporan', lp, false]]) {
  test(`${name} PHC verifies, wrong password rejected, rehash flagged`, async () => {
    assert.equal(await verifyPassword(v.password, v.phc), true)
    assert.equal(await verifyPassword(v.password + 'x', v.phc), false)
    assert.equal(needsRehash(v.phc), rehash)
  })
}

test('fresh hash round-trips and does not need rehash', async () => {
  const phc = await hashPassword('rahsia-12345')
  assert.match(phc, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/)
  assert.equal(await verifyPassword('rahsia-12345', phc), true)
  assert.equal(await verifyPassword('rahsia-12346', phc), false)
  assert.equal(needsRehash(phc), false)
  assert.deepEqual(DEFAULT_PARAMS, { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 })
})

test('parsePhc tolerates url-safe and padded base64, null on garbage', () => {
  const base = parsePhc(lp.phc)
  assert.equal(base.memory, 65536)
  assert.equal(base.nonce.length, 16)
  assert.equal(base.hash.length, 32)
  assert.equal(base.tagLength, 32)
  const [, , , , salt, hash] = lp.phc.split('$')
  const urlsafe = (s) => s.replace(/\+/g, '-').replace(/\//g, '_')
  const pad = (s) => s + '='.repeat((4 - (s.length % 4)) % 4)
  for (const phc of [
    `$argon2id$v=19$m=65536,t=3,p=1$${urlsafe(salt)}$${urlsafe(hash)}`,
    `$argon2id$v=19$m=65536,t=3,p=1$${pad(salt)}$${pad(hash)}`,
    `$argon2id$v=19$m=65536,t=3,p=1$${pad(urlsafe(salt))}$${pad(urlsafe(hash))}`,
  ]) {
    const p = parsePhc(phc)
    assert.ok(p, phc)
    assert.ok(p.nonce.equals(base.nonce) && p.hash.equals(base.hash))
  }
  for (const g of ['', 'garbage', null, undefined, '$argon2i$v=19$m=1,t=1,p=1$aaaa$bbbb', '$argon2id$v=19$m=x,t=1,p=1$a$b']) {
    assert.equal(parsePhc(g), null)
  }
})

test('verifyPassword never throws', async () => {
  for (const phc of ['', 'x', null, undefined, '$argon2id$v=19$m=65536,t=3,p=1$AA$AA', '$argon2id$v=19$m=99999999999,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAA']) {
    assert.equal(await verifyPassword('pw', phc), false)
  }
})

test('dummyVerify runs argon2 and resolves false', async () => {
  await dummyVerify('warm-up') // builds the dummy hash
  const t0 = performance.now()
  const r = await dummyVerify('whatever')
  const dt = performance.now() - t0
  assert.equal(r, false)
  const t1 = performance.now()
  await verifyPassword(lp.password, lp.phc)
  const real = performance.now() - t1
  assert.ok(dt > 5, `dummy took ${dt}ms`)
  assert.ok(dt > real / 5 && dt < real * 5, `dummy ${dt}ms vs real ${real}ms`)
})

test('generateTempPassword: 12 unambiguous chars', () => {
  const seen = new Set()
  for (let i = 0; i < 50; i++) {
    const p = generateTempPassword()
    assert.match(p, /^[abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/)
    seen.add(p)
  }
  assert.equal(seen.size, 50)
})

test('checkNewPassword', () => {
  assert.equal(checkNewPassword('short'), 'weak_password')
  assert.equal(checkNewPassword('a'.repeat(7)), 'weak_password')
  assert.equal(checkNewPassword('a'.repeat(201)), 'weak_password')
  assert.equal(checkNewPassword(undefined), 'weak_password')
  assert.equal(checkNewPassword('a'.repeat(8)), null)
  assert.equal(checkNewPassword('a'.repeat(200)), null)
  assert.equal(checkNewPassword('samepass1', 'samepass1'), 'same_password')
  assert.equal(checkNewPassword('newpass12', 'samepass1'), null)
})
