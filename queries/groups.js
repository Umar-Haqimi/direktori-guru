// queries/groups.js — SQL for the admin Kumpulan API (docs/API.md §6.2). `q` is db or a transaction handle.
import { now } from '../db.js'

/** Group[] (with memberCount and mapped roles) for the given ids, or every group when ids is null. */
export async function getGroups(q, ids = null) {
  const where = ids ? `WHERE g.id IN (${ids.map(() => '?').join(',') || 'NULL'})` : ''
  const params = ids ?? []
  const groups = await q.all(
    `SELECT g.id, g.name, g.description,
            (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS member_count
       FROM teacher_groups g ${where} ORDER BY LOWER(g.name), g.id`,
    params,
  )
  if (!groups.length) return []
  const roles = await q.all(
    `SELECT gr.group_id, ar.id AS app_role_id, a.client_id, a.name AS app_name, ar.role_key, ar.label
       FROM group_roles gr JOIN app_roles ar ON ar.id = gr.app_role_id JOIN apps a ON a.id = ar.app_id
      ORDER BY a.client_id, ar.role_rank DESC, ar.id`,
  )
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    memberCount: Number(g.member_count),
    roles: roles
      .filter((r) => r.group_id === g.id)
      .map((r) => ({ appRoleId: r.app_role_id, clientId: r.client_id, appName: r.app_name, roleKey: r.role_key, label: r.label })),
  }))
}

export async function getGroup(q, id) {
  return (await getGroups(q, [id]))[0] ?? null
}

export const groupNameTaken = async (q, name, exceptId = null) =>
  !!(await q.get(
    exceptId ? 'SELECT id FROM teacher_groups WHERE name = ? AND id <> ?' : 'SELECT id FROM teacher_groups WHERE name = ?',
    exceptId ? [name, exceptId] : [name],
  ))

export const groupExists = async (q, id) => !!(await q.get('SELECT id FROM teacher_groups WHERE id = ?', [id]))

export async function insertGroup(tx, { name, description }) {
  const r = await tx.run('INSERT INTO teacher_groups (name, description, created_at) VALUES (?, ?, ?)', [name, description, now()])
  return r.lastInsertId
}

export async function updateGroup(tx, id, patch) {
  const sets = []
  const params = []
  for (const k of ['name', 'description']) {
    if (k in patch) {
      sets.push(`${k} = ?`)
      params.push(patch[k])
    }
  }
  if (sets.length) await tx.run(`UPDATE teacher_groups SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
}

export async function deleteGroup(tx, id) {
  // explicit child deletes: do not depend on foreign-key cascades being enabled
  await tx.run('DELETE FROM group_members WHERE group_id = ?', [id])
  await tx.run('DELETE FROM group_roles WHERE group_id = ?', [id])
  await tx.run('DELETE FROM teacher_groups WHERE id = ?', [id])
}

export const getMembers = (q, groupId) =>
  q.all(
    `SELECT u.id, u.name, u.username, u.status FROM group_members gm JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ? ORDER BY LOWER(u.name), u.id`,
    [groupId],
  )

export const isMember = async (q, groupId, userId) =>
  !!(await q.get('SELECT 1 AS x FROM group_members WHERE group_id = ? AND user_id = ?', [groupId, userId]))

export const addMember = (tx, groupId, userId) =>
  tx.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [groupId, userId])

export const removeMember = (tx, groupId, userId) =>
  tx.run('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [groupId, userId])

export const userExists = async (q, id) => !!(await q.get('SELECT id FROM users WHERE id = ?', [id]))

/** AppRole rows { id, appId, clientId, key, protected } for the ids that exist. */
export async function findRolesByIds(q, ids) {
  if (!ids.length) return []
  const rows = await q.all(
    `SELECT ar.id, ar.app_id, a.client_id, ar.role_key, ar.protected FROM app_roles ar JOIN apps a ON a.id = ar.app_id
      WHERE ar.id IN (${ids.map(() => '?').join(',')})`,
    ids,
  )
  return rows.map((r) => ({ id: r.id, appId: r.app_id, clientId: r.client_id, key: r.role_key, protected: !!r.protected }))
}

export async function getGroupRoleIds(q, groupId) {
  const rows = await q.all('SELECT app_role_id FROM group_roles WHERE group_id = ?', [groupId])
  return rows.map((r) => r.app_role_id)
}

export async function replaceGroupRoles(tx, groupId, roleIds) {
  await tx.run('DELETE FROM group_roles WHERE group_id = ?', [groupId])
  for (const id of roleIds) await tx.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [groupId, id])
}
