import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generate } from 'otplib'
import { newSecret, otpauthUri, qrDataUrl, verifyCode, generateCode } from '../../../lib/totp.js'

const v = JSON.parse(readFileSync(new URL('../../vectors/totp-rfc6238.json', import.meta.url), 'utf8'))
const secret = v.secret_base32
const T = v.six_digit.t * 1000

test('RFC 6238 8-digit vectors (ASCII secret) via otplib', async () => {
  for (const { t, code } of v.vectors) {
    const got = await generate({ secret: new TextEncoder().encode(v.secret_ascii), digits: 8, epoch: t })
    assert.equal(got, code, `t=${t}`)
  }
})

test('6-digit vector and generateCode', async () => {
  assert.equal(await generateCode(secret, T), v.six_digit.code)
  const r = await verifyCode({ code: v.six_digit.code, secret, now: T })
  assert.deepEqual(r, { valid: true, timeStep: v.six_digit.step })
  assert.equal((await verifyCode({ code: '921 300', secret, now: T })).valid, true)
})

test('drift: ±1 step accepted, ±2 rejected', async () => {
  for (const d of [-1, 1]) {
    const code = await generateCode(secret, T + d * 30000)
    assert.equal((await verifyCode({ code, secret, now: T })).valid, true, `d=${d}`)
  }
  for (const d of [-2, 2]) {
    const code = await generateCode(secret, T + d * 30000)
    assert.equal((await verifyCode({ code, secret, now: T })).valid, false, `d=${d}`)
  }
})

test('replay protection via lastStep', async () => {
  const { step, code } = v.six_digit
  assert.equal((await verifyCode({ code, secret, now: T, lastStep: step - 1 })).valid, true)
  assert.equal((await verifyCode({ code, secret, now: T, lastStep: step })).valid, false)
  assert.equal((await verifyCode({ code, secret, now: T, lastStep: step + 5 })).valid, false)
  assert.equal((await verifyCode({ code, secret, now: T, lastStep: null })).valid, true)
})

test('verifyCode never throws on malformed input', async () => {
  for (const code of ['12a456', '', null, undefined, '12345', '1234567', {}, 123456n]) {
    assert.deepEqual(await verifyCode({ code, secret, now: T }), { valid: false })
  }
  assert.deepEqual(await verifyCode({ code: '123456', secret: 'short', now: T }), { valid: false })
  assert.deepEqual(await verifyCode({ code: '123456', secret: null, now: T }), { valid: false })
})

test('newSecret, otpauthUri, qrDataUrl', async () => {
  const s = newSecret()
  assert.match(s, /^[A-Z2-7]{32}$/) // 20 bytes
  const uri = otpauthUri({ label: 'cikgu.ali', secret: s })
  assert.match(uri, /^otpauth:\/\/totp\//)
  assert.match(uri, new RegExp(`secret=${s}`))
  assert.match(uri, /issuer=Direktori(%20|\+)Guru/)
  assert.match(uri, /cikgu\.ali/)
  assert.match(await qrDataUrl(uri), /^data:image\/png;base64,/)
  const code = await generateCode(s)
  assert.equal((await verifyCode({ code, secret: s })).valid, true)
})
