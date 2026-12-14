// queries/security.js — SQL for Keselamatan akaun and the launcher (docs/API.md §4–5). `q` is db or a transaction.
import { now } from '../db.js'

const toPasskey = (r) => r && { id: r.id, deviceName: r.device_name, createdAt: r.created_at, lastUsedAt: r.last_used_at ?? null }

export async function listPasskeys(q, userId) {
  const rows = await q.all('SELECT id, device_name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY id', [userId])
  return rows.map(toPasskey)
}

/** Passkeys with what registration needs to exclude them (credential id + transports). */
export async function listPasskeyCredentials(q, userId) {
  const rows = await q.all('SELECT credential_id, transports FROM passkeys WHERE user_id = ? ORDER BY id', [userId])
  return rows.map((r) => ({ credentialId: r.credential_id, transports: JSON.parse(r.transports || '[]') }))
}

/** A passkey, only if it belongs to `userId` (no IDOR). */
export async function getOwnPasskey(q, userId, id) {
  return toPasskey(await q.get('SELECT id, device_name, created_at, last_used_at FROM passkeys WHERE id = ? AND user_id = ?', [id, userId]))
}

export async function insertPasskey(q, { userId, credentialId, publicKey, counter, transports, deviceName }) {
  const r = await q.run(
    `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, device_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, credentialId, Buffer.from(publicKey), counter ?? 0, JSON.stringify(transports ?? []), deviceName, now()],
  )
  return r.lastInsertId
}

export async function renameOwnPasskey(q, userId, id, deviceName) {
  const r = await q.run('UPDATE passkeys SET device_name = ? WHERE id = ? AND user_id = ?', [deviceName, id, userId])
  return r.changes === 1
}

export async function deleteOwnPasskey(q, userId, id) {
  const r = await q.run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', [id, userId])
  return r.changes === 1
}

export const deleteRegistrationChallenges = (q, userId) =>
  q.run("DELETE FROM auth_challenges WHERE kind = 'webauthn_reg' AND user_id = ?", [userId])

export async function getPasswordChangedAt(q, userId) {
  const r = await q.get('SELECT password_changed_at FROM users WHERE id = ?', [userId])
  return r?.password_changed_at ?? null
}

/** Turn TOTP off and forget the secret. */
export const disableTotp = (q, userId) =>
  q.run('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_last_step = NULL WHERE id = ?', [userId])

export const deleteBackupCodes = (q, userId) => q.run('DELETE FROM backup_codes WHERE user_id = ?', [userId])

export const dismissPasskeyNudge = (q, userId) => q.run('UPDATE users SET passkey_nudge_at = ? WHERE id = ?', [now(), userId])

// ---------------------------------------------------------------- devices (sessions)

/** Live full sessions of a user, most recently seen first. */
export async function listFullSessions(q, userId) {
  const rows = await q.all(
    `SELECT id, user_agent, ip, created_at, last_seen_at FROM sessions
      WHERE user_id = ? AND stage = 'full' AND expires_at > ? ORDER BY last_seen_at DESC, created_at DESC`,
    [userId, now()],
  )
  return rows.map((r) => ({ id: r.id, userAgent: r.user_agent, ip: r.ip, createdAt: r.created_at, lastSeenAt: r.last_seen_at }))
}

/** One session, only if it belongs to `userId`. */
export async function getOwnSession(q, userId, id) {
  const r = await q.get('SELECT id, user_agent FROM sessions WHERE id = ? AND user_id = ?', [id, userId])
  return r ? { id: r.id, userAgent: r.user_agent } : null
}

export async function deleteOwnSession(q, userId, id) {
  const r = await q.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, userId])
  return r.changes === 1
}

/** End all of a user's sessions but one. @returns {Promise<number>} how many ended */
export async function deleteOtherSessions(q, userId, keepId) {
  const r = await q.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, keepId])
  return r.changes
}

// ---------------------------------------------------------------- launcher

/** Active, non-directory apps. */
export async function listLaunchableApps(q) {
  const rows = await q.all('SELECT client_id, name, home_url, icon FROM apps WHERE active = 1 AND is_directory = 0 ORDER BY name')
  return rows.map((r) => ({ clientId: r.client_id, name: r.name, homeUrl: r.home_url, icon: r.icon }))
}
