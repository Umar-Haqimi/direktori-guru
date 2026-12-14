// routes/admin/users.js — /api/admin/users (docs/API.md §6, §6.1). Mounted at /api/admin/users by app.js.
// Every route is guarded by requireAdminArea or requireDirectoryAdmin; app managers are confined to the
// non-protected roles of the apps they manage and never see other apps' roles (F14, trap 16).
import { Hono } from 'hono'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { TEMP_PASSWORD_DAYS, USERNAME_RE, config } from '../../config.js'
import { db } from '../../db.js'
import { fail, ERRORS } from '../../lib/errors.js'
import { isUniqueViolation } from '../../lib/db-adapter.js'
import { generateTempPassword, hashPassword } from '../../lib/passwords.js'
import { canSetRole, isDirectoryAdmin, isOwner, managedClientIds } from '../../lib/roles.js'
import { validate } from '../../lib/validate.js'
import { clientIp, requireAdminArea, requireDirectoryAdmin } from '../../middleware/auth.js'
import { revokeUser } from '../../oidc/revoke.js'
import * as A from '../../queries/admin-users.js'
import { writeAudit } from '../../queries/audit.js'
import { findAppRole, getDirectRole, setDirectRole } from '../../queries/roles.js'
import { deleteUserSessions } from '../../queries/sessions.js'

const router = new Hono()

// ---------------------------------------------------------------- helpers

const actorOf = (c) => {
  const u = c.get('user')
  return { id: u.id, name: u.name }
}

/** null for a directory admin, else the client ids the actor manages. */
const scopeOf = (c) => {
  const rows = c.get('roleRows')
  return isDirectoryAdmin(rows) ? null : managedClientIds(rows)
}

function idParam(raw) {
  if (!/^\d{1,12}$/.test(raw ?? '')) fail(404, 'not_found')
  return Number(raw)
}

const slipFor = (user, tempPassword, expiresAt) => ({
  name: user.name,
  username: user.username,
  tempPassword,
  expiresAt,
  address: config.origin,
})

const tempExpiry = () => new Date(Date.now() + TEMP_PASSWORD_DAYS * 24 * 60 * 60 * 1000).toISOString()

const cleanName = (s) => s.normalize('NFKC').trim().replace(/\s+/g, ' ')
const optional = (s) => {
  const v = (s ?? '').trim()
  return v === '' ? null : v
}

/** Lower-cased, trimmed username or 422 invalid_username. */
function cleanUsername(raw) {
  const u = String(raw ?? '').trim().toLowerCase()
  if (!USERNAME_RE.test(u)) fail(422, 'invalid_username')
  return u
}

/** Only the Pemilik may act on an account that holds a protected role (stops a pentadbir taking over the owner). */
async function assertMayTouch(tx, actorRows, targetId) {
  if (!isOwner(actorRows) && (await A.holdsProtectedRole(tx, targetId))) fail(403, 'protected_role')
}

const loadTarget = async (q, id) => (await A.findUserBasic(q, id)) ?? fail(404, 'not_found')

// ---------------------------------------------------------------- list

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  app: z.string().trim().max(64).optional(),
  role: z.string().trim().max(64).optional(),
  group: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

router.get('/', requireAdminArea, validate('query', ListQuery), async (c) => {
  const f = c.req.valid('query')
  const scope = scopeOf(c)
  if (scope) {
    // managers cannot probe other apps' holders or group membership through filters
    if (f.app && !scope.includes(f.app)) fail(403, 'forbidden')
    if (f.group != null) fail(403, 'forbidden')
  }
  const { ids, total } = await A.listUserIds(db, { ...f, scope })
  const items = await A.getUserRows(db, ids, { clientIds: scope })
  return c.json({ items, total, page: f.page, pageSize: f.pageSize })
})

// ---------------------------------------------------------------- create

const CreateBody = z.object({
  name: z.string().min(1).max(255),
  username: z.string().max(100),
  staffNo: z.string().max(64).nullish(),
  phone: z.string().max(32).nullish(),
})

router.post('/', requireDirectoryAdmin, validate('json', CreateBody), async (c) => {
  const b = c.req.valid('json')
  const name = cleanName(b.name)
  if (!name) fail(422, 'invalid_name', 'Nama tidak boleh kosong.')
  const username = cleanUsername(b.username)
  const tempPassword = generateTempPassword()
  const passwordHash = await hashPassword(tempPassword)
  const expiresAt = tempExpiry()
  const actor = actorOf(c)
  let id
  try {
    id = await db.transaction(async (tx) => {
      if (await A.usernameTaken(tx, username)) fail(409, 'username_taken')
      const newId = await A.insertTeacher(tx, {
        name,
        username,
        staffNo: optional(b.staffNo),
        phone: optional(b.phone),
        passwordHash,
        tempExpiresAt: expiresAt,
      })
      await writeAudit(tx, { actor, action: 'user.created', targetType: 'user', targetId: newId, ip: clientIp(c), detail: { username } })
      return newId
    })
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'username_taken')
    throw err
  }
  const user = await A.getUserRow(db, id)
  return c.json({ user, slip: slipFor(user, tempPassword, expiresAt) }, 201)
})

