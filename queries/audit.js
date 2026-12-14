// queries/audit.js — FROZEN CONTRACT: the one way to write audit_log (docs/API.md §8).
// Listing/filtering for the admin screen lives in queries/audit-list.js (admin lane).
import { db, now } from '../db.js'

// Keys that must never reach audit_log.detail (SPEC §6). writeAudit drops them defensively.
const FORBIDDEN_KEYS = /pass|secret|token|code|bundle|otp|totp|hash|cookie/i

function scrub(detail) {
  if (!detail || typeof detail !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(detail)) {
    if (FORBIDDEN_KEYS.test(k)) continue
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? scrub(v) : v
  }
  return out
}

/**
 * Insert one audit row. Pass the transaction handle `tx` when inside db.transaction() (SPEC §5.2: role,
 * group and status changes write their audit row in the same transaction); otherwise pass `db`.
 *
 * @param {object} q        db or tx
 * @param {object} entry
 * @param {{id:number,name:string}|null} entry.actor  the signed-in user (null for anonymous, e.g. failed login)
 * @param {string} entry.action      one of docs/API.md §8
 * @param {string} [entry.actorName] used when actor is null (e.g. the attempted username)
 * @param {string} [entry.targetType] 'user' | 'group' | 'app' | 'import' | 'leftover' | 'session'
 * @param {string|number} [entry.targetId]
 * @param {number} [entry.appId]     apps.id when the action concerns one app
 * @param {string} [entry.ip]
 * @param {object} [entry.detail]    small JSON; never secrets
 */
export async function writeAudit(q, { actor = null, actorName, action, targetType = null, targetId = null, appId = null, ip = null, detail = {} }) {
  await q.run(
    `INSERT INTO audit_log (at, actor_id, actor_name, action, target_type, target_id, app_id, ip, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      now(),
      actor?.id ?? null,
      actor?.name ?? actorName ?? '—',
      action,
      targetType,
      targetId == null ? null : String(targetId),
      appId,
      ip,
      JSON.stringify(scrub(detail)),
    ],
  )
}

export { db }
