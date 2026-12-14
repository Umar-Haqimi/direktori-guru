// queries/users.js — user rows the sign-in flow needs. `q` is db or a transaction handle.
import { now } from '../db.js'

const toUser = (r) =>
  r && {
    id: r.id,
    sub: r.sub,
    username: r.username,
    name: r.name,
    status: r.status,
    passwordHash: r.password_hash,
    mustChangePassword: !!r.must_change_password,
    tempPasswordExpiresAt: r.temp_password_expires_at,
    totpSecretEnc: r.totp_secret_enc,
    totpEnabled: !!r.totp_enabled,
    totpLastStep: r.totp_last_step == null ? null : Number(r.totp_last_step),
    webauthnUserHandle: r.webauthn_user_handle,
    passkeyNudgeAt: r.passkey_nudge_at,
  }

const COLS = `id, sub, username, name, status, password_hash, must_change_password, temp_password_expires_at,
  totp_secret_enc, totp_enabled, totp_last_step, webauthn_user_handle, passkey_nudge_at`

export const findUserByUsername = async (q, username) =>
  toUser(await q.get(`SELECT ${COLS} FROM users WHERE username = ?`, [username]))

export const findUserById = async (q, id) => toUser(await q.get(`SELECT ${COLS} FROM users WHERE id = ?`, [id]))

export async function countPasskeys(q, userId) {
  const r = await q.get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', [userId])
  return Number(r?.n ?? 0)
}

/** Replace the stored hash (rehash after sign-in). */
export const replacePasswordHash = (q, userId, hash) => q.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, userId])

/** New own password: clears the temporary-password state. */
export const setOwnPassword = (q, userId, hash) =>
  q.run(
    `UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL,
            password_changed_at = ? WHERE id = ?`,
    [hash, now(), userId],
  )

export const markLogin = (q, userId) => q.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now(), userId])

/**
 * Record the accepted TOTP time step. Atomic replay guard: only succeeds if the step is newer than the stored one.
 * @returns {Promise<boolean>}
 */
export async function claimTotpStep(q, userId, step) {
  const r = await q.run(
    'UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)',
    [step, userId, step],
  )
  return r.changes === 1
}

/** Turn TOTP on with an encrypted secret; `step` = the step of the confirming code (it can't be replayed). */
export const enableTotp = (q, userId, secretEnc, step) =>
  q.run('UPDATE users SET totp_secret_enc = ?, totp_enabled = 1, totp_last_step = ? WHERE id = ?', [secretEnc, step, userId])
