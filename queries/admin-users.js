// queries/admin-users.js — SQL for the admin Pengguna API (docs/API.md §6.1). `q` is db or a transaction handle.
// Authorisation lives in routes/admin/users.js; nothing here decides who may do what.
import { now } from '../db.js'
import { newSub, newUserHandle } from '../lib/secrets.js'

const bool = (v) => !!v

// ---------------------------------------------------------------- user rows

const ROW_COLS = `u.id, u.sub, u.username, u.name, u.staff_no, u.phone, u.status, u.totp_enabled,
  u.must_change_password, u.last_login_at, u.created_at, u.disabled_at,
  (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count`

const placeholders = (n) => Array.from({ length: n }, () => '?').join(',')

/**
 * UserRow[] for the given ids, in the order given. `clientIds`: when an array, `roles` only lists those apps
 * (app managers); null = every app.
 */
export async function getUserRows(q, ids, { clientIds = null } = {}) {
  if (!ids.length) return []
  const users = await q.all(`SELECT ${ROW_COLS} FROM users u WHERE u.id IN (${placeholders(ids.length)})`, ids)
  const roleParams = [...ids]
  const rolesSql = (src, join) => `
    SELECT x.user_id AS user_id, a.client_id, a.name AS app_name, ar.role_key, ar.label, ar.role_rank, '${src}' AS source
      FROM ${join}
      JOIN app_roles ar ON ar.id = x.app_role_id
      JOIN apps a ON a.id = ar.app_id
     WHERE x.user_id IN (${placeholders(ids.length)})`
  const direct = await q.all(rolesSql('direct', 'user_roles x'), roleParams)
  const viaGroup = await q.all(
    rolesSql('group', '(SELECT gm.user_id AS user_id, gr.app_role_id AS app_role_id FROM group_members gm JOIN group_roles gr ON gr.group_id = gm.group_id) x'),
    roleParams,
  )
  const byUser = new Map()
  const seenRole = new Set() // a role mapped by several of the user's groups is listed once
  for (const r of [...direct, ...viaGroup]) {
    if (clientIds && !clientIds.includes(r.client_id)) continue
    const k = `${r.user_id}|${r.client_id}|${r.role_key}|${r.source}`
    if (seenRole.has(k)) continue
    seenRole.add(k)
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, [])
    byUser.get(r.user_id).push(r)
  }
  const byId = new Map(users.map((u) => [u.id, u]))
  return ids
    .filter((id) => byId.has(id))
    .map((id) => {
      const u = byId.get(id)
      const roles = (byUser.get(id) ?? [])
        .sort((a, b) => a.client_id.localeCompare(b.client_id) || b.role_rank - a.role_rank || a.source.localeCompare(b.source))
        .map((r) => ({ clientId: r.client_id, appName: r.app_name, roleKey: r.role_key, label: r.label, source: r.source }))
      return {
        id: u.id,
        sub: u.sub,
        username: u.username,
        name: u.name,
        staffNo: u.staff_no,
        phone: u.phone,
        status: u.status,
        totpEnabled: bool(u.totp_enabled),
        passkeyCount: Number(u.passkey_count),
        mustChangePassword: bool(u.must_change_password),
        lastLoginAt: u.last_login_at,
        createdAt: u.created_at,
        disabledAt: u.disabled_at,
        roles,
      }
    })
}

export async function getUserRow(q, id, opts) {
  return (await getUserRows(q, [id], opts))[0] ?? null
}

/** Cheap existence + status read: { id, sub, username, name, status } or null. */
export const findUserBasic = (q, id) => q.get('SELECT id, sub, username, name, status FROM users WHERE id = ?', [id])

// '!' is the escape character: a backslash would be eaten by MySQL's string parsing and break the ESCAPE clause
const likeEscape = (s) => s.replace(/[!%_]/g, (m) => `!${m}`)

/**
 * Filtered, paged list. `scope`: null (directory admin) or the managed client ids (app manager) — role/app filters are
 * confined to those apps. Returns { ids, total }.
 */
