import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

const { webauthn, challengeFromResponse, deviceNameFromUA } = await import('../../../lib/webauthn.js')
const { config } = await import('../../../config.js')

const origin = 'http://localhost:5173'
const rpHash = crypto.createHash('sha256').update('localhost').digest()

// minimal CBOR encoder, enough for none-attestation
const cb = (v) => {
  const h = (m, n) => (n < 24 ? Buffer.from([(m << 5) | n]) : n < 256 ? Buffer.from([(m << 5) | 24, n]) : Buffer.from([(m << 5) | 25, n >> 8, n & 255]))
  if (typeof v === 'number') return v >= 0 ? h(0, v) : h(1, -1 - v)
  if (Buffer.isBuffer(v)) return Buffer.concat([h(2, v.length), v])
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([h(3, b.length), b]) }
  if (v instanceof Map) return Buffer.concat([h(5, v.size), ...[...v].flatMap(([k, x]) => [cb(k), cb(x)])])
}

function authenticator() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const j = publicKey.export({ format: 'jwk' })
  const cose = cb(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x, 'base64url')], [-3, Buffer.from(j.y, 'base64url')]]))
  const credId = crypto.randomBytes(16)
  const cd = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }))
  return {
    credId: credId.toString('base64url'),
    create(challenge, o) {
      const ad = Buffer.concat([rpHash, Buffer.from([0x01 | 0x04 | 0x40]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, credId.length]), credId, cose])
      const att = cb(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))
      return { id: this.credId, rawId: this.credId, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: cd('webauthn.create', challenge, o).toString('base64url'), attestationObject: att.toString('base64url'), transports: ['internal', 'hybrid'] } }
    },
    get(challenge, counter, userHandle, o) {
      const ad = Buffer.concat([rpHash, Buffer.from([0x05]), Buffer.from([0, 0, 0, counter])])
      const c = cd('webauthn.get', challenge, o)
      const sig = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(c).digest()]), privateKey)
      return { id: this.credId, rawId: this.credId, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: c.toString('base64url'), authenticatorData: ad.toString('base64url'), signature: sig.toString('base64url'), userHandle } }
    },
  }
}

const handle = crypto.randomBytes(32).toString('base64url')
const user = { username: 'ali', name: 'Ali bin Abu', userHandle: handle }

async function registered() {
  const a = authenticator()
  const opts = await webauthn.registrationOptions({ user, existing: [] })
  const reg = await webauthn.verifyRegistration({ response: a.create(opts.challenge), expectedChallenge: opts.challenge })
  return { a, opts, reg }
}

test('config assumptions', () => {
  assert.equal(config.rpId, 'localhost')
  assert.ok(config.allowedOrigins.includes(origin))
})

test('registrationOptions shape', async () => {
  const opts = await webauthn.registrationOptions({ user, existing: [{ credentialId: 'AAAA', transports: ['internal'] }] })
  assert.equal(opts.rp.id, config.rpId)
  assert.equal(opts.rp.name, config.rpName)
  assert.equal(opts.user.name, 'ali')
  assert.equal(opts.user.displayName, 'Ali bin Abu')
  assert.equal(opts.user.id, handle)
  assert.equal(Buffer.from(opts.user.id, 'base64url').length, 32)
  assert.equal(opts.authenticatorSelection.residentKey, 'required')
  assert.equal(opts.authenticatorSelection.userVerification, 'required')
  assert.equal(opts.attestation, 'none')
  assert.equal(opts.timeout, 120000)
  assert.deepEqual(opts.excludeCredentials.map((c) => c.id), ['AAAA'])
})

test('authenticationOptions: discoverable, UV required', async () => {
  const o = await webauthn.authenticationOptions()
  assert.equal(o.rpId, 'localhost')
  assert.ok(!o.allowCredentials || o.allowCredentials.length === 0)
  assert.equal(o.userVerification, 'required')
  assert.equal(o.timeout, 120000)
})

test('register then discoverable login round trip; userHandle round-trips', async () => {
  const { a, reg } = await registered()
  assert.equal(reg.credentialId, a.credId)
  assert.ok(reg.publicKey instanceof Uint8Array)
  assert.equal(reg.counter, 0)
  assert.deepEqual(reg.transports, ['internal', 'hybrid'])
  const stored = { credentialId: reg.credentialId, publicKey: Buffer.from(reg.publicKey), counter: reg.counter, transports: reg.transports }
  const ao = await webauthn.authenticationOptions()
  const resp = a.get(ao.challenge, 5, handle)
  assert.equal(Buffer.from(resp.response.userHandle, 'base64url').length, 32)
  assert.equal(resp.response.userHandle, handle)
  const r = await webauthn.verifyAuthentication({ response: resp, expectedChallenge: ao.challenge, credential: stored })
  assert.deepEqual(r, { newCounter: 5 })
})

test('wrong origin rejected (registration and login)', async () => {
  const a = authenticator()
  const opts = await webauthn.registrationOptions({ user, existing: [] })
  await assert.rejects(webauthn.verifyRegistration({ response: a.create(opts.challenge, 'https://evil.example'), expectedChallenge: opts.challenge }))
  const { a: b, reg } = await registered()
  const ao = await webauthn.authenticationOptions()
  await assert.rejects(webauthn.verifyAuthentication({ response: b.get(ao.challenge, 1, handle, 'https://evil.example'), expectedChallenge: ao.challenge, credential: reg }))
})

test('wrong challenge rejected', async () => {
  const { a, reg } = await registered()
  const ao = await webauthn.authenticationOptions()
  await assert.rejects(webauthn.verifyAuthentication({ response: a.get(ao.challenge, 1, handle), expectedChallenge: 'bm9wZQ', credential: reg }))
})

test('counter regression rejected', async () => {
  const { a, reg } = await registered()
  const ao = await webauthn.authenticationOptions()
  await assert.rejects(webauthn.verifyAuthentication({ response: a.get(ao.challenge, 3, handle), expectedChallenge: ao.challenge, credential: { ...reg, counter: 5 } }))
})

test('challengeFromResponse', async () => {
  const a = authenticator()
  assert.equal(challengeFromResponse(a.create('abc_DEF-1')), 'abc_DEF-1')
  for (const bad of [null, undefined, {}, 'x', { response: {} }, { response: { clientDataJSON: '!!!' } }, { response: { clientDataJSON: Buffer.from('not json').toString('base64url') } }, { response: { clientDataJSON: Buffer.from('{"challenge":5}').toString('base64url') } }]) {
    assert.equal(challengeFromResponse(bad), null)
  }
})

test('deviceNameFromUA', () => {
  const cases = [
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36', 'Chrome di Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'Safari di iPhone'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0', 'Edge di Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0', 'Firefox di Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 'Safari di Mac'],
    ['', 'Peranti tidak dikenali'],
    [undefined, 'Peranti tidak dikenali'],
    ['curl/8', 'Peranti tidak dikenali'],
  ]
  for (const [ua, want] of cases) assert.equal(deviceNameFromUA(ua), want)
})
