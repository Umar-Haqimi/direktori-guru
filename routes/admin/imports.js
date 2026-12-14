// routes/admin/imports.js — import from a built app (docs/API.md §6.5, SPEC F18, docs/IMPORT_FORMAT.md).
// Mounted at /api/admin by app.js: /api/admin/imports/* and /api/admin/import-leftovers/*. Directory admins only.
//
// Secrets: the import code and the bundle exist only in the request body and in memory. The code is stored as
// sha256 only (import_codes.code_hash); neither it nor any bundle content reaches audit_log, logs or the DB in the
// clear. Credentials of unmatched users are stored encrypted with config.keys.leftovers (payload_enc).
import { Hono } from 'hono'
import { z } from 'zod'
import { IMPORT_CODE_TTL_MS, RATE_LIMITS, USERNAME_RE, config } from '../../config.js'
import { db } from '../../db.js'
import { BundleError, decryptBundle } from '../../lib/bundle.js'
import { fail } from '../../lib/errors.js'
import { isUniqueViolation } from '../../lib/db-adapter.js'
import { namesMatch } from '../../lib/names.js'
import { createRateLimiter } from '../../lib/rate-limit.js'
import { isOwner } from '../../lib/roles.js'
import { decrypt, encrypt, newToken, sha256Hex } from '../../lib/secrets.js'
import { validate } from '../../lib/validate.js'
import { clientIp, requireDirectoryAdmin } from '../../middleware/auth.js'
import * as A from '../../queries/admin-users.js'
import { writeAudit } from '../../queries/audit.js'
import * as Q from '../../queries/imports.js'
import { findAppRole, getDirectRole, setDirectRole } from '../../queries/roles.js'

const router = new Hono()
// scoped guards: this router is mounted at /api/admin next to the other admin routers
for (const path of ['/imports', '/imports/*', '/import-leftovers', '/import-leftovers/*']) router.use(path, requireDirectoryAdmin)

/** Failed import-code attempts per IP: RATE_LIMITS.importCodePerIp (10 per hour). Exported so tests can reset it. */
export const importCodeLimiter = createRateLimiter(RATE_LIMITS.importCodePerIp)

const actorOf = (c) => {
  const u = c.get('user')
  return { id: u.id, name: u.name }
}

function idParam(raw) {
  if (!/^\d{1,12}$/.test(raw ?? '')) fail(404, 'not_found')
  return Number(raw)
}

const normUsername = (s) => String(s ?? '').trim().toLowerCase()

// ---------------------------------------------------------------- import codes

const CodeBody = z.object({ clientId: z.string().min(1).max(100) })

router.post('/imports/codes', validate('json', CodeBody), async (c) => {
  const app = await Q.findApp(db, c.req.valid('json').clientId)
  if (!app || app.is_directory) fail(404, 'not_found')
  const code = newToken(32) // 32 random bytes → 43 base64url characters, shown once
  const expiresAt = new Date(Date.now() + IMPORT_CODE_TTL_MS).toISOString()
  await db.transaction(async (tx) => {
    await Q.insertCode(tx, { appId: app.id, codeHash: sha256Hex(code), createdBy: actorOf(c).id, expiresAt })
    await writeAudit(tx, { actor: actorOf(c), action: 'import.code_created', targetType: 'import', appId: app.id, ip: clientIp(c), detail: { clientId: app.client_id } })
  })
  return c.json({ code, expiresAt }, 201)
})

// ---------------------------------------------------------------- planning (shared by preview and confirm)

/**
 * Open and check a bundle in the order of docs/IMPORT_FORMAT.md §4 / the task brief:
 * code valid + unused + unexpired + bound to the app (import_code_invalid, rate limited) → decrypt (bundle_corrupt)
 * → bundle's app (bundle_wrong_app) → already imported (bundle_already_imported).
 */
