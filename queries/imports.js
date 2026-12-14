// queries/imports.js — SQL for the import backend (docs/API.md §6.5). `q` is db or a transaction handle.
// Authorisation and the matching rules live in routes/admin/imports.js; nothing here decides who may do what.
import { TEMP_PASSWORD_DAYS } from '../config.js'
import { now } from '../db.js'
import { getUserRoleRows } from './roles.js'
import { newSub, newUserHandle } from '../lib/secrets.js'

const tempExpiry = () => new Date(Date.now() + TEMP_PASSWORD_DAYS * 24 * 60 * 60 * 1000).toISOString()

const placeholders = (n) => Array.from({ length: n }, () => '?').join(',')

// ---------------------------------------------------------------- apps and codes

/** { id, client_id, name, is_directory } or null. */
export const findApp = (q, clientId) => q.get('SELECT id, client_id, name, is_directory FROM apps WHERE client_id = ?', [clientId])

export const insertCode = (q, { appId, codeHash, createdBy, expiresAt }) =>
  q.run('INSERT INTO import_codes (app_id, code_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', [
    appId,
    codeHash,
    createdBy,
    now(),
    expiresAt,
  ])

/** The code row for this app that is unused and unexpired, or null. Only the hash is ever stored. */
export const findLiveCode = (q, appId, codeHash) =>
  q.get('SELECT id FROM import_codes WHERE app_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?', [appId, codeHash, now()])

/** Single use: true only for the one caller that flips used_at (checked again inside the confirm transaction). */
export async function consumeCode(tx, id) {
  const r = await tx.run('UPDATE import_codes SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?', [now(), id, now()])
  return r.changes === 1
}

// ---------------------------------------------------------------- imports

export const findImportBySha = (q, appId, sha) => q.get('SELECT id FROM imports WHERE app_id = ? AND file_sha256 = ?', [appId, sha])

export async function insertImport(tx, { appId, sha, importedBy }) {
  const r = await tx.run("INSERT INTO imports (app_id, file_sha256, imported_by, at, summary) VALUES (?, ?, ?, ?, '{}')", [
    appId,
    sha,
    importedBy,
    now(),
  ])
  return r.lastInsertId
}

export const setImportSummary = (tx, id, summary) => tx.run('UPDATE imports SET summary = ? WHERE id = ?', [JSON.stringify(summary), id])

export async function listImports(q) {
  const rows = await q.all(
    `SELECT i.id, i.at, i.summary, a.client_id, a.name AS app_name, u.id AS by_id, u.name AS by_name
       FROM imports i JOIN apps a ON a.id = i.app_id LEFT JOIN users u ON u.id = i.imported_by
      ORDER BY i.at DESC, i.id DESC`,
  )
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    appName: r.app_name,
    at: r.at,
    importedBy: r.by_id == null ? null : { id: r.by_id, name: r.by_name },
    summary: JSON.parse(r.summary || '{}'),
  }))
}

// ---------------------------------------------------------------- matching helpers

const USER_COLS = `id, sub, username, name, status, password_hash, must_change_password, password_changed_at,
  totp_secret_enc, totp_enabled, totp_last_step, origin`

export const findUserByUsername = (q, username) => q.get(`SELECT ${USER_COLS} FROM users WHERE username = ?`, [username])
export const findUserById = (q, id) => q.get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, [id])

/** The link of this app that carries this legacy id: { user_id } or null. */
export const findLinkByLegacy = (q, appId, legacyId) =>
  q.get('SELECT user_id, legacy_user_id FROM user_app_links WHERE app_id = ? AND legacy_user_id = ?', [appId, legacyId])

export const findLinkOfUser = (q, userId, appId) =>
  q.get('SELECT user_id, legacy_user_id FROM user_app_links WHERE user_id = ? AND app_id = ?', [userId, appId])

/**
 * Does the user hold, directly or through a group, any role of the directory app itself or any protected role?
 * (D-IMP-1: such accounts' credentials are never changed by an import.)
 */
export async function holdsShieldedRole(q, userId) {
  const rows = await getUserRoleRows(q, userId)
  return rows.some((r) => r.clientId === 'direktori' || r.protected)
}

/**
 * The app whose credentials an import account currently carries: the newest audit row that created the account or
 * replaced its password ('password') / TOTP ('totp') via import. null when unknown.
 */
export async function credentialSource(q, userId, kind) {
  const rows = await q.all(
    `SELECT action, detail FROM audit_log WHERE target_type = 'user' AND target_id = ? AND action IN ('user.created', 'user.updated')
      ORDER BY id DESC`,
    [String(userId)],
  )
  for (const r of rows) {
    let d
    try {
      d = JSON.parse(r.detail)
    } catch {
      continue
    }
    if (d?.via !== 'import' || !d.clientId) continue
    if (r.action === 'user.created' || (Array.isArray(d.replaced) && d.replaced.includes(kind))) return d.clientId
  }
  return null
}

/** Links of the user to OTHER apps, newest first: [{ client_id, linked_at }]. */
export const listOtherLinks = (q, userId, appId) =>
  q.all(
    `SELECT a.client_id, l.linked_at FROM user_app_links l JOIN apps a ON a.id = l.app_id
      WHERE l.user_id = ? AND l.app_id <> ? ORDER BY l.linked_at DESC, l.app_id`,
    [userId, appId],
  )

export const insertLink = (tx, { userId, appId, legacyId }) =>
  tx.run('INSERT INTO user_app_links (user_id, app_id, legacy_user_id, linked_at) VALUES (?, ?, ?, ?)', [userId, appId, legacyId, now()])

