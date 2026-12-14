import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normaliseName, namesMatch } from '../../../lib/names.js'
import { encryptBundle, decryptBundle, BundleError } from '../../../lib/bundle.js'

const vec = (f) => JSON.parse(readFileSync(new URL(`../../vectors/${f}`, import.meta.url), 'utf8'))

test('names: must_link / must_not_link vectors', () => {
  const v = vec('names.json')
  for (const [a, b] of v.must_link) assert.ok(namesMatch(a, b), `${a} ~ ${b}`)
  for (const [a, b] of v.must_not_link) assert.ok(!namesMatch(a, b), `${a} !~ ${b}`)
})

test('names: empty never matches, folding', () => {
  assert.equal(namesMatch('', ''), false)
  assert.equal(namesMatch('  ', null), false)
  assert.equal(normaliseName('Ali BN Abu, Bte. X'), 'ali bin abu binti x')
  assert.equal(normaliseName('A/L Raju'), 'a/l raju')
})

const v = vec('bundle.json')
const opts = { salt: Buffer.from(v.salt_hex, 'hex'), iv: Buffer.from(v.iv_hex, 'hex') }

test('bundle: decrypts vector to plaintext', () => {
  assert.deepEqual(decryptBundle(v.file, v.code, { expectedApp: 'kawalan-kelas' }), v.plaintext)
})

test('bundle: reproduces the file byte-for-byte', () => {
  assert.equal(encryptBundle(v.plaintext, v.code, opts), v.file)
})

test('bundle: random salt/iv round trip', () => {
  const f = encryptBundle(v.plaintext, v.code)
  assert.deepEqual(decryptBundle(f, v.code, { expectedApp: 'kawalan-kelas' }), v.plaintext)
})

const code = (fn, c) => assert.throws(fn, (e) => e instanceof BundleError && e.code === c && !/pkhem|ahmad|argon/i.test(e.message))

test('bundle: tampered, wrong code, malformed -> bundle_corrupt', () => {
  code(() => decryptBundle(v.tampered_file, v.code, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
  const other = Buffer.alloc(32, 7).toString('base64url')
  code(() => decryptBundle(v.file, other, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
  code(() => decryptBundle('not json', v.code, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
  code(() => decryptBundle(JSON.stringify({ ...JSON.parse(v.file), iv: 'AAAA' }), v.code, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
  code(() => decryptBundle(JSON.stringify({ ...JSON.parse(v.file), v: 2 }), v.code, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
})

test('bundle: wrong app and schema failure', () => {
  code(() => decryptBundle(v.file, v.code, { expectedApp: 'laporan' }), 'bundle_wrong_app')
  const bad = encryptBundle({ ...v.plaintext, users: [{ ...v.plaintext.users[0], legacy_id: 0 }] }, v.code)
  code(() => decryptBundle(bad, v.code, { expectedApp: 'kawalan-kelas' }), 'bundle_corrupt')
})
