// routes/admin/apps.js — apps/clients and their role lists (docs/API.md §6.3, SPEC F16, trap 12).
// Client secrets: 32 random bytes base64url, returned once, only sha256 hex stored (D-OIDC-6); never audited or logged.
import { Hono } from 'hono'
import { z } from 'zod'
import { config } from '../../config.js'
import { db } from '../../db.js'
import { fail } from '../../lib/errors.js'
import { isUniqueViolation } from '../../lib/db-adapter.js'
import { managedClientIds } from '../../lib/roles.js'
import { newToken, sha256Hex } from '../../lib/secrets.js'
import { validate } from '../../lib/validate.js'
import { clientIp, requireAdminArea, requireDirectoryAdmin } from '../../middleware/auth.js'
import { revokeClient } from '../../oidc/revoke.js'
import * as Q from '../../queries/apps.js'
import { writeAudit } from '../../queries/audit.js'

const router = new Hono()

// ---------------------------------------------------------------- validation

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/** Exact-URI rule (trap 12): https only; http://localhost|127.0.0.1[:port] only for dev apps; no wildcard, fragment, userinfo. */
export function isValidRedirectUri(uri, dev) {
  // control characters, whitespace, wildcard, fragment, backslash; any '@' (userinfo, even empty); empty authority
  if (typeof uri !== 'string' || uri.length > 2000 || /[\x00-\x1f\x7f\s*#\\]/.test(uri)) return false
  if (uri.includes(':///')) return false
  const authority = uri.replace(/^[^:]*:\/\//, '').split(/[/?]/, 1)[0]
  if (authority.includes('@')) return false
  let p
  try {
    p = new URL(uri)
  } catch {
    return false
  }
  if (p.username || p.password || !p.hostname) return false
  if (p.origin === new URL(config.issuer).origin) return false // never the directory's own origin
  if (uri.startsWith('https://')) return p.protocol === 'https:'
  if (dev && uri.startsWith('http://')) return p.protocol === 'http:' && LOCAL_HOSTS.has(p.hostname)
  return false
}

function checkUris(values, dev) {
  for (const u of values) if (!isValidRedirectUri(u, dev)) fail(422, 'bad_redirect_uri')
}

const uriList = (min) => z.array(z.string().trim().min(1)).min(min).max(20)
const icon = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(64).nullable().optional()
const dedupe = (a) => [...new Set(a)]

const CreateApp = z.object({
  clientId: z.string().regex(/^[a-z0-9-]{3,40}$/),
  name: z.string().trim().min(1).max(100),
  homeUrl: z.string().trim().min(1).max(2000),
  redirectUris: uriList(1),
  postLogoutRedirectUris: uriList(0),
  icon,
  dev: z.boolean().optional(),
})

const PatchApp = z
  .object({
    name: z.string().trim().min(1).max(100),
    homeUrl: z.string().trim().min(1).max(2000),
    redirectUris: uriList(1),
    postLogoutRedirectUris: uriList(0),
    icon,
    dev: z.boolean(),
  })
  .partial()
  .strict() // clientId is immutable: sending it is a 422

const roleKey = z.string().regex(/^[a-z0-9_-]{2,40}$/)
const roleLabel = z.string().trim().min(1).max(60)
const roleRank = z.number().int().min(0).max(100)

const CreateRole = z.object({
  key: roleKey,
  label: roleLabel,
  rank: roleRank,
  requires2fa: z.boolean(),
  managesApp: z.boolean(),
})

const PatchRole = z
  .object({ label: roleLabel, rank: roleRank, requires2fa: z.boolean(), managesApp: z.boolean() })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Tiada perubahan.' })

// ---------------------------------------------------------------- helpers

const actorOf = (c) => {
  const u = c.get('user')
  return { id: u.id, name: u.name }
}

function intParam(v) {
  return /^\d{1,12}$/.test(v ?? '') ? Number(v) : null
}

async function loadApp(c, { writable = false } = {}) {
  const id = intParam(c.req.param('id'))
  const app = id == null ? null : await Q.findAppRow(db, id)
  if (!app) fail(404, 'not_found')
  if (writable && app.isDirectory) fail(403, 'directory_app_readonly', 'Aplikasi Direktori tidak boleh diubah di sini.')
  return app
}

const audit = (tx, c, action, app, detail = {}, extra = {}) =>
  writeAudit(tx, { actor: actorOf(c), action, targetType: 'app', targetId: app.id, appId: app.id, ip: clientIp(c), detail, ...extra })

// ---------------------------------------------------------------- apps

router.get('/', requireAdminArea, async (c) => {
  const rows = c.get('roleRows')
  const isAdmin = rows.some((r) => r.appActive && r.clientId === 'direktori' && (r.key === 'pentadbir' || r.key === 'pemilik'))
  const items = await Q.listApps(db, { onlyClientIds: isAdmin ? null : managedClientIds(rows) })
  return c.json({ items })
})

router.post('/', requireDirectoryAdmin, validate('json', CreateApp), async (c) => {
  const b = c.req.valid('json')
  const dev = !!b.dev
  checkUris([b.homeUrl, ...b.redirectUris, ...b.postLogoutRedirectUris], dev)
  const clientSecret = newToken(32)
  let id
  try {
    id = await db.transaction(async (tx) => {
      if (await Q.findAppRowByClientId(tx, b.clientId)) fail(409, 'client_id_taken')
      const newId = await Q.insertApp(tx, {
        ...b,
        dev,
        redirectUris: dedupe(b.redirectUris),
        postLogoutRedirectUris: dedupe(b.postLogoutRedirectUris),
        icon: b.icon ?? null,
        secretHash: sha256Hex(clientSecret),
      })
      await audit(tx, c, 'app.created', { id: newId }, { clientId: b.clientId, name: b.name, dev })
      return newId
    })
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'client_id_taken')
    throw err
  }
  c.header('Cache-Control', 'no-store')
  return c.json({ app: await Q.getApp(db, id), clientSecret }, 201)
})

router.patch('/:id', requireDirectoryAdmin, validate('json', PatchApp), async (c) => {
  const app = await loadApp(c, { writable: true })
  const patch = c.req.valid('json')
  if (patch.redirectUris) patch.redirectUris = dedupe(patch.redirectUris)
  if (patch.postLogoutRedirectUris) patch.postLogoutRedirectUris = dedupe(patch.postLogoutRedirectUris)
  // validate the merged result so turning dev off while localhost URIs remain is refused too
  const next = { ...app, ...patch }
  checkUris([next.homeUrl, ...next.redirectUris, ...next.postLogoutRedirectUris].filter(Boolean), next.dev)
  await db.transaction(async (tx) => {
    await Q.updateAppSettings(tx, app.id, patch)
    await audit(tx, c, 'app.updated', app, { fields: Object.keys(patch) })
  })
  return c.json({ app: await Q.getApp(db, app.id) })
})

router.post('/:id/secret', requireDirectoryAdmin, async (c) => {
  const app = await loadApp(c, { writable: true })
  const clientSecret = newToken(32)
  await db.transaction(async (tx) => {
    await Q.setSecretHash(tx, app.id, sha256Hex(clientSecret))
    await revokeClient(app.clientId, { tx }) // the old secret's grants and tokens die with it
    await audit(tx, c, 'app.secret_rotated', app, { clientId: app.clientId, first: !app.secretHash })
  })
  c.header('Cache-Control', 'no-store')
  return c.json({ clientSecret })
})

router.post('/:id/activate', requireDirectoryAdmin, async (c) => {
  const app = await loadApp(c, { writable: true })
  if (!app.secretHash) fail(409, 'app_no_secret')
  await db.transaction(async (tx) => {
    await Q.setActive(tx, app.id, true)
    await audit(tx, c, 'app.activated', app, { clientId: app.clientId })
  })
  return c.json({ app: await Q.getApp(db, app.id) })
})

router.post('/:id/deactivate', requireDirectoryAdmin, async (c) => {
  const app = await loadApp(c, { writable: true })
  await db.transaction(async (tx) => {
    await Q.setActive(tx, app.id, false)
    await revokeClient(app.clientId, { tx })
    await audit(tx, c, 'app.deactivated', app, { clientId: app.clientId })
  })
  return c.json({ app: await Q.getApp(db, app.id) })
})

// ---------------------------------------------------------------- roles

router.post('/:id/roles', requireDirectoryAdmin, validate('json', CreateRole), async (c) => {
  const app = await loadApp(c, { writable: true })
  const b = c.req.valid('json')
  let roleId
  try {
    roleId = await db.transaction(async (tx) => {
      const dup = await tx.get('SELECT id FROM app_roles WHERE app_id = ? AND role_key = ?', [app.id, b.key])
      if (dup) fail(409, 'role_key_taken', 'Kunci peranan ini sudah digunakan dalam aplikasi ini.')
      const id = await Q.insertRole(tx, app.id, b)
      await audit(tx, c, 'app.role_created', app, { clientId: app.clientId, roleKey: b.key, rank: b.rank })
      return id
    })
  } catch (err) {
    if (isUniqueViolation(err)) fail(409, 'role_key_taken', 'Kunci peranan ini sudah digunakan dalam aplikasi ini.')
    throw err
  }
  return c.json({ role: await Q.findRole(db, app.id, roleId) }, 201)
})

async function loadRole(c, app) {
  const roleId = intParam(c.req.param('roleId'))
  const role = roleId == null ? null : await Q.findRole(db, app.id, roleId)
  if (!role) fail(404, 'not_found')
  return role
}

router.patch('/:id/roles/:roleId', requireDirectoryAdmin, validate('json', PatchRole), async (c) => {
  const app = await loadApp(c, { writable: true })
  const role = await loadRole(c, app)
  if (role.protected) fail(409, 'protected_role', 'Peranan dilindungi tidak boleh diubah.')
  const patch = c.req.valid('json')
  await db.transaction(async (tx) => {
    await Q.updateRole(tx, role.id, patch)
    await audit(tx, c, 'app.role_updated', app, { clientId: app.clientId, roleKey: role.key, fields: Object.keys(patch) })
  })
  return c.json({ role: await Q.findRole(db, app.id, role.id) })
})

router.delete('/:id/roles/:roleId', requireDirectoryAdmin, async (c) => {
  const app = await loadApp(c, { writable: true })
  const role = await loadRole(c, app)
  if (role.protected) fail(409, 'protected_role', 'Peranan dilindungi tidak boleh dipadam.')
  await db.transaction(async (tx) => {
    if ((await Q.roleUsage(tx, role.id)) > 0) {
      fail(409, 'role_in_use', 'Peranan ini masih dipegang oleh pengguna atau kumpulan. Tarik balik dahulu.')
    }
    await Q.deleteRole(tx, role.id)
    await audit(tx, c, 'app.role_deleted', app, { clientId: app.clientId, roleKey: role.key })
  })
  return c.json({ ok: true })
})

export default router
