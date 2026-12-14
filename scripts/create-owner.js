// scripts/create-owner.js — create the first directory Pemilik (SPEC F21, trap 16).
//   npm run create-owner -- --username umar --name "Umar Hakim" [--staff-no 123]
// Refuses when a Pemilik already exists (use reset-owner.js to recover that account). Prints a one-time temporary
// password, valid TEMP_PASSWORD_DAYS days; the owner must change it at first sign-in, then set up 2FA.
import { TEMP_PASSWORD_DAYS, USERNAME_RE } from '../config.js'
import { now } from '../db.js'
import { generateTempPassword, hashPassword } from '../lib/passwords.js'
import { newSub, newUserHandle } from '../lib/secrets.js'
import { writeAudit } from '../queries/audit.js'
import { setDirectRole } from '../queries/roles.js'
import { ownerHolders, parse, runCli } from './_shared.js'

const ACTOR = 'skrip create-owner'

/** @returns {Promise<number>} process exit code */
export async function main(args, { db, out }) {
  let v
  try {
    v = parse(args, { username: { type: 'string' }, name: { type: 'string' }, 'staff-no': { type: 'string' } })
  } catch (err) {
    out.error(`${err.message}\nGuna: npm run create-owner -- --username <nama> --name "<nama penuh>" [--staff-no <no>]`)
    return 2
  }
  const username = v.username?.trim()
  const name = v.name?.trim()
  if (!username || !USERNAME_RE.test(username)) {
    out.error('Nama pengguna mesti 3–32 aksara: huruf kecil, nombor, titik atau garis bawah.')
    return 2
  }
  if (!name) {
    out.error('Nama penuh diperlukan (--name).')
    return 2
  }

  if ((await ownerHolders(db)).length > 0) {
    out.error('Pemilik direktori sudah wujud. Guna "npm run reset-owner" untuk memulihkan akaun itu.')
    return 1
  }
  if (await db.get('SELECT id FROM users WHERE username = ?', [username])) {
    out.error('Nama pengguna ini sudah digunakan.')
    return 1
  }
  const role = await db.get(
    `SELECT ar.id, ar.app_id FROM app_roles ar JOIN apps a ON a.id = ar.app_id
      WHERE a.client_id = 'direktori' AND ar.role_key = 'pemilik'`,
  )
  if (!role) {
    out.error('Peranan pemilik tiada dalam pangkalan data. Mulakan aplikasi sekali dahulu.')
    return 1
  }

  const temp = generateTempPassword()
  const hash = await hashPassword(temp)
  const at = now()
  const expires = new Date(Date.now() + TEMP_PASSWORD_DAYS * 24 * 3600 * 1000).toISOString()
  await db.transaction(async (tx) => {
    // re-check inside the transaction so two runs cannot both succeed
    if ((await ownerHolders(tx)).length > 0) throw new Error('Pemilik direktori sudah wujud.')
    const r = await tx.run(
      `INSERT INTO users (sub, username, name, staff_no, status, password_hash, must_change_password,
         temp_password_expires_at, password_changed_at, webauthn_user_handle, created_at)
       VALUES (?, ?, ?, ?, 'active', ?, 1, ?, ?, ?, ?)`,
      [newSub(), username, name, v['staff-no']?.trim() || null, hash, expires, at, newUserHandle(), at],
    )
    await setDirectRole(tx, { userId: r.lastInsertId, appId: role.app_id, roleId: role.id, grantedBy: null })
    const target = { targetType: 'user', targetId: r.lastInsertId }
    await writeAudit(tx, { actorName: ACTOR, action: 'user.created', ...target, detail: { username, via: 'script' } })
    await writeAudit(tx, { actorName: ACTOR, action: 'role.granted', ...target, appId: role.app_id, detail: { role: 'pemilik', via: 'script' } })
  })

  out.log(`Pemilik direktori dicipta: ${username}`)
  out.log(`Kata laluan sementara (dipaparkan sekali sahaja): ${temp}`)
  out.log(`Sah sehingga ${expires}. Pemilik mesti menukarnya semasa log masuk pertama dan menyediakan pengesahan dua langkah.`)
  return 0
}

await runCli(import.meta.url, main)