async function openBundle(c, { clientId, code, bundle }) {
  const app = await Q.findApp(db, clientId)
  if (!app || app.is_directory) fail(404, 'not_found')
  const ip = clientIp(c) ?? 'unknown'
  if (importCodeLimiter.check(ip).limited) {
    fail(429, 'locked_out', 'Terlalu banyak percubaan kod import. Cuba lagi selepas satu jam.')
  }
  const codeHash = sha256Hex(code)
  const codeRow = await Q.findLiveCode(db, app.id, codeHash)
  if (!codeRow) {
    importCodeLimiter.hit(ip)
    fail(400, 'import_code_invalid')
  }
  let data
  try {
    data = decryptBundle(bundle, code, { expectedApp: app.client_id })
  } catch (err) {
    if (err instanceof BundleError) fail(400, err.code)
    throw err
  }
  const sha = sha256Hex(bundle)
  if (await Q.findImportBySha(db, app.id, sha)) fail(409, 'bundle_already_imported')
  return { app, codeHash, data, sha, ip }
}

/** Compare the bundle's credentials with an existing account that came from another app's import (trap 8). */
function decideMerge(existing, otherLinks, u, app) {
  const existingSource = otherLinks[0].client_id
  const sameHash = existing.password_hash === u.password_hash
  const bundleWins = !sameHash && Date.parse(u.password_changed_at) > Date.parse(existing.password_changed_at)
  const d = {
    setPassword: bundleWins,
    passwordKeptFrom: sameHash ? null : bundleWins ? app.client_id : existingSource,
    totp: 'keep',
    totpSourceChanged: null,
  }
  const existingHas = !!(existing.totp_enabled && existing.totp_secret_enc)
  if (u.totp_secret && !existingHas) d.totp = 'adopt'
  else if (u.totp_secret && existingHas) {
    let same = false
    try {
      same = decrypt(existing.totp_secret_enc, config.keys.totp) === u.totp_secret
    } catch {}
    if (!same) {
      // both have TOTP: the secret follows the kept password; the other app's authenticator entry stops working
      d.totp = bundleWins ? 'adopt' : 'keep'
      d.totpSourceChanged = bundleWins ? app.client_id : existingSource
    }
  }
  return d
}

async function applyMerge(tx, existing, u, d) {
  if (d.setPassword) {
    await Q.setCredentials(tx, existing.id, {
      passwordHash: u.password_hash,
      passwordChangedAt: u.password_changed_at,
      mustChangePassword: u.must_change_password,
    })
  }
  if (d.totp === 'adopt') await Q.setTotp(tx, existing.id, encrypt(u.totp_secret, config.keys.totp), u.totp_last_step)
}

/**
 * Grant the legacy role in the app. Only when the user holds no direct role there yet (a re-import never overrides
 * what an admin set in the directory). Protected roles (pemilik/owner) only by the directory Pemilik and only when
 * nobody else holds them (trap 16, D-DB-4). Unknown role keys grant nothing.
 */
async function grantLegacyRole(tx, { userId, app, roleKey, actor, actorRows, ip }) {
  if (!roleKey) return false
  const role = await findAppRole(tx, app.client_id, roleKey)
  if (!role || (await getDirectRole(tx, userId, app.id))) return false
  if (role.protected && (!isOwner(actorRows) || (await A.roleHeldByOther(tx, role.id, userId)))) return false
  await setDirectRole(tx, { userId, appId: app.id, roleId: role.id, grantedBy: actor.id })
  await writeAudit(tx, { actor, action: 'role.granted', targetType: 'user', targetId: userId, appId: app.id, ip, detail: { clientId: app.client_id, roleKey, via: 'import' } })
  return true
}

/**
 * Decide the outcome of every bundle row. Reads only. Outcomes (docs/API.md §6.5, SPEC trap 8):
 * linked (existing link by legacy id, or same username + equal normalised name), merged (linked account that came
 * from another app), new, or leftover (name_mismatch | invalid_username | duplicate).
 */