/** A new directory account that keeps the imported hash, TOTP (already encrypted with config.keys.totp) and status. */
export async function insertImportedUser(tx, u) {
  const at = now()
  const r = await tx.run(
    `INSERT INTO users (sub, username, name, status, password_hash, must_change_password, password_changed_at,
        totp_secret_enc, totp_enabled, totp_last_step, webauthn_user_handle, created_at, disabled_at,
        temp_password_expires_at, origin)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')`,
    [
      newSub(),
      u.username,
      u.name,
      u.disabled ? 'disabled' : 'active',
      u.passwordHash,
      u.mustChangePassword ? 1 : 0,
      u.passwordChangedAt,
      u.totpSecretEnc,
      u.totpSecretEnc ? 1 : 0,
      u.totpSecretEnc ? u.totpLastStep : null,
      newUserHandle(),
      at,
      u.disabled ? at : null,
      u.mustChangePassword ? tempExpiry() : null,
    ],
  )
  return r.lastInsertId
}

/** Replace the credentials of an existing account with an imported set. */
export const setCredentials = (tx, id, c) =>
  tx.run(
    `UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = ?, temp_password_expires_at = ?
      WHERE id = ? AND origin = 'import'`,
    [c.passwordHash, c.passwordChangedAt, c.mustChangePassword ? 1 : 0, c.mustChangePassword ? tempExpiry() : null, id],
  )

export const setTotp = (tx, id, secretEnc, lastStep) =>
  tx.run('UPDATE users SET totp_secret_enc = ?, totp_enabled = 1, totp_last_step = ? WHERE id = ? AND origin = \'import\'', [secretEnc, lastStep, id])

// ---------------------------------------------------------------- leftovers

export async function insertLeftover(tx, l) {
  const r = await tx.run(
    `INSERT INTO import_leftovers (import_id, legacy_user_id, legacy_username, legacy_name, legacy_role, reason, payload_enc)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [l.importId, l.legacyId, l.username, l.name, l.role, l.reason, l.payloadEnc],
  )
  return r.lastInsertId
}

const LEFTOVER_SELECT = `SELECT l.id, l.import_id, l.legacy_user_id, l.legacy_username, l.legacy_name, l.legacy_role, l.reason,
    l.resolved_at, l.resolution, a.id AS app_id, a.client_id, a.name AS app_name,
    rb.id AS rb_id, rb.name AS rb_name
  FROM import_leftovers l JOIN imports i ON i.id = l.import_id JOIN apps a ON a.id = i.app_id
  LEFT JOIN users rb ON rb.id = l.resolved_by`

// `resolution` is stored as 'linked:<userId>' | 'created:<userId>' | 'ignored' (import_leftovers has no user column).
const parseResolution = (s) => {
  if (!s) return { resolution: null, userId: null }
  const [kind, id] = String(s).split(':')
  return { resolution: kind, userId: id ? Number(id) : null }
}

async function shape(q, rows) {
  const ids = [...new Set(rows.map((r) => parseResolution(r.resolution).userId).filter((x) => x != null))]
  const users = ids.length ? await q.all(`SELECT id, username, name FROM users WHERE id IN (${placeholders(ids.length)})`, ids) : []
  const byId = new Map(users.map((u) => [u.id, u]))
  return rows.map((r) => {
    const { resolution, userId } = parseResolution(r.resolution)
    const u = userId == null ? null : byId.get(userId)
    return {
      id: r.id,
      importId: r.import_id,
      clientId: r.client_id,
      appName: r.app_name,
      legacyUserId: Number(r.legacy_user_id),
      legacyUsername: r.legacy_username,
      legacyName: r.legacy_name,
      legacyRole: r.legacy_role,
      reason: r.reason,
      resolvedAt: r.resolved_at,
      resolvedBy: r.rb_id == null ? null : { id: r.rb_id, name: r.rb_name },
      resolution,
      resolvedUser: u ? { id: u.id, username: u.username, name: u.name } : null,
    }
  })
}

export async function listLeftovers(q, status) {
  const where = status === 'open' ? 'WHERE l.resolved_at IS NULL' : status === 'resolved' ? 'WHERE l.resolved_at IS NOT NULL' : ''
  return shape(q, await q.all(`${LEFTOVER_SELECT} ${where} ORDER BY l.id`))
}

export async function getLeftover(q, id) {
  return (await shape(q, await q.all(`${LEFTOVER_SELECT} WHERE l.id = ?`, [id])))[0] ?? null
}

/** Raw row for acting on a leftover: payload_enc, app id, resolved_at. */
export const getLeftoverRaw = (q, id) =>
  q.get(
    `SELECT l.id, l.legacy_user_id, l.legacy_username, l.legacy_name, l.legacy_role, l.reason, l.payload_enc, l.resolved_at,
            a.id AS app_id, a.client_id, a.name AS app_name
       FROM import_leftovers l JOIN imports i ON i.id = l.import_id JOIN apps a ON a.id = i.app_id WHERE l.id = ?`,
    [id],
  )

/**
 * First statement of every leftover action: claim it. True only for the one caller that flips resolved_at, so two
 * racing actions cannot both proceed (the loser rolls back and answers 409 leftover_resolved).
 */
export async function claimLeftover(tx, id, by) {
  const r = await tx.run('UPDATE import_leftovers SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL', [now(), by, id])
  return r.changes === 1
}

/** Fill in the outcome of a claimed leftover and drop its encrypted credentials. */
export const finishLeftover = (tx, id, resolution) =>
  tx.run('UPDATE import_leftovers SET resolution = ?, payload_enc = NULL WHERE id = ?', [resolution, id])
