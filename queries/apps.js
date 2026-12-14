// queries/apps.js — apps/clients and their role lists for the admin API (docs/API.md §6.3). `q` is db or a tx handle.
import { now } from '../db.js'

const APP_COLS = `id, client_id, name, home_url, redirect_uris, post_logout_redirect_uris, secret_hash, icon, dev,
  is_directory, active`

const parseList = (s) => {
  try {
    const v = JSON.parse(s ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

const toRole = (r) => ({
  id: r.id,
  key: r.role_key,
  label: r.label,
  rank: r.role_rank,
  requires2fa: !!r.requires_2fa,
  managesApp: !!r.manages_app,
  protected: !!r.protected,
})

/** Internal row (includes secretHash; never send it to a client — use toApp). */
const toRow = (r) =>
  r && {
    id: r.id,
    clientId: r.client_id,
    name: r.name,
    homeUrl: r.home_url,
    redirectUris: parseList(r.redirect_uris),
    postLogoutRedirectUris: parseList(r.post_logout_redirect_uris),
    secretHash: r.secret_hash,
    icon: r.icon,
    dev: !!r.dev,
    active: !!r.active,
    isDirectory: !!r.is_directory,
  }

/** API shape (App in §6.3): no hash, only `hasSecret`. */
export const toApp = (row, { userCount = 0, roles = [] } = {}) => {
  const { secretHash, ...rest } = row
  return { ...rest, hasSecret: !!secretHash, userCount, roles }
}

export async function findAppRow(q, id) {
  return toRow(await q.get(`SELECT ${APP_COLS} FROM apps WHERE id = ?`, [id]))
}

export async function findAppRowByClientId(q, clientId) {
  return toRow(await q.get(`SELECT ${APP_COLS} FROM apps WHERE client_id = ?`, [clientId]))
}

export async function listRoles(q, appId) {
  const rows = await q.all('SELECT * FROM app_roles WHERE app_id = ? ORDER BY role_rank DESC, id', [appId])
  return rows.map(toRole)
}

export async function findRole(q, appId, roleId) {
  const r = await q.get('SELECT * FROM app_roles WHERE id = ? AND app_id = ?', [roleId, appId])
  return r ? toRole(r) : null
}

/** Distinct people holding any role in the app (direct or via a group); for the directory app, all active users. */
export async function countAppUsers(q, app) {
  if (app.isDirectory) {
    const r = await q.get("SELECT COUNT(*) AS n FROM users WHERE status = 'active'")
    return Number(r?.n ?? 0)
  }
  const r = await q.get(
    `SELECT COUNT(*) AS n FROM (
       SELECT ur.user_id AS uid FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id WHERE ar.app_id = ?
       UNION
       SELECT gm.user_id AS uid FROM group_members gm JOIN group_roles gr ON gr.group_id = gm.group_id
         JOIN app_roles ar ON ar.id = gr.app_role_id WHERE ar.app_id = ?
     ) t`,
    [app.id, app.id],
  )
  return Number(r?.n ?? 0)
}

/** Full App objects, directory first then by name. `onlyClientIds` limits the list (app managers). */
export async function listApps(q, { onlyClientIds = null } = {}) {
  let rows = (await q.all(`SELECT ${APP_COLS} FROM apps ORDER BY is_directory DESC, name, id`)).map(toRow)
  if (onlyClientIds) rows = rows.filter((a) => onlyClientIds.includes(a.clientId))
  const out = []
  for (const row of rows) out.push(toApp(row, { userCount: await countAppUsers(q, row), roles: await listRoles(q, row.id) }))
  return out
}

export async function getApp(q, id) {
  const row = await findAppRow(q, id)
  if (!row) return null
  return toApp(row, { userCount: await countAppUsers(q, row), roles: await listRoles(q, row.id) })
}

/** Insert an active client with its secret hash. Throws the driver's unique error on a clashing client_id. */
export async function insertApp(tx, { clientId, name, homeUrl, redirectUris, postLogoutRedirectUris, icon, dev, secretHash }) {
  const r = await tx.run(
    `INSERT INTO apps (client_id, name, home_url, redirect_uris, post_logout_redirect_uris, secret_hash, icon, dev,
       is_directory, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`,
    [clientId, name, homeUrl, JSON.stringify(redirectUris), JSON.stringify(postLogoutRedirectUris), secretHash, icon ?? null, dev ? 1 : 0, now()],
  )
  return r.lastInsertId
}

const COLUMN = {
  name: 'name',
  homeUrl: 'home_url',
  icon: 'icon',
  dev: 'dev',
  redirectUris: 'redirect_uris',
  postLogoutRedirectUris: 'post_logout_redirect_uris',
}

/** Update only the given settings (keys of COLUMN). */
export async function updateAppSettings(tx, id, patch) {
  const sets = []
  const params = []
  for (const [k, v] of Object.entries(patch)) {
    if (!COLUMN[k]) continue
    sets.push(`${COLUMN[k]} = ?`)
    params.push(k === 'dev' ? (v ? 1 : 0) : Array.isArray(v) ? JSON.stringify(v) : v)
  }
  if (!sets.length) return
  await tx.run(`UPDATE apps SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
}

export const setSecretHash = (tx, id, hash) => tx.run('UPDATE apps SET secret_hash = ? WHERE id = ?', [hash, id])
export const setActive = (tx, id, active) => tx.run('UPDATE apps SET active = ? WHERE id = ?', [active ? 1 : 0, id])

export async function insertRole(tx, appId, { key, label, rank, requires2fa, managesApp }) {
  const r = await tx.run(
    `INSERT INTO app_roles (app_id, role_key, label, role_rank, requires_2fa, manages_app, protected)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    [appId, key, label, rank, requires2fa ? 1 : 0, managesApp ? 1 : 0],
  )
  return r.lastInsertId
}

const ROLE_COLUMN = { label: 'label', rank: 'role_rank', requires2fa: 'requires_2fa', managesApp: 'manages_app' }

export async function updateRole(tx, roleId, patch) {
  const sets = []
  const params = []
  for (const [k, v] of Object.entries(patch)) {
    if (!ROLE_COLUMN[k]) continue
    sets.push(`${ROLE_COLUMN[k]} = ?`)
    params.push(typeof v === 'boolean' ? (v ? 1 : 0) : v)
  }
  if (!sets.length) return
  await tx.run(`UPDATE app_roles SET ${sets.join(', ')} WHERE id = ?`, [...params, roleId])
}

/** People holding the role directly or through a group mapping. */
export async function roleUsage(q, roleId) {
  const a = await q.get('SELECT COUNT(*) AS n FROM user_roles WHERE app_role_id = ?', [roleId])
  const b = await q.get('SELECT COUNT(*) AS n FROM group_roles WHERE app_role_id = ?', [roleId])
  return Number(a?.n ?? 0) + Number(b?.n ?? 0)
}

export const deleteRole = (tx, roleId) => tx.run('DELETE FROM app_roles WHERE id = ?', [roleId])