async function plan(q, app, data, actorRows) {
  const rows = []
  const seenLegacy = new Set()
  const claimed = new Set() // directory user ids already matched by an earlier row
  const newNames = new Set()
  const owner = isOwner(actorRows)
  const out = (item, outcome, reason = null, user = null) => {
    const row = {
      legacyId: item.legacy_id,
      username: item.username,
      name: item.name,
      role: item.role,
      disabled: item.disabled,
      outcome,
      reason,
      user: user ? { id: user.id, username: user.username, name: user.name } : null,
    }
    rows.push({ row, item })
    return rows[rows.length - 1]
  }

  const existingMatch = async (item, existing) => {
    claimed.add(existing.id)
    const others = await Q.listOtherLinks(q, existing.id, app.id)
    // an account the actor may not alter (protected-role holder, D-SEC-8) is linked but its credentials stay as they are
    const touchable = owner || !(await A.holdsProtectedRole(q, existing.id))
    if (others.length) {
      const e = out(item, 'merged', null, existing)
      e.existing = existing
      e.merge = touchable ? decideMerge(existing, others, item, app) : null
      return e
    }
    const e = out(item, 'linked', null, existing)
    e.existing = existing
    return e
  }

  for (const item of data.users) {
    const uname = normUsername(item.username)
    if (seenLegacy.has(item.legacy_id)) {
      out(item, 'leftover', 'duplicate')
      continue
    }
    seenLegacy.add(item.legacy_id)

    const link = await Q.findLinkByLegacy(q, app.id, item.legacy_id)
    if (link) {
      const existing = await Q.findUserById(q, link.user_id)
      if (claimed.has(existing.id)) out(item, 'leftover', 'duplicate', existing)
      else await existingMatch(item, existing)
      continue
    }
    if (!USERNAME_RE.test(uname)) {
      out(item, 'leftover', 'invalid_username')
      continue
    }
    const existing = await Q.findUserByUsername(q, uname)
    if (!existing) {
      if (newNames.has(uname)) out(item, 'leftover', 'duplicate')
      else {
        newNames.add(uname)
        out(item, 'new').username = item.username
      }
      continue
    }
    if (claimed.has(existing.id) || (await Q.findLinkOfUser(q, existing.id, app.id))) {
      out(item, 'leftover', 'duplicate', existing)
    } else if (!namesMatch(existing.name, item.name)) {
      out(item, 'leftover', 'name_mismatch', existing)
    } else {
      await existingMatch(item, existing)
    }
  }

  const counts = { new: 0, linked: 0, merged: 0, leftover: 0 }
  for (const { row } of rows) counts[row.outcome] += 1
  return { rows, counts }
}

const leftoverPayload = (u) =>
  JSON.stringify({
    password_hash: u.password_hash,
    password_changed_at: u.password_changed_at,
    must_change_password: u.must_change_password,
    totp_secret: u.totp_secret,
    totp_last_step: u.totp_last_step,
    disabled: u.disabled,
  })

/** Write the plan. Runs inside the confirm transaction. TOTP secrets are re-encrypted here, immediately (trap 9). */
async function apply(tx, p, { app, importId, actor, actorRows, ip }) {
  const summary = { ...p.counts, totpSourceChanged: [], passwordKeptFrom: [] }
  for (const { row, item, existing, merge } of p.rows) {
    if (row.outcome === 'leftover') {
      await Q.insertLeftover(tx, {
        importId,
        legacyId: item.legacy_id,
        username: item.username,
        name: item.name,
        role: item.role,
        reason: row.reason,
        payloadEnc: encrypt(leftoverPayload(item), config.keys.leftovers),
      })
      continue
    }
    let userId
    if (row.outcome === 'new') {
      userId = await Q.insertImportedUser(tx, {
        username: normUsername(item.username),
        name: item.name,
        disabled: item.disabled,
        passwordHash: item.password_hash,
        mustChangePassword: item.must_change_password,
        passwordChangedAt: item.password_changed_at,
        totpSecretEnc: item.totp_secret ? encrypt(item.totp_secret, config.keys.totp) : null,
        totpLastStep: item.totp_last_step,
      })
    } else {
      userId = existing.id
      if (merge) {
        await applyMerge(tx, existing, item, merge)
        if (merge.passwordKeptFrom) summary.passwordKeptFrom.push({ userId, username: existing.username, keptFrom: merge.passwordKeptFrom })
        if (merge.totpSourceChanged) {
          summary.totpSourceChanged.push({ userId, username: existing.username, name: existing.name, keptFrom: merge.totpSourceChanged })
        }
      }
    }
    const link = await Q.findLinkOfUser(tx, userId, app.id)
    if (!link) await Q.insertLink(tx, { userId, appId: app.id, legacyId: item.legacy_id })
    await grantLegacyRole(tx, { userId, app, roleKey: item.role, actor, actorRows, ip })
  }
  return summary
}