export async function listUserIds(q, { q: term, status, app, role, group, page, pageSize, scope = null }) {
  const where = []
  const params = []
  if (term) {
    const like = `%${likeEscape(term.toLowerCase())}%`
    where.push(`(LOWER(u.name) LIKE ? ESCAPE '!' OR LOWER(u.username) LIKE ? ESCAPE '!' OR LOWER(COALESCE(u.staff_no, '')) LIKE ? ESCAPE '!')`)
    params.push(like, like, like)
  }
  if (status) {
    where.push('u.status = ?')
    params.push(status)
  }
  if (group != null) {
    where.push('EXISTS (SELECT 1 FROM group_members gm WHERE gm.user_id = u.id AND gm.group_id = ?)')
    params.push(group)
  }
  if (app || role) {
    const conds = []
    const cp = []
    if (app) {
      conds.push('a.client_id = ?')
      cp.push(app)
    } else if (scope) {
      conds.push(`a.client_id IN (${placeholders(scope.length)})`)
      cp.push(...scope)
    }
    if (role) {
      conds.push('ar.role_key = ?')
      cp.push(role)
    }
    const c = conds.join(' AND ')
    where.push(`(
      EXISTS (SELECT 1 FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id JOIN apps a ON a.id = ar.app_id
               WHERE ur.user_id = u.id AND ${c})
      OR EXISTS (SELECT 1 FROM group_members gm JOIN group_roles gr ON gr.group_id = gm.group_id
                   JOIN app_roles ar ON ar.id = gr.app_role_id JOIN apps a ON a.id = ar.app_id
                  WHERE gm.user_id = u.id AND ${c}))`)
    params.push(...cp, ...cp)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = Number((await q.get(`SELECT COUNT(*) AS n FROM users u ${w}`, params))?.n ?? 0)
  const rows = await q.all(
    `SELECT u.id FROM users u ${w} ORDER BY LOWER(u.name), u.id LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  )
  return { ids: rows.map((r) => r.id), total }
}

export async function usernameTaken(q, username, exceptId = null) {
  const r = exceptId
    ? await q.get('SELECT id FROM users WHERE username = ? AND id <> ?', [username, exceptId])
    : await q.get('SELECT id FROM users WHERE username = ?', [username])
  return !!r
}

/** Insert a teacher with a temporary password (must change on first sign-in). Returns the new id. */
export async function insertTeacher(tx, { name, username, staffNo = null, phone = null, passwordHash, tempExpiresAt }) {
  const at = now()
  const r = await tx.run(
    `INSERT INTO users (sub, username, name, staff_no, phone, status, password_hash, must_change_password,
        temp_password_expires_at, password_changed_at, webauthn_user_handle, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, 1, ?, ?, ?, ?)`,
    [newSub(), username, name, staffNo, phone, passwordHash, tempExpiresAt, at, newUserHandle(), at],
  )
  return r.lastInsertId
}

/** Patch profile fields that are present in `patch` (name, username, staffNo, phone). */
export async function updateProfile(tx, id, patch) {
  const sets = []
  const params = []
  for (const [key, col] of [['name', 'name'], ['username', 'username'], ['staffNo', 'staff_no'], ['phone', 'phone']]) {
    if (key in patch) {
      sets.push(`${col} = ?`)
      params.push(patch[key])
    }
  }
  if (!sets.length) return
  await tx.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
}

export const setDisabled = (tx, id) => tx.run("UPDATE users SET status = 'disabled', disabled_at = ? WHERE id = ?", [now(), id])
export const setEnabled = (tx, id) => tx.run("UPDATE users SET status = 'active', disabled_at = NULL WHERE id = ?", [id])

/** New temporary password: must change on next sign-in, expires at `expiresAt`. */
export const setTempPassword = (tx, id, hash, expiresAt) =>
  tx.run(
    `UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_expires_at = ?, password_changed_at = ?
      WHERE id = ?`,
    [hash, expiresAt, now(), id],
  )

/** Remove TOTP, backup codes and passkeys. */
export async function clearSecondFactors(tx, id) {
  await tx.run('UPDATE users SET totp_secret_enc = NULL, totp_enabled = 0, totp_last_step = NULL WHERE id = ?', [id])
  await tx.run('DELETE FROM backup_codes WHERE user_id = ?', [id])
  await tx.run('DELETE FROM passkeys WHERE user_id = ?', [id])
}

// ---------------------------------------------------------------- detail extras

export const getUserGroups = (q, userId) =>
  q.all(
    `SELECT g.id, g.name FROM group_members gm JOIN teacher_groups g ON g.id = gm.group_id
      WHERE gm.user_id = ? ORDER BY LOWER(g.name), g.id`,
    [userId],
  )

/** [{ clientId, legacyUserId }], optionally confined to some client ids. */
export async function getUserLinks(q, userId, clientIds = null) {
  const rows = await q.all(
    `SELECT a.client_id, l.legacy_user_id FROM user_app_links l JOIN apps a ON a.id = l.app_id
      WHERE l.user_id = ? ORDER BY a.client_id`,
    [userId],
  )
  return rows
    .filter((r) => !clientIds || clientIds.includes(r.client_id))
    .map((r) => ({ clientId: r.client_id, legacyUserId: Number(r.legacy_user_id) }))
}

// ---------------------------------------------------------------- roles panel

/** All apps with their roles, optionally confined to some client ids. */
async function appsWithRoles(q, clientIds) {
  const apps = await q.all('SELECT id, client_id, name FROM apps ORDER BY is_directory DESC, name, id')
  const roles = await q.all(
    'SELECT id, app_id, role_key, label, role_rank, requires_2fa, protected FROM app_roles ORDER BY role_rank DESC, id',
  )
  return apps
    .filter((a) => !clientIds || clientIds.includes(a.client_id))
    .map((a) => ({
      ...a,
      roles: roles.filter((r) => r.app_id === a.id),
    }))
}

/**
 * RolesPanelApp[] for one user. `clientIds`: null = every app, else only those. `canEdit(clientId)` decides the flag.
 */
export async function getRolesPanel(q, userId, { clientIds = null, canEdit }) {
  const apps = await appsWithRoles(q, clientIds)
  if (!apps.length) return []
  const direct = await q.all(
    `SELECT ar.app_id, ar.role_key, ar.role_rank FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id
      WHERE ur.user_id = ?`,
    [userId],
  )
  const viaGroup = await q.all(
    `SELECT ar.app_id, ar.role_key, ar.label, ar.role_rank, g.id AS group_id, g.name AS group_name
       FROM group_members gm JOIN teacher_groups g ON g.id = gm.group_id
       JOIN group_roles gr ON gr.group_id = g.id JOIN app_roles ar ON ar.id = gr.app_role_id
      WHERE gm.user_id = ? ORDER BY ar.role_rank DESC, g.name`,
    [userId],
  )
  return apps.map((a) => {
    const d = direct.filter((r) => r.app_id === a.id).sort((x, y) => y.role_rank - x.role_rank)[0] ?? null
    const inherited = viaGroup.filter((r) => r.app_id === a.id)
    const candidates = [...(d ? [d] : []), ...inherited]
    const top = candidates.sort((x, y) => y.role_rank - x.role_rank)[0] ?? null
    return {
      clientId: a.client_id,
      name: a.name,
      canEdit: !!canEdit(a.client_id),
      options: a.roles.map((r) => ({
        key: r.role_key,
        label: r.label,
        rank: r.role_rank,
        protected: bool(r.protected),
        requires2fa: bool(r.requires_2fa),
      })),
      direct: d ? d.role_key : null,
      inherited: inherited.map((r) => ({ key: r.role_key, label: r.label, group: { id: r.group_id, name: r.group_name } })),
      effective: top ? top.role_key : null,
    }
  })
}

/** Another user (not `exceptUserId`) directly holding this role? (protected roles: at most one holder, any status). */
export async function roleHeldByOther(q, appRoleId, exceptUserId) {
  const r = await q.get('SELECT 1 AS x FROM user_roles WHERE app_role_id = ? AND user_id <> ?', [appRoleId, exceptUserId])
  return !!r
}

/** Does the user hold direktori:pemilik directly (any status)? */
export async function holdsOwnerRole(q, userId) {
  const r = await q.get(
    `SELECT 1 AS x FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id JOIN apps a ON a.id = ar.app_id
      WHERE ur.user_id = ? AND a.client_id = 'direktori' AND ar.role_key = 'pemilik'`,
    [userId],
  )
  return !!r
}

/** Does the user directly hold ANY protected role in this app (not just the highest-ranked direct role)? */
export async function holdsProtectedInApp(q, userId, appId) {
  const r = await q.get(
    `SELECT 1 AS x FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id
      WHERE ur.user_id = ? AND ar.app_id = ? AND ar.protected = 1`,
    [userId, appId],
  )
  return !!r
}

/** Does the user directly hold any protected role (in any app)? */
export async function holdsProtectedRole(q, userId) {
  const r = await q.get(
    `SELECT 1 AS x FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id
      WHERE ur.user_id = ? AND ar.protected = 1`,
    [userId],
  )
  return !!r
}

/** ACTIVE users directly holding direktori:pemilik (countHolders also counts disabled users, so it is not used). */
export async function countActiveOwners(q) {
  const r = await q.get(
    `SELECT COUNT(*) AS n FROM user_roles ur JOIN app_roles ar ON ar.id = ur.app_role_id
       JOIN apps a ON a.id = ar.app_id JOIN users u ON u.id = ur.user_id
      WHERE a.client_id = 'direktori' AND ar.role_key = 'pemilik' AND u.status = 'active'`,
  )
  return Number(r?.n ?? 0)
}

export async function findAppByClientId(q, clientId) {
  return q.get('SELECT id, client_id, name FROM apps WHERE client_id = ?', [clientId])
}