// ---------------------------------------------------------------- CSV (declared before /:id routes)

const CsvBody = z.object({ csv: z.string().max(5_000_000) })
const CSV_MAX_ROWS = 500
const HEADER = ['nama', 'nama_pengguna', 'no_staf', 'telefon']

/** Parse the file into raw rows [{ line, name, username, staffNo, phone }] or throw 422 csv_invalid. */
function parseCsv(text) {
  const clean = text.replace(/^﻿/, '')
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim() !== '')
  if (firstLine == null) fail(422, 'csv_invalid')
  const delimiter = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ';' : ','
  let records
  try {
    records = parse(clean, { delimiter, bom: true, skip_empty_lines: true, trim: true, relax_column_count: true, info: true })
  } catch {
    fail(422, 'csv_invalid')
  }
  if (!records.length) fail(422, 'csv_invalid')
  const header = records[0].record.map((h) => String(h).trim().toLowerCase())
  const col = Object.fromEntries(HEADER.map((h) => [h, header.indexOf(h)]))
  if (col.nama < 0 || col.nama_pengguna < 0) fail(422, 'csv_invalid')
  const body = records.slice(1)
  if (!body.length || body.length > CSV_MAX_ROWS) fail(422, 'csv_invalid')
  const cell = (rec, i) => (i < 0 ? '' : String(rec[i] ?? '').trim())
  return body.map(({ record, info }) => ({
    line: info.lines,
    name: cleanName(cell(record, col.nama)),
    username: cell(record, col.nama_pengguna).toLowerCase(),
    staffNo: cell(record, col.no_staf),
    phone: cell(record, col.telefon),
  }))
}

/** Per-row errors (Malay): missing/invalid fields, duplicates inside the file, usernames that exist already. */
async function checkRows(q, rows) {
  const seen = new Set()
  const out = []
  for (const r of rows) {
    const errors = []
    if (!r.name) errors.push('Nama diperlukan.')
    else if (r.name.length > 255) errors.push('Nama terlalu panjang.')
    if (!USERNAME_RE.test(r.username)) errors.push(ERRORS.invalid_username.detail)
    else if (seen.has(r.username)) errors.push('Nama pengguna berulang dalam fail ini.')
    else if (await A.usernameTaken(q, r.username)) errors.push(ERRORS.username_taken.detail)
    if (USERNAME_RE.test(r.username)) seen.add(r.username)
    if (r.staffNo.length > 64) errors.push('No. staf terlalu panjang.')
    if (r.phone.length > 32) errors.push('Nombor telefon terlalu panjang.')
    out.push({ ...r, errors })
  }
  return out
}

router.post('/csv/preview', requireDirectoryAdmin, validate('json', CsvBody), async (c) => {
  const rows = await checkRows(db, parseCsv(c.req.valid('json').csv))
  const valid = rows.filter((r) => r.errors.length === 0).length
  return c.json({ rows, valid, invalid: rows.length - valid })
})

router.post('/csv/import', requireDirectoryAdmin, validate('json', CsvBody), async (c) => {
  const rows = await checkRows(db, parseCsv(c.req.valid('json').csv))
  const good = rows.filter((r) => r.errors.length === 0)
  const skipped = rows.filter((r) => r.errors.length > 0)
  const actor = actorOf(c)
  const ip = clientIp(c)
  const expiresAt = tempExpiry()
  // hash outside the transaction (argon2 is slow and the single SQLite connection is shared)
  const prepared = []
  for (const r of good) {
    const tempPassword = generateTempPassword()
    prepared.push({ r, tempPassword, passwordHash: await hashPassword(tempPassword) })
  }
  const created = await db.transaction(async (tx) => {
    const slips = []
    for (const { r, tempPassword, passwordHash } of prepared) {
      const taken = () => skipped.push({ ...r, errors: [ERRORS.username_taken.detail] })
      if (await A.usernameTaken(tx, r.username)) {
        // taken since the check above: skip this row, keep the rest of the import atomic
        taken()
        continue
      }
      let id
      try {
        // a failed INSERT does not abort the surrounding transaction on SQLite or MySQL
        id = await A.insertTeacher(tx, {
          name: r.name,
          username: r.username,
          staffNo: optional(r.staffNo),
          phone: optional(r.phone),
          passwordHash,
          tempExpiresAt: expiresAt,
        })
      } catch (err) {
        if (!isUniqueViolation(err)) throw err
        taken() // lost a race with a concurrent insert of the same username
        continue
      }
      await writeAudit(tx, { actor, action: 'user.created', targetType: 'user', targetId: id, ip, detail: { username: r.username, via: 'csv' } })
      slips.push(slipFor(r, tempPassword, expiresAt))
    }
    await writeAudit(tx, { actor, action: 'csv.imported', targetType: 'user', ip, detail: { created: slips.length, skipped: skipped.length } })
    return slips
  })
  skipped.sort((a, b) => a.line - b.line)
  return c.json({ created, skipped }, 201)
})