const publicRows = (p) => p.rows.map(({ row }) => row)

// ---------------------------------------------------------------- preview and confirm

const BundleBody = z.object({
  clientId: z.string().min(1).max(100),
  code: z.string().min(1).max(200),
  bundle: z.string().min(1).max(6_000_000),
})

router.post('/imports/preview', validate('json', BundleBody), async (c) => {
  const b = c.req.valid('json')
  const { app, data } = await openBundle(c, b)
  const p = await plan(db, app, data, c.get('roleRows'))
  return c.json({ clientId: app.client_id, exportedAt: data.exported_at, counts: p.counts, rows: publicRows(p) })
})

router.post('/imports/confirm', validate('json', BundleBody), async (c) => {
  const b = c.req.valid('json')
  const { app, codeHash, data, sha, ip } = await openBundle(c, b)
  const actor = actorOf(c)
  const actorRows = c.get('roleRows')
  try {
    const result = await db.transaction(async (tx) => {
      // The code is consumed in this transaction: any failure below rolls the use back too (all or nothing).
      const live = await Q.findLiveCode(tx, app.id, codeHash)
      if (!live || !(await Q.consumeCode(tx, live.id))) fail(400, 'import_code_invalid')
      let importId
      try {
        importId = await Q.insertImport(tx, { appId: app.id, sha, importedBy: actor.id })
      } catch (err) {
        if (isUniqueViolation(err)) fail(409, 'bundle_already_imported')
        throw err
      }
      const p = await plan(tx, app, data, actorRows)
      const summary = await apply(tx, p, { app, importId, actor, actorRows, ip })
      await Q.setImportSummary(tx, importId, summary)
      await writeAudit(tx, {
        actor,
        action: 'import.completed',
        targetType: 'import',
        targetId: importId,
        appId: app.id,
        ip,
        detail: { clientId: app.client_id, new: summary.new, linked: summary.linked, merged: summary.merged, leftover: summary.leftover },
      })
      return { importId, summary }
    })
    return c.json(result, 201)
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'username_taken')
    throw err
  }
})

// ---------------------------------------------------------------- history and leftovers

router.get('/imports', async (c) => c.json({ items: await Q.listImports(db) }))

const StatusQuery = z.object({ status: z.enum(['open', 'resolved', 'all']).default('open') })

router.get('/import-leftovers', validate('query', StatusQuery), async (c) => {
  return c.json({ items: await Q.listLeftovers(db, c.req.valid('query').status) })
})

/** Load an open leftover or throw 404 / 409 leftover_resolved. */
async function openLeftover(q, id) {
  const raw = await Q.getLeftoverRaw(q, id)
  if (!raw) fail(404, 'not_found')
  if (raw.resolved_at) fail(409, 'leftover_resolved')
  return raw
}

const readPayload = (raw) => JSON.parse(decrypt(raw.payload_enc, config.keys.leftovers))
const appOfLeftover = (raw) => ({ id: raw.app_id, client_id: raw.client_id, name: raw.app_name })
const asItem = (raw, payload) => ({
  legacy_id: Number(raw.legacy_user_id),
  username: raw.legacy_username,
  name: raw.legacy_name,
  role: raw.legacy_role,
  ...payload,
})
const ALREADY_LINKED = 'Pengguna atau rekod lama ini sudah dipautkan dalam aplikasi ini.'

const LinkBody = z.object({ userId: z.coerce.number().int().positive() })

