// routes/admin/groups.js — /api/admin/groups (docs/API.md §6.2). Directory admins only. Mounted by app.js.
// Changing a group's members or role mapping changes members' effective roles, so protected roles can never be
// mapped (422) and a change that would strip the acting admin's own directory admin rights is refused (trap 16).
import { Hono } from 'hono'
import { z } from 'zod'
import { db } from '../../db.js'
import { fail } from '../../lib/errors.js'
import { isUniqueViolation } from '../../lib/db-adapter.js'
import { isDirectoryAdmin } from '../../lib/roles.js'
import { validate } from '../../lib/validate.js'
import { clientIp, requireDirectoryAdmin } from '../../middleware/auth.js'
import { writeAudit } from '../../queries/audit.js'
import * as G from '../../queries/groups.js'
import { getUserRoleRows } from '../../queries/roles.js'

const router = new Hono()
router.use('*', requireDirectoryAdmin)

const actorOf = (c) => {
  const u = c.get('user')
  return { id: u.id, name: u.name }
}

function idParam(raw) {
  if (!/^\d{1,12}$/.test(raw ?? '')) fail(404, 'not_found')
  return Number(raw)
}

const NAME_TAKEN = 'Nama kumpulan ini sudah digunakan.'
const nameTaken = () => fail(409, 'name_taken', NAME_TAKEN)

/** Trap 16: after a change inside the transaction, the acting admin must still be a directory admin. */
async function assertStillAdmin(tx, actorId) {
  if (!isDirectoryAdmin(await getUserRoleRows(tx, actorId))) fail(409, 'self_lockout')
}

const Name = z.string().trim().min(1).max(100)
const Description = z.string().trim().max(500)

router.get('/', async (c) => c.json({ items: await G.getGroups(db) }))

router.post('/', validate('json', z.object({ name: Name, description: Description.optional() })), async (c) => {
  const b = c.req.valid('json')
  const actor = actorOf(c)
  let id
  try {
    id = await db.transaction(async (tx) => {
      if (await G.groupNameTaken(tx, b.name)) nameTaken()
      const newId = await G.insertGroup(tx, { name: b.name, description: b.description ?? '' })
      await writeAudit(tx, { actor, action: 'group.created', targetType: 'group', targetId: newId, ip: clientIp(c), detail: { name: b.name } })
      return newId
    })
  } catch (err) {
    if (isUniqueViolation(err)) nameTaken()
    throw err
  }
  return c.json({ group: await G.getGroup(db, id) }, 201)
})

router.get('/:id', async (c) => {
  const id = idParam(c.req.param('id'))
  const group = await G.getGroup(db, id)
  if (!group) fail(404, 'not_found')
  return c.json({ group, members: await G.getMembers(db, id) })
})

router.patch('/:id', validate('json', z.object({ name: Name.optional(), description: Description.optional() })), async (c) => {
  const id = idParam(c.req.param('id'))
  const b = c.req.valid('json')
  const actor = actorOf(c)
  try {
    await db.transaction(async (tx) => {
      if (!(await G.groupExists(tx, id))) fail(404, 'not_found')
      if (b.name !== undefined && (await G.groupNameTaken(tx, b.name, id))) nameTaken()
      await G.updateGroup(tx, id, b)
      await writeAudit(tx, { actor, action: 'group.updated', targetType: 'group', targetId: id, ip: clientIp(c), detail: { fields: Object.keys(b) } })
    })
  } catch (err) {
    if (isUniqueViolation(err)) nameTaken()
    throw err
  }
  return c.json({ group: await G.getGroup(db, id) })
})

router.delete('/:id', async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  await db.transaction(async (tx) => {
    const group = await G.getGroup(tx, id)
    if (!group) fail(404, 'not_found')
    await G.deleteGroup(tx, id)
    await assertStillAdmin(tx, actor.id)
    await writeAudit(tx, { actor, action: 'group.deleted', targetType: 'group', targetId: id, ip: clientIp(c), detail: { name: group.name } })
  })
  return c.json({ ok: true })
})

router.post('/:id/members', validate('json', z.object({ userIds: z.array(z.number().int().positive()).min(1).max(500) })), async (c) => {
  const id = idParam(c.req.param('id'))
  const userIds = [...new Set(c.req.valid('json').userIds)]
  const actor = actorOf(c)
  await db.transaction(async (tx) => {
    if (!(await G.groupExists(tx, id))) fail(404, 'not_found')
    for (const uid of userIds) if (!(await G.userExists(tx, uid))) fail(404, 'not_found')
    for (const uid of userIds) {
      if (await G.isMember(tx, id, uid)) continue
      await G.addMember(tx, id, uid)
      await writeAudit(tx, { actor, action: 'group.member_added', targetType: 'group', targetId: id, ip: clientIp(c), detail: { userId: uid } })
    }
  })
  return c.json({ group: await G.getGroup(db, id) })
})

router.delete('/:id/members/:userId', async (c) => {
  const id = idParam(c.req.param('id'))
  const userId = idParam(c.req.param('userId'))
  const actor = actorOf(c)
  await db.transaction(async (tx) => {
    if (!(await G.groupExists(tx, id))) fail(404, 'not_found')
    if (!(await G.isMember(tx, id, userId))) fail(404, 'not_found')
    await G.removeMember(tx, id, userId)
    if (userId === actor.id) await assertStillAdmin(tx, actor.id)
    await writeAudit(tx, { actor, action: 'group.member_removed', targetType: 'group', targetId: id, ip: clientIp(c), detail: { userId } })
  })
  return c.json({ group: await G.getGroup(db, id) })
})

router.put('/:id/roles', validate('json', z.object({ appRoleIds: z.array(z.number().int().positive()).max(500) })), async (c) => {
  const id = idParam(c.req.param('id'))
  const appRoleIds = [...new Set(c.req.valid('json').appRoleIds)]
  const actor = actorOf(c)
  await db.transaction(async (tx) => {
    if (!(await G.groupExists(tx, id))) fail(404, 'not_found')
    const found = await G.findRolesByIds(tx, appRoleIds)
    if (found.length !== appRoleIds.length) fail(422, 'invalid_role', 'Peranan tidak sah.')
    if (found.some((r) => r.protected)) fail(422, 'protected_role', 'Peranan terlindung tidak boleh dipetakan kepada kumpulan.')
    const before = await G.getGroupRoleIds(tx, id)
    await G.replaceGroupRoles(tx, id, appRoleIds)
    await assertStillAdmin(tx, actor.id)
    await writeAudit(tx, {
      actor,
      action: 'group.roles_changed',
      targetType: 'group',
      targetId: id,
      ip: clientIp(c),
      detail: { added: appRoleIds.filter((r) => !before.includes(r)), removed: before.filter((r) => !appRoleIds.includes(r)) },
    })
  })
  return c.json({ group: await G.getGroup(db, id) })
})

export default router