// ---------------------------------------------------------------- one user

router.get('/:id', requireAdminArea, async (c) => {
  const id = idParam(c.req.param('id'))
  const scope = scopeOf(c)
  const user = await A.getUserRow(db, id, { clientIds: scope })
  if (!user) fail(404, 'not_found')
  // group membership and cross-app links are directory-admin data; managers get only their own apps' links
  const groups = scope ? [] : (await A.getUserGroups(db, id)).map((g) => ({ id: g.id, name: g.name }))
  const links = await A.getUserLinks(db, id, scope)
  return c.json({ user, groups, links })
})

const PatchBody = z.object({
  name: z.string().min(1).max(255).optional(),
  username: z.string().max(100).optional(),
  staffNo: z.string().max(64).nullish(),
  phone: z.string().max(32).nullish(),
})

router.patch('/:id', requireDirectoryAdmin, validate('json', PatchBody), async (c) => {
  const id = idParam(c.req.param('id'))
  const b = c.req.valid('json')
  const patch = {}
  if (b.name !== undefined) {
    patch.name = cleanName(b.name)
    if (!patch.name) fail(422, 'invalid_name', 'Nama tidak boleh kosong.')
  }
  if (b.username !== undefined) patch.username = cleanUsername(b.username)
  if ('staffNo' in b) patch.staffNo = optional(b.staffNo)
  if ('phone' in b) patch.phone = optional(b.phone)
  const actor = actorOf(c)
  const rows = c.get('roleRows')
  try {
    await db.transaction(async (tx) => {
      await loadTarget(tx, id)
      await assertMayTouch(tx, rows, id)
      if (patch.username && (await A.usernameTaken(tx, patch.username, id))) fail(409, 'username_taken')
      await A.updateProfile(tx, id, patch)
      await writeAudit(tx, { actor, action: 'user.updated', targetType: 'user', targetId: id, ip: clientIp(c), detail: { fields: Object.keys(patch) } })
    })
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'username_taken')
    throw err
  }
  return c.json({ user: await A.getUserRow(db, id) })
})

// ---------------------------------------------------------------- disable / enable

router.post('/:id/disable', requireDirectoryAdmin, async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  const rows = c.get('roleRows')
  await db.transaction(async (tx) => {
    const target = await loadTarget(tx, id)
    if (id === actor.id) fail(409, 'self_lockout')
    if (target.status === 'active' && (await A.holdsOwnerRole(tx, id)) && (await A.countActiveOwners(tx)) <= 1) fail(409, 'last_owner')
    await assertMayTouch(tx, rows, id)
    if (target.status === 'disabled') return
    await A.setDisabled(tx, id)
    await deleteUserSessions(tx, id)
    await revokeUser(id, { tx })
    await writeAudit(tx, { actor, action: 'user.disabled', targetType: 'user', targetId: id, ip: clientIp(c) })
  })
  return c.json({ user: await A.getUserRow(db, id) })
})

router.post('/:id/enable', requireDirectoryAdmin, async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  const rows = c.get('roleRows')
  await db.transaction(async (tx) => {
    const target = await loadTarget(tx, id)
    await assertMayTouch(tx, rows, id)
    if (target.status === 'active') return
    await A.setEnabled(tx, id)
    await writeAudit(tx, { actor, action: 'user.enabled', targetType: 'user', targetId: id, ip: clientIp(c) })
  })
  return c.json({ user: await A.getUserRow(db, id) })
})

// ---------------------------------------------------------------- reset password / 2FA

