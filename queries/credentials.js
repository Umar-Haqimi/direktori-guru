// queries/credentials.js — passkeys, backup codes and one-shot auth challenges. `q` is db or a transaction handle.
import { now } from '../db.js'
import { BACKUP_CODE_COUNT, CHALLENGE_TTL_MS, config } from '../config.js'
import { hmacHex, newBackupCode, newToken, normaliseBackupCode } from '../lib/secrets.js'

// ---------------------------------------------------------------- passkeys

const toPasskey = (r) =>
  r && {
    id: r.id,
    userId: r.user_id,
    credentialId: r.credential_id,
    publicKey: Buffer.from(r.public_key),
    counter: Number(r.counter),
    transports: JSON.parse(r.transports || '[]'),
    deviceName: r.device_name,
  }

export const findPasskeyByCredentialId = async (q, credentialId) =>
  toPasskey(await q.get('SELECT * FROM passkeys WHERE credential_id = ?', [credentialId]))

export const touchPasskey = (q, id, counter) =>
  q.run('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?', [counter, now(), id])

// ---------------------------------------------------------------- backup codes

/** HMAC of the canonical code, keyed with config.keys.backupCodes and bound to the user id (D-APP-10). */
export const hashBackupCode = (userId, code) => hmacHex(config.keys.backupCodes, `${userId}:${normaliseBackupCode(code)}`)

/**
 * Replace all of a user's backup codes with BACKUP_CODE_COUNT new ones (call inside a transaction).
 * @returns {Promise<string[]>} the plaintext codes — show once, never store
 */
export async function replaceBackupCodes(tx, userId) {
  await tx.run('DELETE FROM backup_codes WHERE user_id = ?', [userId])
  const codes = new Set()
  while (codes.size < BACKUP_CODE_COUNT) codes.add(newBackupCode())
  for (const code of codes) {
    await tx.run('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)', [userId, hashBackupCode(userId, code)])
  }
  return [...codes]
}

/** Spend a backup code. Single use, atomic. @returns {Promise<boolean>} */
export async function consumeBackupCode(q, userId, code) {
  const row = await q.get('SELECT id FROM backup_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL', [
    userId,
    hashBackupCode(userId, code),
  ])
  if (!row) return false
  const r = await q.run('UPDATE backup_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', [now(), row.id])
  return r.changes === 1
}

export async function countBackupCodesLeft(q, userId) {
  const r = await q.get('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ? AND used_at IS NULL', [userId])
  return Number(r?.n ?? 0)
}

// ---------------------------------------------------------------- challenges (auth_challenges)

/** Drop expired challenges. */
export const sweepChallenges = (q) => q.run('DELETE FROM auth_challenges WHERE expires_at <= ?', [now()])

/** Store a challenge. `id` defaults to a random token. */
export async function putChallenge(q, { id = newToken(24), kind, userId = null, value }) {
  await q.run('INSERT INTO auth_challenges (id, kind, user_id, value, expires_at) VALUES (?, ?, ?, ?, ?)', [
    id,
    kind,
    userId,
    value,
    new Date(Date.now() + CHALLENGE_TTL_MS).toISOString(),
  ])
  return id
}

/**
 * Single-use read: deletes the row and returns it if it exists, has this kind (and user, when given) and hasn't
 * expired; otherwise null. The row is gone either way, so a challenge can never be tried twice.
 */
export async function takeChallenge(q, { id, kind, userId = null }) {
  const row = await q.get('SELECT id, kind, user_id, value, expires_at FROM auth_challenges WHERE id = ?', [id])
  if (!row) return null
  const r = await q.run('DELETE FROM auth_challenges WHERE id = ?', [id])
  if (r.changes !== 1) return null // someone else took it first
  if (row.kind !== kind || row.expires_at <= now()) return null
  if (userId != null && row.user_id !== userId) return null
  return { id: row.id, userId: row.user_id, value: row.value }
}

/** The caller's TOTP-setup challenge (not consumed; finish() consumes it), or null. */
export async function getTotpSetupChallenge(q, userId) {
  const row = await q.get(
    "SELECT id, value FROM auth_challenges WHERE kind = 'totp_setup' AND user_id = ? AND expires_at > ? ORDER BY expires_at DESC",
    [userId, now()],
  )
  return row ? { id: row.id, value: row.value } : null
}

export const deleteTotpSetupChallenges = (q, userId) =>
  q.run("DELETE FROM auth_challenges WHERE kind = 'totp_setup' AND user_id = ?", [userId])
