// SPEC M8 / §6 "never logged": a full scripted run in-process (password + TOTP sign-in, forced password change and
// TOTP setup, an OIDC code flow through server.js, admin create-user slip, app secret rotation, an import) with stdout,
// stderr and console.* captured. No secret fixture may appear in what was written.
import './secret-env.js'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, SECRETS, api, appConfig, codeAt, config, db, mkUser, oc, stop, userinfo } from '../oidc/helpers.js'
// tests/import/helpers.js loads db.js through auth/helpers.js: import it dynamically, after oidc/helpers.js (caveat there)
const { BUNDLE_VEC, KK_VEC, adminSession, exportBundle, newCode } = await import('../import/helpers.js')

after(stop)

// ---------------------------------------------------------------- capture (forwarding, so node:test keeps working)
const chunks = []
const record = (c) => chunks.push(typeof c === 'string' ? c : Buffer.from(c).toString('utf8'))
const restore = []
for (const stream of [process.stdout, process.stderr]) {
  const orig = stream.write
  stream.write = function (chunk, ...rest) {
    record(chunk)
    return orig.call(this, chunk, ...rest)
  }
  restore.push(() => (stream.write = orig))
}
for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  const orig = console[m]
  console[m] = (...args) => {
    record(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a) ?? String(a))).join(' ') + '\n')
    return orig.apply(console, args)
  }
  restore.push(() => (console[m] = orig))
}
after(() => restore.forEach((r) => r()))

// ---------------------------------------------------------------- the secret fixtures
const secrets = new Map() // value → label
const note = (label, value) => {
  if (typeof value === 'string' && value.length >= 6) secrets.set(value, label)
}
const codes = new Map() // 6-digit TOTP codes → label (matched on token boundaries)
const noteCode = (label, value) => codes.set(String(value), label)

note('APP_SECRET', process.env.APP_SECRET)
for (const [k, v] of Object.entries(config.keys)) for (const b of [].concat(v)) note(`key:${k}`, Buffer.isBuffer(b) ? b.toString('base64') : b)

const B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const NEW_PASSWORD = 'Kata-Baharu-Rahsia-789'
const ADMIN_PASSWORD = 'Kata-Pentadbir-Rahsia-321'

const cookies = (b) => [...b.jar.values()].forEach((c) => note('cookie', c.value))
const trace = async (b, label) => {
  if (b.token) note(`session cookie (${label})`, b.token)
  cookies(b)
}