router.post('/import-leftovers/:id/link', validate('json', LinkBody), async (c) => {
  const id = idParam(c.req.param('id'))
  const { userId } = c.req.valid('json')
  const actor = actorOf(c)
  const actorRows = c.get('roleRows')
  const ip = clientIp(c)
  const leftover = await db.transaction(async (tx) => {
    const raw = await openLeftover(tx, id)
    const app = appOfLeftover(raw)
    const target = (await Q.findUserById(tx, userId)) ?? fail(404, 'not_found')
    const owner = isOwner(actorRows)
    if (!owner && (await A.holdsProtectedRole(tx, target.id))) fail(403, 'protected_role')
    if ((await Q.findLinkOfUser(tx, target.id, app.id)) || (await Q.findLinkByLegacy(tx, app.id, raw.legacy_user_id))) {
      fail(409, 'username_taken', ALREADY_LINKED)
    }
    const item = asItem(raw, readPayload(raw))
    const others = await Q.listOtherLinks(tx, target.id, app.id)
    if (others.length) await applyMerge(tx, target, item, decideMerge(target, others, item, app))
    await Q.insertLink(tx, { userId: target.id, appId: app.id, legacyId: item.legacy_id })
    await grantLegacyRole(tx, { userId: target.id, app, roleKey: raw.legacy_role, actor, actorRows, ip })
    if (!(await Q.resolveLeftover(tx, id, { by: actor.id, resolution: `linked:${target.id}` }))) fail(409, 'leftover_resolved')
    await writeAudit(tx, {
      actor, action: 'leftover.linked', targetType: 'leftover', targetId: id, appId: app.id, ip,
      detail: { clientId: app.client_id, legacyUserId: item.legacy_id, userId: target.id },
    })
    return Q.getLeftover(tx, id)
  })
  return c.json({ leftover })
})

const CreateBody = z.object({ username: z.string().max(100).optional() })

router.post('/import-leftovers/:id/create', validate('json', CreateBody), async (c) => {
  const id = idParam(c.req.param('id'))
  const b = c.req.valid('json')
  const actor = actorOf(c)
  const actorRows = c.get('roleRows')
  const ip = clientIp(c)
  let result
  try {
    result = await db.transaction(async (tx) => {
      const raw = await openLeftover(tx, id)
      const app = appOfLeftover(raw)
      const username = normUsername(b.username ?? raw.legacy_username)
      if (!USERNAME_RE.test(username)) fail(422, 'invalid_username')
      if (await A.usernameTaken(tx, username)) fail(409, 'username_taken')
      if (await Q.findLinkByLegacy(tx, app.id, raw.legacy_user_id)) fail(409, 'username_taken', ALREADY_LINKED)
      const item = asItem(raw, readPayload(raw))
      // keeps the imported hash and TOTP (re-encrypted with the directory key), like a first-time import
      const userId = await Q.insertImportedUser(tx, {
        username,
        name: item.name,
        disabled: item.disabled,
        passwordHash: item.password_hash,
        mustChangePassword: item.must_change_password,
        passwordChangedAt: item.password_changed_at,
        totpSecretEnc: item.totp_secret ? encrypt(item.totp_secret, config.keys.totp) : null,
        totpLastStep: item.totp_last_step,
      })
      await Q.insertLink(tx, { userId, appId: app.id, legacyId: item.legacy_id })
      await grantLegacyRole(tx, { userId, app, roleKey: raw.legacy_role, actor, actorRows, ip })
      if (!(await Q.resolveLeftover(tx, id, { by: actor.id, resolution: `created:${userId}` }))) fail(409, 'leftover_resolved')
      await writeAudit(tx, {
        actor, action: 'leftover.created', targetType: 'leftover', targetId: id, appId: app.id, ip,
        detail: { clientId: app.client_id, legacyUserId: item.legacy_id, userId, username },
      })
      return { leftover: await Q.getLeftover(tx, id), userId }
    })
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'username_taken')
    throw err
  }
  return c.json({ leftover: result.leftover, user: await A.getUserRow(db, result.userId) })
})

router.post('/import-leftovers/:id/ignore', async (c) => {
  const id = idParam(c.req.param('id'))
  const actor = actorOf(c)
  const leftover = await db.transaction(async (tx) => {
    const raw = await openLeftover(tx, id)
    if (!(await Q.resolveLeftover(tx, id, { by: actor.id, resolution: 'ignored' }))) fail(409, 'leftover_resolved')
    await writeAudit(tx, {
      actor, action: 'leftover.ignored', targetType: 'leftover', targetId: id, appId: raw.app_id, ip: clientIp(c),
      detail: { clientId: raw.client_id, legacyUserId: Number(raw.legacy_user_id) },
    })
    return Q.getLeftover(tx, id)
  })
  return c.json({ leftover })
})

export default router
