// scripts/reset-owner.js — break-glass: reset the directory Pemilik's password and 2FA (SPEC F21, trap 16).
//   docker exec <container> npm run reset-owner [-- --username umar]
// Prints a new temporary password once. Clears TOTP, backup codes and passkeys, ends the owner's sessions and
// OIDC grants, and writes an `owner.reset` audit row. Never prints any existing hash.
import { TEMP_PASSWORD_DAYS } from '../config.js'
import { now } from '../db.js'
import { generateTempPassword, hashPassword } from '../lib/passwords.js'
import { revokeUser } from '../oidc/revoke.js'
import { writeAudit } from '../queries/audit.js'
import { deleteUserSessions } from '../queries/sessions.js'
import { ownerHolders, parse, runCli } from './_shared.js'

/** @returns {Promise<number>} process exit code */
export async function main(args, { db, out }) {
  let v
  try {
    v = parse(args, { username: { type: 'string' } })
  } catch (err) {
    out.error(`${err.message}\nGuna: npm run reset-owner [-- --username <nama>]`)
    return 2
  }
  const owners = await ownerHolders(db)
  let owner
  if (v.username) {
    owner = owners.find((o) => o.username === v.username.trim())
    if (!owner) {
      out.error('Pengguna itu bukan Pemilik direktori.')
      return 1
    }
  } else if (owners.length === 1) {
    owner = owners[0]
  } else {
    out.error(owners.length === 0 ? 'Tiada Pemilik direktori. Guna "npm run create-owner".' : 'Lebih daripada seorang Pemilik. Nyatakan --username.')
    return 1
  }

  const temp = generateTempPassword()
  const hash = await hashPassword(temp)
  const expires = new Date(Date.now() + TEMP_PASSWORD_DAYS * 24 * 3600 * 1000).toISOString()
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_expires_at = ?, password_changed_at = ?,
         totp_secret_enc = NULL, totp_enabled = 0, totp_last_step = NULL, status = 'active', disabled_at = NULL
       WHERE id = ?`,
      [hash, expires, now(), owner.id],
    )
    await tx.run('DELETE FROM backup_codes WHERE user_id = ?', [owner.id])
    await tx.run('DELETE FROM passkeys WHERE user_id = ?', [owner.id])
    await deleteUserSessions(tx, owner.id)
    await revokeUser(owner.id, { tx })
    await writeAudit(tx, {
      actorName: 'skrip reset-owner',
      action: 'owner.reset',
      targetType: 'user',
      targetId: owner.id,
      detail: { username: owner.username, reenabled: owner.status !== 'active' },
    })
  })

  out.log(`Akaun Pemilik diset semula: ${owner.username}`)
  out.log(`Kata laluan sementara (dipaparkan sekali sahaja): ${temp}`)
  out.log(`Sah sehingga ${expires}. Pengesahan dua langkah dan kunci laluan telah dibuang; sesi ditamatkan.`)
  return 0
}

await runCli(import.meta.url, main)
