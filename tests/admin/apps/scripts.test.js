import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { api, audits, db, login, mkUser, roleQ, sessionRows, userRow } from './helpers.js'
import { verifyPassword } from '../../../lib/passwords.js'
import { main as createOwner } from '../../../scripts/create-owner.js'
import { main as resetOwner } from '../../../scripts/reset-owner.js'

const run = async (main, args) => {
  const lines = []
  const errors = []
  const code = await main(args, { db, out: { log: (s) => lines.push(s), error: (s) => errors.push(s) } })
  return { code, text: lines.join('\n'), errors: errors.join('\n') }
}
const tempOf = (text) => /sekali sahaja\): (\S+)/.exec(text)?.[1]
const ownerCount = async () => (await db.get(
  `SELECT COUNT(*) AS n FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id
    WHERE ar.role_key = 'pemilik' AND ar.app_id = (SELECT id FROM apps WHERE client_id = 'direktori')`)).n

// the two scripts share one in-memory database, so the tests run in order
describe('create-owner then reset-owner', () => {
  test('create-owner validates its arguments', async () => {
    assert.equal((await run(createOwner, [])).code, 2)
    assert.equal((await run(createOwner, ['--username', 'Bad Name', '--name', 'X'])).code, 2)
    assert.equal((await run(createOwner, ['--username', 'umar'])).code, 2)
    assert.equal((await run(createOwner, ['--bogus'])).code, 2)
    assert.equal(await ownerCount(), 0)
  })

  test('create-owner makes a Pemilik with a one-time temporary password', async () => {
    const r = await run(createOwner, ['--username', 'umar', '--name', 'Umar Hakim', '--staff-no', 'S1'])
    assert.equal(r.code, 0, r.errors)
    const temp = tempOf(r.text)
    assert.ok(temp && temp.length >= 8)
    const u = await db.get("SELECT * FROM users WHERE username = 'umar'")
    assert.equal(u.name, 'Umar Hakim')
    assert.equal(u.staff_no, 'S1')
    assert.equal(u.status, 'active')
    assert.equal(u.must_change_password, 1)
    assert.ok(u.temp_password_expires_at > new Date().toISOString())
    assert.ok(await verifyPassword(temp, u.password_hash))
    assert.ok(!r.text.includes(u.password_hash))
    assert.equal(await ownerCount(), 1)
    const role = await roleQ.getDirectRole(db, u.id, (await db.get("SELECT id FROM apps WHERE client_id = 'direktori'")).id)
    assert.equal(role.key, 'pemilik')
    assert.ok((await audits('user.created')).some((a) => a.target_id === String(u.id) && a.actor_name === 'skrip create-owner'))
    assert.ok((await audits('role.granted')).some((a) => a.target_id === String(u.id)))
    assert.ok(!(await db.all('SELECT detail FROM audit_log')).some((a) => a.detail.includes(temp)))
    // the owner can sign in with it, and is sent to the forced password change
    const l = await login('umar', temp)
    assert.equal(l.status, 200)
    assert.equal(l.body.stage, 'needs_password_change')
  })

  test('create-owner refuses when an owner already exists (and for a taken username)', async () => {
    const r = await run(createOwner, ['--username', 'lain', '--name', 'Lain'])
    assert.equal(r.code, 1)
    assert.match(r.errors, /sudah wujud/)
    assert.equal(await db.get("SELECT id FROM users WHERE username = 'lain'"), null)
    assert.equal(await ownerCount(), 1)
    assert.ok(!r.text)
  })

  test('reset-owner resets password and 2FA, ends sessions, audits, prints the temp once', async () => {
    const u = await db.get("SELECT * FROM users WHERE username = 'umar'")
    const oldHash = u.password_hash
    // give the owner 2FA state, a passkey and live sessions
    await db.run("UPDATE users SET totp_secret_enc = 'enc', totp_enabled = 1, totp_last_step = 5, must_change_password = 0, temp_password_expires_at = NULL WHERE id = ?", [u.id])
    await db.run('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?), (?, ?)', [u.id, 'h1', u.id, 'h2'])
    await db.run("INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, device_name, created_at) VALUES (?, 'cred-x', x'00', 0, '[]', 'HP', '2026-01-01')", [u.id])
    const { createSession } = await import('../../../queries/sessions.js')
    await createSession(db, { userId: u.id, stage: 'full', amr: ['pwd'] })
    assert.ok((await sessionRows(u.id)).length >= 1)

    const r = await run(resetOwner, [])
    assert.equal(r.code, 0, r.errors)
    const temp = tempOf(r.text)
    assert.ok(temp)
    const after = await userRow(u.id)
    assert.notEqual(after.password_hash, oldHash)
    assert.ok(await verifyPassword(temp, after.password_hash))
    assert.ok(!r.text.includes(oldHash) && !r.text.includes(after.password_hash))
    assert.equal(after.must_change_password, 1)
    assert.ok(after.temp_password_expires_at > new Date().toISOString())
    assert.equal(after.totp_enabled, 0)
    assert.equal(after.totp_secret_enc, null)
    assert.equal(after.totp_last_step, null)
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?', [u.id])).n, 0)
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', [u.id])).n, 0)
    assert.equal((await sessionRows(u.id)).length, 0)
    const a = (await audits('owner.reset')).at(-1)
    assert.equal(a.target_id, String(u.id))
    assert.ok(!a.detail.includes(temp) && !a.detail.includes(after.password_hash))
    // still the one owner, and the old password is dead while the new one works
    assert.equal(await ownerCount(), 1)
    assert.equal((await login('umar', 'Kata-Laluan-123')).status, 401)
    assert.equal((await login('umar', temp)).body.stage, 'needs_password_change')
  })

  test('reset-owner: re-enables a disabled owner; --username must name an owner', async () => {
    await db.run("UPDATE users SET status = 'disabled', disabled_at = '2026-01-01' WHERE username = 'umar'")
    assert.equal((await run(resetOwner, ['--username', 'tiada'])).code, 1)
    const nonOwner = await mkUser()
    const bad = await run(resetOwner, ['--username', nonOwner.username])
    assert.equal(bad.code, 1)
    assert.equal((await userRow(nonOwner.id)).must_change_password, 0)
    const r = await run(resetOwner, ['--username', 'umar'])
    assert.equal(r.code, 0)
    assert.equal((await db.get("SELECT status FROM users WHERE username = 'umar'")).status, 'active')
    assert.equal((await run(resetOwner, ['--wat'])).code, 2)
  })

  test('reset-owner with no owner, or several and no --username, fails clearly', async () => {
    const second = await mkUser({ username: 'owner2' })
    const role = await roleQ.findAppRole(db, 'direktori', 'pemilik')
    await roleQ.setDirectRole(db, { userId: second.id, appId: role.appId, roleId: role.id })
    const many = await run(resetOwner, [])
    assert.equal(many.code, 1)
    assert.match(many.errors, /--username/)
    await db.run('DELETE FROM user_roles WHERE app_role_id = ?', [role.id])
    const none = await run(resetOwner, [])
    assert.equal(none.code, 1)
    assert.match(none.errors, /create-owner/)
  })
})