router.post('/:id/reset-password', requireDirectoryAdmin, async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  const rows = c.get('roleRows')
  const tempPassword = generateTempPassword()
  const passwordHash = await hashPassword(tempPassword)
  const expiresAt = tempExpiry()
  const target = await db.transaction(async (tx) => {
    const t = await loadTarget(tx, id)
    if (id === actor.id) fail(409, 'self_lockout')
    await assertMayTouch(tx, rows, id)
    await A.setTempPassword(tx, id, passwordHash, expiresAt)
    await deleteUserSessions(tx, id)
    await revokeUser(id, { tx }) // a reset usually means the account is in doubt: grants and refresh tokens go too
    // the temporary password is deliberately not part of the audit row
    await writeAudit(tx, { actor, action: 'user.password_reset', targetType: 'user', targetId: id, ip: clientIp(c) })
    return t
  })
  return c.json({ slip: slipFor(target, tempPassword, expiresAt) })
})

router.post('/:id/reset-2fa', requireDirectoryAdmin, async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  const rows = c.get('roleRows')
  await db.transaction(async (tx) => {
    await loadTarget(tx, id)
    if (id === actor.id) fail(409, 'self_lockout')
    await assertMayTouch(tx, rows, id)
    await A.clearSecondFactors(tx, id)
    await deleteUserSessions(tx, id)
    await writeAudit(tx, { actor, action: 'user.2fa_reset', targetType: 'user', targetId: id, ip: clientIp(c) })
  })
  return c.json({ ok: true })
})

// ---------------------------------------------------------------- roles panel

/** May the actor change roles in this app at all (directory admin, or manager of it)? */
const mayEditApp = (rows, clientId) => isDirectoryAdmin(rows) || managedClientIds(rows).includes(clientId)

router.get('/:id/roles', requireAdminArea, async (c) => {
  const id = idParam(c.req.param('id'))
  const rows = c.get('roleRows')
  const scope = scopeOf(c)
  if (!(await A.findUserBasic(db, id))) fail(404, 'not_found')
  const apps = await A.getRolesPanel(db, id, { clientIds: scope, canEdit: (cid) => mayEditApp(rows, cid) })
  return c.json({ apps })
})

const RoleBody = z.object({ roleKey: z.string().min(1).max(64).nullable() })

router.put('/:id/roles/:clientId', requireAdminArea, validate('json', RoleBody), async (c) => {
  const id = idParam(c.req.param('id'))
  const clientId = c.req.param('clientId')
  const { roleKey } = c.req.valid('json')
  const rows = c.get('roleRows')
  const actor = actorOf(c)

  // Not allowed in this app → 403 before anything about the app or the role is revealed.
  if (!mayEditApp(rows, clientId)) fail(403, 'forbidden')

  await db.transaction(async (tx) => {
    await loadTarget(tx, id)
    const app = (await A.findAppByClientId(tx, clientId)) ?? fail(404, 'not_found')
    const role = roleKey == null ? null : ((await findAppRole(tx, clientId, roleKey)) ?? fail(404, 'not_found'))
    const current = await getDirectRole(tx, id, app.id)

    // the target's CURRENT role counts too: a manager can't demote or replace a protected role they couldn't grant
    const verdict = canSetRole(rows, clientId, role, current)
    if (!verdict.ok) fail(403, verdict.code)

    // getDirectRole sees only the highest-ranked direct role but setDirectRole replaces ALL of them in the app
    if (!isOwner(rows) && (await A.holdsProtectedInApp(tx, id, app.id))) fail(403, 'protected_role')

    if (current?.id === role?.id) return // nothing to change

    if (clientId === 'direktori' && current && ['pentadbir', 'pemilik'].includes(current.key) && role?.key !== current.key) {
      const target = await A.findUserBasic(tx, id)
      // removing the last ACTIVE pemilik (countHolders also counts disabled users, so use the active count)
      if (current.key === 'pemilik' && target.status === 'active' && (await A.countActiveOwners(tx)) <= 1) fail(409, 'last_owner')
      if (id === actor.id) fail(409, 'self_lockout')
    }
    if (role?.protected && (await A.roleHeldByOther(tx, role.id, id))) fail(409, 'protected_taken')

    await setDirectRole(tx, { userId: id, appId: app.id, roleId: role?.id ?? null, grantedBy: actor.id })
    const base = { actor, targetType: 'user', targetId: id, appId: app.id, ip: clientIp(c) }
    if (current) await writeAudit(tx, { ...base, action: 'role.revoked', detail: { clientId, roleKey: current.key } })
    if (role) await writeAudit(tx, { ...base, action: 'role.granted', detail: { clientId, roleKey: role.key } })
  })

  const [panel] = await A.getRolesPanel(db, id, { clientIds: [clientId], canEdit: (cid) => mayEditApp(rows, cid) })
  return c.json({ app: panel })
})

export default router
