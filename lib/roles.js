// lib/roles.js — THE place that decides effective roles, 2FA requirement and management rights (SPEC §5.2).
// Pure: input is RoleRow[] from queries/roles.js.

/**
 * RoleRow = { appId, clientId, appActive, roleId, key, label, rank, requires2fa, managesApp, protected,
 *             source: 'direct'|'group', groupId?: number, groupName?: string }
 * Every ACTIVE account implicitly holds direktori:pengguna (pass { userActive }).
 */

const IMPLICIT = Object.freeze({
  appId: null,
  clientId: 'direktori',
  appActive: true,
  roleId: null,
  key: 'pengguna',
  label: 'Pengguna',
  rank: 10,
  requires2fa: false,
  managesApp: false,
  protected: false,
  source: 'implicit',
})

/** Rows that count: active apps only, plus the implicit pengguna role for active users. */
function held(rows, { userActive = true } = {}) {
  if (!userActive) return []
  const out = (rows ?? []).filter((r) => r.appActive)
  if (!out.some((r) => r.clientId === 'direktori' && r.key === 'pengguna')) out.push(IMPLICIT)
  return out
}

/** Roles in one client, deduped by key, highest rank first. [{ key, label, rank, requires2fa, managesApp, protected, sources }] */
export function effectiveRoles(rows, clientId, opts = {}) {
  const byKey = new Map()
  for (const r of held(rows, opts)) {
    if (r.clientId !== clientId) continue
    let e = byKey.get(r.key)
    if (!e) {
      e = {
        key: r.key,
        label: r.label,
        rank: r.rank,
        requires2fa: !!r.requires2fa,
        managesApp: !!r.managesApp,
        protected: !!r.protected,
        sources: [],
      }
      byKey.set(r.key, e)
    }
    const s = r.source === 'group' ? r.groupName : 'direct'
    if (r.source !== 'implicit' && s != null && !e.sources.includes(s)) e.sources.push(s)
  }
  return [...byKey.values()].sort((a, b) => b.rank - a.rank)
}

/** Highest-rank role in the client, or null. */
export const highestRole = (rows, clientId, opts) => effectiveRoles(rows, clientId, opts)[0] ?? null

/** Every client_id where the user has ≥1 role (includes 'direktori' for active users). */
export function clientsWithRoles(rows, opts) {
  return [...new Set(held(rows, opts).map((r) => r.clientId))]
}

/** True if any held role (any app, active apps only) has requires_2fa. */
export const requires2fa = (rows) => held(rows).some((r) => r.requires2fa)

const holds = (rows, clientId, keys) => held(rows).some((r) => r.clientId === clientId && keys.includes(r.key))

/** Holds direktori:pentadbir or direktori:pemilik. */
export const isDirectoryAdmin = (rows) => holds(rows, 'direktori', ['pentadbir', 'pemilik'])

/** Holds direktori:pemilik. */
export const isOwner = (rows) => holds(rows, 'direktori', ['pemilik'])

/** client_ids (excluding 'direktori') where the user holds a manages_app role. */
export function managedClientIds(rows) {
  return [...new Set(held(rows).filter((r) => r.managesApp && r.clientId !== 'direktori').map((r) => r.clientId))]
}

/** May the actor see the admin area at all (directory admin or manager of ≥1 app)? */
export const canUseAdminArea = (rows) => isDirectoryAdmin(rows) || managedClientIds(rows).length > 0

/**
 * May the actor set a role in this client? role = the AppRole being granted/revoked (or null = clearing).
 * Directory admins: any non-protected role in any app. direktori:pemilik: protected roles too.
 * App managers: non-protected roles in their managed apps only.
 * `currentRole` (optional) is the target's current direct role; touching a protected one also needs the owner.
 * @returns {{ ok: true } | { ok: false, code: 'forbidden'|'protected_role' }}
 */
export function canSetRole(actorRows, clientId, role, currentRole = null) {
  const touchesProtected = !!(role?.protected || currentRole?.protected)
  const owner = isOwner(actorRows)
  const allowed = isDirectoryAdmin(actorRows) || managedClientIds(actorRows).includes(clientId)
  if (!allowed) return { ok: false, code: 'forbidden' }
  if (touchesProtected && !owner) return { ok: false, code: 'protected_role' }
  return { ok: true }
}