test('scripted run: nothing secret reaches stdout/stderr/console', async () => {
  // a marker proves the capture sees stdout, stderr and console
  process.stdout.write('HYGIENE-MARKER-STDOUT\n')
  process.stderr.write('HYGIENE-MARKER-STDERR\n')
  console.log('HYGIENE-MARKER-CONSOLE')
  const seen = chunks.join('')
  for (const m of ['STDOUT', 'STDERR', 'CONSOLE']) assert.ok(seen.includes(`HYGIENE-MARKER-${m}`), `capture misses ${m}`)

  // 1. sign-in with password + TOTP (a directory admin, whose role requires 2FA)
  const admin = await mkUser({ username: 'pentadbir.log', password: ADMIN_PASSWORD, totpSecret: true, roles: [['direktori', 'pentadbir']] })
  note('admin password', ADMIN_PASSWORD)
  note('admin TOTP secret', admin.secret)
  const ab = new Browser()
  noteCode('admin TOTP code', await codeAt(admin.secret))
  const s1 = await ab.signIn(admin.username, ADMIN_PASSWORD, admin.secret)
  assert.equal(s1.body.stage, 'full', JSON.stringify(s1.body))
  await trace(ab, 'admin')
  const failing = new Browser() // a failing second step, and a failing password, are logged-free too
  await failing.json('POST', '/api/auth/password', { username: admin.username, password: 'Salah-Sekali-000' })
  await failing.json('POST', '/api/auth/password', { username: admin.username, password: ADMIN_PASSWORD })
  assert.equal((await failing.json('POST', '/api/auth/totp', { code: '000000' })).status, 400)

  // 2. admin creates a user (slip), grants a role that requires 2FA
  const created = await ab.json('POST', '/api/admin/users', { name: 'Guru Baharu Log', username: 'guru.baru.log' })
  assert.equal(created.status, 201)
  const { user, slip } = await created.json()
  note('temp password (slip)', slip.tempPassword)
  const grant = await ab.json('PUT', `/api/admin/users/${user.id}/roles/kawalan-kelas`, { roleKey: 'pkhem' })
  assert.equal(grant.status, 200)
  const reset = await ab.json('POST', `/api/admin/users/${user.id}/reset-password`)
  assert.equal(reset.status, 200)
  note('temp password (reset slip)', (await reset.json()).slip.tempPassword)

  // 3. forced password change, forced TOTP setup, backup codes
  const gb = new Browser()
  const first = await (await gb.json('POST', '/api/auth/password', { username: 'guru.baru.log', password: slip.tempPassword })).json()
  const second = first.stage === 'needs_password_change' ? first : await (await gb.json('POST', '/api/auth/password', { username: 'guru.baru.log', password: (await (await ab.json('POST', `/api/admin/users/${user.id}/reset-password`)).json()).slip.tempPassword })).json()
  assert.equal(second.stage, 'needs_password_change', JSON.stringify(second))
  await trace(gb, 'forced change')
  note('new password', NEW_PASSWORD)
  const changed = await (await gb.json('POST', '/api/auth/password-change', { newPassword: NEW_PASSWORD })).json()
  assert.equal(changed.stage, 'needs_totp_setup', JSON.stringify(changed))
  await trace(gb, 'forced totp')
  const start = await (await gb.json('POST', '/api/auth/totp-setup/start')).json()
  note('TOTP secret (setup)', start.secret)
  note('TOTP otpauth uri', start.uri)
  note('TOTP qr', start.qr)
  noteCode('setup TOTP code', await codeAt(start.secret))
  const fin = await (await gb.json('POST', '/api/auth/totp-setup/finish', { code: await codeAt(start.secret) })).json()
  assert.equal(fin.stage, 'full', JSON.stringify(fin))
  assert.equal(fin.backupCodes.length, 10)
  fin.backupCodes.forEach((c, i) => note(`backup code ${i}`, c))
  await trace(gb, 'full')
  // a backup code signs in on another device (and a wrong one fails)
  const bb = new Browser()
  await bb.json('POST', '/api/auth/password', { username: 'guru.baru.log', password: NEW_PASSWORD })
  assert.equal((await (await bb.json('POST', '/api/auth/backup-code', { code: 'XXXX-XXXX' })).json()).code, 'bad_backup_code')
  const viaBackup = await (await bb.json('POST', '/api/auth/backup-code', { code: fin.backupCodes[0] })).json()
  assert.equal(viaBackup.stage, 'full', JSON.stringify(viaBackup))
  await trace(bb, 'backup')

  // 4. the OIDC code flow through server.js (a user with TOTP; login in the interaction)
  const app = await mkUser({ username: 'guru.oidc.log', roles: [['kawalan-kelas', 'pkhem']], totpSecret: B32 })
  note('app user TOTP secret', B32)
  note('shared password', app.password)
  noteCode('oidc TOTP code', await codeAt(B32))
  const ob = new Browser()
  const r = await ob.appLogin('kawalan-kelas', { user: { username: app.username, password: app.password, secret: B32 } })
  assert.ok(r.tokens, JSON.stringify(r.trace))
  for (const k of ['access_token', 'id_token', 'refresh_token']) note(k, r.tokens[k])
  await trace(ob, 'oidc')
  const info = await userinfo(r.tokens.access_token)
  assert.equal(info.status, 200)
  const refreshed = await oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token)
  for (const k of ['access_token', 'id_token', 'refresh_token']) note(`${k} (refreshed)`, refreshed[k])
  // a failing token exchange with a wrong client secret, and an invalid refresh token
  await oc.refreshTokenGrant(await appConfig('kawalan-kelas', { secret: 'x'.repeat(43) }), refreshed.refresh_token).catch(() => {})
  await oc.refreshTokenGrant(r.cfg, r.tokens.refresh_token).catch(() => {})

  // 5. app secret rotation
  const kk = await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")
  note('client secret (old)', SECRETS['kawalan-kelas'])
  note('client secret (laporan)', SECRETS.laporan)
  const rot = await ab.json('POST', `/api/admin/apps/${kk.id}/secret`)
  assert.equal(rot.status, 200)
  note('client secret (rotated)', (await rot.json()).clientSecret)
  const rot2 = await ab.json('POST', `/api/admin/apps/${kk.id}/secret`)
  note('client secret (rotated again)', (await rot2.json()).clientSecret)

  // 6. import with the fixture bundle
  const imp = await adminSession()
  const kkCode = await newCode(imp.token, 'kawalan-kelas')
  note('import code (kk)', kkCode)
  const kkFile = await exportBundle('kk', [{ id: 1, username: 'impor.log', name: 'Impor Log', role: 'guru', changed: '2026-10-01T00:00:00.000Z', totp: B32, step: 7 }], kkCode)
  note('bundle ciphertext', JSON.parse(kkFile).data)
  note('imported password hash', KK_VEC.phc)
  note('bundle vector password', KK_VEC.password)
  note('bundle vector code', BUNDLE_VEC.code)
  const prev = await api('POST', '/api/admin/imports/preview', { cookie: imp.token, body: { clientId: 'kawalan-kelas', code: kkCode, bundle: kkFile } })
  assert.equal(prev.status, 200, JSON.stringify(prev.body))
  const conf = await api('POST', '/api/admin/imports/confirm', { cookie: imp.token, body: { clientId: 'kawalan-kelas', code: kkCode, bundle: kkFile } })
  assert.equal(conf.status, 201, JSON.stringify(conf.body))
  // a rejected code and a corrupt bundle also stay quiet
  await api('POST', '/api/admin/imports/confirm', { cookie: imp.token, body: { clientId: 'kawalan-kelas', code: 'z'.repeat(43), bundle: kkFile } })

  // ---------------------------------------------------------------- the assertion
  const out = chunks.join('')
  for (const [value, label] of secrets) assert.ok(!out.includes(value), `${label} was written to the logs`)
  for (const [value, label] of codes) {
    assert.ok(!new RegExp(`(?<![\\d.])${value}(?![\\d.])`).test(out), `${label} was written to the logs`)
  }
  assert.ok(secrets.size > 40, `expected many fixtures, got ${secrets.size}`)
})
