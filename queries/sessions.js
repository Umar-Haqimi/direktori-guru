// queries/sessions.js — directory sessions (docs/API.md §0–1). `sessions.id` = sha256(token) hex; the token itself
// only ever lives in the cookie. `q` is db or a transaction handle.
import { now } from '../db.js'
import { FULL_SESSION_MS, PARTIAL_SESSION_MS, SESSION_TOUCH_MS } from '../config.js'
import { newToken, sha256Hex } from '../lib/secrets.js'
import { fail } from '../lib/errors.js'

export const hashToken = (token) => sha256Hex(String(token))

/** Lifetime of a stage: full slides 14 days, intermediate stages live 10 minutes. */
export const ttlFor = (stage) => (stage === 'full' ? FULL_SESSION_MS : PARTIAL_SESSION_MS)

const iso = (ms) => new Date(ms).toISOString()

const toSession = (r) => ({
  id: r.id,
  userId: r.user_id,
  stage: r.stage,
  amr: JSON.parse(r.amr || '[]'),
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastSeenAt: r.last_seen_at,
  userAgent: r.user_agent,
  ip: r.ip,
})

/** Insert a session; returns the raw token (for the cookie, never stored) and the session. */
export async function createSession(q, { userId, stage, amr, ip = null, userAgent = null, createdAt = null }) {
  const token = newToken(32)
  const id = hashToken(token)
  const t = Date.now()
  const created = createdAt ?? iso(t)
  const expiresAt = iso(t + ttlFor(stage))
  await q.run(
    `INSERT INTO sessions (id, user_id, stage, amr, created_at, expires_at, last_seen_at, user_agent, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, userId, stage, JSON.stringify(amr), created, expiresAt, iso(t), userAgent ? String(userAgent).slice(0, 255) : null, ip],
  )
  return { token, session: { id, userId, stage, amr, createdAt: created, expiresAt, lastSeenAt: iso(t), userAgent, ip } }
}

/**
 * Privilege change (stage change): the old row is deleted and a new row with a NEW token is created. Call inside
 * the same transaction as the change that caused it. `created_at` (the sign-in time) is carried over.
 */
export async function rotateSession(tx, old, { stage, amr, ip = old.ip, userAgent = old.userAgent }) {
  const r = await tx.run('DELETE FROM sessions WHERE id = ?', [old.id])
  if (r.changes !== 1) fail(401, 'not_authenticated') // lost a race: the caller's transaction rolls back
  return createSession(tx, { userId: old.userId, stage, amr, ip, userAgent, createdAt: old.createdAt })
}

/**
 * Look a cookie token up. Returns { session, user } or null. Expired sessions and sessions of disabled or deleted
 * users are dead (and deleted).
 */
export async function findSessionByToken(q, token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null
  const id = hashToken(token)
  const r = await q.get(
    `SELECT s.id, s.user_id, s.stage, s.amr, s.created_at, s.expires_at, s.last_seen_at, s.user_agent, s.ip,
            u.sub, u.username, u.name, u.status, u.must_change_password, u.totp_enabled, u.passkey_nudge_at,
            (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`,
    [id],
  )
  if (!r) return null
  if (r.expires_at <= now() || r.status !== 'active') {
    await q.run('DELETE FROM sessions WHERE id = ?', [id])
    return null
  }
  return {
    session: toSession(r),
    user: {
      id: r.user_id,
      sub: r.sub,
      username: r.username,
      name: r.name,
      status: r.status,
      mustChangePassword: !!r.must_change_password,
      totpEnabled: !!r.totp_enabled,
      hasPasskey: Number(r.passkey_count) > 0,
      passkeyNudgeAt: r.passkey_nudge_at,
    },
  }
}

/**
 * Slide a full session's expiry and bump last_seen_at, at most every SESSION_TOUCH_MS.
 * Intermediate stages never slide. @returns {Promise<boolean>} true when the row was touched
 */
export async function touchSession(q, session) {
  const t = Date.now()
  if (t - Date.parse(session.lastSeenAt) < SESSION_TOUCH_MS) return false
  if (session.stage === 'full') {
    await q.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?', [iso(t), iso(t + FULL_SESSION_MS), session.id])
  } else {
    await q.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [iso(t), session.id])
  }
  return true
}

export const deleteSession = (q, id) => q.run('DELETE FROM sessions WHERE id = ?', [id])

/** End every session of a user, optionally keeping one (by sessions.id). */
export const deleteUserSessions = (q, userId, exceptId = null) =>
  exceptId
    ? q.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, exceptId])
    : q.run('DELETE FROM sessions WHERE user_id = ?', [userId])

/** Housekeeping: drop expired rows. */
export const purgeExpiredSessions = (q) => q.run('DELETE FROM sessions WHERE expires_at <= ?', [now()])
