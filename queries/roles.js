// queries/roles.js — role-reading/writing SQL (SPEC §5.2). `q` is db or a transaction handle.
import { now } from '../db.js'

const ROLE_COLS = `ar.id AS role_id, ar.role_key, ar.label, ar.role_rank, ar.requires_2fa, ar.manages_app, ar.protected,
  a.id AS app_id, a.client_id, a.active AS app_active`

const toRow = (r, extra) => ({
  appId: r.app_id,
  clientId: r.client_id,
  appActive: !!r.app_active,
  roleId: r.role_id,
  key: r.role_key,
  label: r.label,
  rank: r.role_rank,
  requires2fa: !!r.requires_2fa,
  managesApp: !!r.manages_app,
  protected: !!r.protected,
  ...extra,
})

const toAppRole = (r) => ({
  id: r.role_id,
  key: r.role_key,
  label: r.label,
  rank: r.role_rank,
  requires2fa: !!r.requires_2fa,
  managesApp: !!r.manages_app,
  protected: !!r.protected,
})

/** All role rows (direct + via groups) for a user. */
export async function getUserRoleRows(q, userId) {
  const direct = await q.all(
    `SELECT ${ROLE_COLS} FROM user_roles ur
       JOIN app_roles ar ON ar.id = ur.app_role_id
       JOIN apps a ON a.id = ar.app_id
      WHERE ur.user_id = ?`,
    [userId],
  )
  const viaGroup = await q.all(
    `SELECT ${ROLE_COLS}, g.id AS group_id, g.name AS group_name FROM group_members gm
       JOIN teacher_groups g ON g.id = gm.group_id
       JOIN group_roles gr ON gr.group_id = g.id
       JOIN app_roles ar ON ar.id = gr.app_role_id
       JOIN apps a ON a.id = ar.app_id
      WHERE gm.user_id = ?`,
    [userId],
  )
  return [
    ...direct.map((r) => toRow(r, { source: 'direct' })),
    ...viaGroup.map((r) => toRow(r, { source: 'group', groupId: r.group_id, groupName: r.group_name })),
  ]
}

/** { user: { id, sub, status }, rows } or null. */
export async function getRoleRowsBySub(q, sub) {
  const user = await q.get('SELECT id, sub, status FROM users WHERE sub = ?', [sub])
  if (!user) return null
  return { user, rows: await getUserRoleRows(q, user.id) }
}

/** Roles of one app, rank desc. */
export async function listAppRoles(q, clientId) {
  const rows = await q.all(
    `SELECT ${ROLE_COLS} FROM app_roles ar JOIN apps a ON a.id = ar.app_id
      WHERE a.client_id = ? ORDER BY ar.role_rank DESC, ar.id`,
    [clientId],
  )
  return rows.map(toAppRole)
}

/** AppRole & { appId } or null. */
export async function findAppRole(q, clientId, key) {
  const r = await q.get(
    `SELECT ${ROLE_COLS} FROM app_roles ar JOIN apps a ON a.id = ar.app_id
      WHERE a.client_id = ? AND ar.role_key = ?`,
    [clientId, key],
  )
  return r ? { ...toAppRole(r), appId: r.app_id } : null
}

/** The user's direct role in an app (API model: at most one). */
export async function getDirectRole(q, userId, appId) {
  const r = await q.get(
    `SELECT ${ROLE_COLS} FROM user_roles ur
       JOIN app_roles ar ON ar.id = ur.app_role_id
       JOIN apps a ON a.id = ar.app_id
      WHERE ur.user_id = ? AND ar.app_id = ?
      ORDER BY ar.role_rank DESC`,
    [userId, appId],
  )
  return r ? toAppRole(r) : null
}

/** Replace the user's direct roles in an app with roleId (or none when null). Call inside a transaction. */
export async function setDirectRole(tx, { userId, appId, roleId = null, grantedBy = null }) {
  await tx.run(
    `DELETE FROM user_roles WHERE user_id = ?
       AND app_role_id IN (SELECT id FROM app_roles WHERE app_id = ?)`,
    [userId, appId],
  )
  if (roleId != null) {
    await tx.run('INSERT INTO user_roles (user_id, app_role_id, granted_by, granted_at) VALUES (?, ?, ?, ?)', [
      userId,
      roleId,
      grantedBy,
      now(),
    ])
  }
}

/** Direct holders of a role. */
export async function countHolders(q, appRoleId) {
  const r = await q.get('SELECT COUNT(*) AS n FROM user_roles WHERE app_role_id = ?', [appRoleId])
  return Number(r?.n ?? 0)
}

/** Active users holding direktori:pemilik directly. */
export async function countActiveOwners(q) {
  const r = await q.get(
    `SELECT COUNT(*) AS n FROM user_roles ur
       JOIN app_roles ar ON ar.id = ur.app_role_id
       JOIN apps a ON a.id = ar.app_id
       JOIN users u ON u.id = ur.user_id
      WHERE a.client_id = 'direktori' AND ar.role_key = 'pemilik' AND u.status = 'active'`,
  )
  return Number(r?.n ?? 0)
}
