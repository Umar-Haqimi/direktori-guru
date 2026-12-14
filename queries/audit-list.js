// queries/audit-list.js — filtered, paged listing of audit_log for the admin screen (docs/API.md §6.4).
// Every filter value is a bound parameter; only fixed SQL fragments are concatenated.

const FORBIDDEN_KEYS = /pass|secret|token|code|bundle|otp|totp|hash|cookie/i // same rule as queries/audit.js

/** Defence in depth: rows written before a scrub rule existed must not leak through the API. */
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub)
  if (!v || typeof v !== 'object') return v
  const out = {}
  for (const [k, x] of Object.entries(v)) if (!FORBIDDEN_KEYS.test(k)) out[k] = scrub(x)
  return out
}

function parseDetail(s) {
  try {
    const v = JSON.parse(s ?? '{}')
    return v && typeof v === 'object' ? scrub(v) : {}
  } catch {
    return {}
  }
}

const KL_OFFSET = '+08:00' // Asia/Kuala_Lumpur has no DST

/** 'YYYY-MM-DD' (Kuala Lumpur) → UTC ISO instant of that day's 00:00 there. null when not a real date. */
export function klDayStartUtc(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const d = new Date(`${day}T00:00:00${KL_OFFSET}`)
  if (Number.isNaN(d.getTime())) return null
  // reject 2026-02-30 style overflow
  const back = new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10)
  return back === day ? d.toISOString() : null
}

/** UTC ISO of the start of the day after `day` (exclusive upper bound). */
export function klNextDayStartUtc(day) {
  const start = klDayStartUtc(day)
  return start && new Date(new Date(start).getTime() + 24 * 3600 * 1000).toISOString()
}

/**
 * @param {object} q db or tx
 * @param {{user?:number, app?:string, action?:string, from?:string, to?:string, page:number, pageSize:number}} f
 * `user` matches rows the user performed (actor_id) or that concern them (target_type 'user').
 */
export async function listAudit(q, f) {
  const where = []
  const params = []
  if (f.user != null) {
    where.push("(l.actor_id = ? OR (l.target_type = 'user' AND l.target_id = ?))")
    params.push(f.user, String(f.user))
  }
  if (f.app) {
    where.push('a.client_id = ?')
    params.push(f.app)
  }
  if (f.action) {
    where.push('l.action = ?')
    params.push(f.action)
  }
  if (f.from) {
    where.push('l.at >= ?')
    params.push(klDayStartUtc(f.from))
  }
  if (f.to) {
    where.push('l.at < ?')
    params.push(klNextDayStartUtc(f.to))
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const from = 'FROM audit_log l LEFT JOIN apps a ON a.id = l.app_id'
  const totalRow = await q.get(`SELECT COUNT(*) AS n ${from} ${clause}`, params)
  const rows = await q.all(
    `SELECT l.id, l.at, l.actor_id, l.actor_name, l.action, l.target_type, l.target_id, l.ip, l.detail,
            a.client_id AS app_client_id, a.name AS app_name
       ${from} ${clause} ORDER BY l.at DESC, l.id DESC LIMIT ? OFFSET ?`,
    [...params, f.pageSize, (f.page - 1) * f.pageSize],
  )
  return {
    total: Number(totalRow?.n ?? 0),
    items: rows.map((r) => ({
      id: r.id,
      at: r.at,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      app: r.app_client_id ? { clientId: r.app_client_id, name: r.app_name } : null,
      ip: r.ip,
      detail: parseDetail(r.detail),
    })),
  }
}
