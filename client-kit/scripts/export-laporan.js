#!/usr/bin/env node
// export-laporan.js — run INSIDE the Laporan container; writes an encrypted `direktori-import/1` bundle.
// Self-contained: node:crypto + node:sqlite (or mysql2, already a Laporan dependency). Copy this one file in.
//
//   IMPORT_CODE=<code from Pentadbiran → Import> node export-laporan.js [--out /tmp/laporan.bundle]
//   (or --code <code>). APP_SECRET_KEY and the APP_DB_* variables are the ones the app already runs with.
//
// Source of truth (Laporan @e02cd2d, read-only reference):
//   users table ........ db.js:35-49 (SQLite), db.js:147-161 (MySQL): id, username, full_name, role ('owner'|'admin'|
//                        'normal'), password_hash, must_change_password, password_changed_at, totp_secret_enc,
//                        totp_enabled, totp_last_step. There is NO disabled column, so every user exports disabled=false.
//   TOTP key ........... auth/totp.js:12-19 secretKey(): base64-decode(APP_SECRET_KEY), exactly 32 bytes, NO KDF
//   TOTP at rest ....... auth/totp.js:31-45 `v1:<iv>:<tag>:<ct>` (base64url, COLON separated), AES-256-GCM, no AAD
//   DB connection ...... db.js:8-12 (APP_DB_TYPE, APP_DB_PATH, APP_DB_HOST/PORT/USER/PASSWORD/NAME)
// Nothing secret is printed. Passkeys, backup codes and sessions are never exported (SPEC trap 2).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CLIENT_ID = 'laporan'
const FORMAT = 'direktori-import/1'

/** auth/totp.js:12-19. `secret` = APP_SECRET_KEY (base64 text of exactly 32 bytes). */
export function totpKey(secret) {
  const key = Buffer.from(String(secret ?? ''), 'base64')
  if (key.length !== 32) throw new Error('APP_SECRET_KEY must be 32 random bytes, base64-encoded')
  return key
}

/** auth/totp.js:38-45: `v1:<iv>:<tag>:<ct>`. */
export function decryptTotp(payload, key) {
  const [v, iv, tag, ct] = String(payload).split(':')
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unrecognised TOTP ciphertext')
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8')
}

// ---- bundle encryption (docs/IMPORT_FORMAT.md §3), duplicated from the directory's lib/bundle.js on purpose ----
export function encryptBundle(plaintext, code, opts = {}) {
  const salt = opts.salt ?? randomBytes(16)
  const iv = opts.iv ?? randomBytes(12)
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(String(code), 'base64url'), salt, Buffer.from(FORMAT, 'utf8'), 32))
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(JSON.stringify(plaintext), 'utf8'), cipher.final()])
  const b = (x) => Buffer.from(x).toString('base64url')
  return JSON.stringify({ v: 1, salt: b(salt), iv: b(iv), tag: b(cipher.getAuthTag()), data: b(ct) })
}

/** Stored timestamps (ISO, or SQLite/MySQL 'YYYY-MM-DD HH:MM:SS' in UTC) → ISO-8601 UTC. */
export function toIso(s) {
  if (s == null || s === '') return new Date(0).toISOString()
  const t = String(s)
  const d = new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(t) ? `${t.replace(' ', 'T')}Z` : t)
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString()
}

/** Minimal SELECT-only access: node:sqlite or mysql2 (db.js:8-12 env names). */
export async function readRows(env, sql) {
  if (String(env.APP_DB_TYPE ?? 'sqlite').toLowerCase() === 'mysql') {
    const mysql = await import('mysql2/promise')
    const conn = await mysql.createConnection({
      host: env.APP_DB_HOST ?? 'localhost',
      port: Number(env.APP_DB_PORT ?? 3306),
      user: env.APP_DB_USER,
      password: env.APP_DB_PASSWORD,
      database: env.APP_DB_NAME,
      // MySQL's caching_sha2_password without TLS: opt in only on a private network you control
      allowPublicKeyRetrieval: env.APP_DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
      charset: 'utf8mb4',
      dateStrings: true,
    })
    try {
      const [rows] = await conn.query(sql)
      return rows
    } finally {
      await conn.end()
    }
  }
  const { DatabaseSync } = await import('node:sqlite')
  const path = env.APP_DB_PATH ?? join(process.cwd(), 'database', 'data.db')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return db.prepare(sql).all().map((r) => ({ ...r }))
  } finally {
    db.close()
  }
}

/** Build the plaintext from users rows (db.js:35-49). Decrypts TOTP with the app's key; never logs. */
export function buildPlaintext(rows, appSecret, exportedAt = new Date()) {
  let key = null
  const users = rows.map((r) => {
    let totp = null
    if (Number(r.totp_enabled) === 1 && r.totp_secret_enc) {
      key ??= totpKey(appSecret)
      try {
        totp = decryptTotp(r.totp_secret_enc, key)
      } catch {
        throw new Error(`Cannot decrypt the TOTP secret of user id ${r.id}: wrong APP_SECRET_KEY?`)
      }
    }
    return {
      legacy_id: Number(r.id),
      username: r.username,
      name: r.full_name,
      role: r.role,
      disabled: false, // Laporan has no disabled flag
      password_hash: r.password_hash,
      password_changed_at: toIso(r.password_changed_at),
      must_change_password: Number(r.must_change_password) === 1,
      totp_secret: totp,
      totp_last_step: totp && r.totp_last_step != null ? Number(r.totp_last_step) : null,
    }
  })
  return { format: FORMAT, app: CLIENT_ID, exported_at: exportedAt.toISOString(), users }
}

const SQL = `SELECT id, username, full_name, role, password_hash, password_changed_at, must_change_password,
  totp_secret_enc, totp_enabled, totp_last_step FROM users ORDER BY id`

function arg(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export async function main(argv = process.argv.slice(2), env = process.env, log = console.log) {
  const code = arg(argv, '--code') ?? env.IMPORT_CODE
  if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Give the 43-character import code: IMPORT_CODE=… or --code …')
  if (!env.APP_SECRET_KEY) throw new Error('APP_SECRET_KEY is not set (use the same value the app runs with)')
  const out = arg(argv, '--out') ?? `/tmp/${CLIENT_ID}.bundle`
  const rows = await readRows(env, SQL)
  const plaintext = buildPlaintext(rows, env.APP_SECRET_KEY)
  const text = encryptBundle(plaintext, code)
  try {
    writeFileSync(out, text, { mode: 0o600, flag: 'wx' })
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`${out} already exists: remove it or choose another file with --out`)
    throw e
  }
  log(`${plaintext.users.length} pengguna dieksport ke ${out}`)
  return plaintext.users.length
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => {
    console.error(`Ralat: ${e.message}`)
    process.exit(1)
  })
}
