#!/usr/bin/env node
// export-kawalan-kelas.js — run INSIDE the Kawalan Kelas container; writes an encrypted `direktori-import/1` bundle.
// Self-contained: node:crypto + node:sqlite (or mysql2, already a Kawalan Kelas dependency). Copy this one file in.
//
//   IMPORT_CODE=<code from Pentadbiran → Import> node export-kawalan-kelas.js [--out /tmp/kawalan-kelas.bundle]
//   (or --code <code>; the env var keeps it out of the shell history). APP_SECRET and the APP_DB_* variables are the
//   ones the app already runs with. Format: docs/IMPORT_FORMAT.md in the directory repo.
//
// Source of truth (Kawalan Kelas @12c8883, read-only reference):
//   users table ........ db.js:30-44 (SQLite), db.js:131-145 (MySQL): id, username, name, role, password_hash,
//                        must_change_password, totp_secret_enc, totp_enabled, totp_last_step, disabled, password_changed_at
//   TOTP key ........... lib/keys.js:7 `deriveKey(config.appSecret, 'kk-totp-v1')`; config.js:41 appSecret = base64-decode(APP_SECRET)
//   key derivation ..... lib/secrets.js:6-8 HKDF-SHA256(ikm = secret bytes, salt = empty, info, L = 32)
//   TOTP at rest ....... lib/secrets.js:11-27 `v1.<iv>.<tag>.<ct>` (base64url, dot separated), AES-256-GCM, no AAD
//   DB connection ...... db.js:8-12 + lib/db-adapter.js (APP_DB_TYPE, APP_DB_PATH, APP_DB_HOST/PORT/USER/PASSWORD/NAME)
// Nothing secret is printed. Passkeys, backup codes and sessions are never exported (SPEC trap 2).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CLIENT_ID = 'kawalan-kelas'
const FORMAT = 'direktori-import/1'

/** lib/keys.js:7 + lib/secrets.js:6-8. `appSecret` = APP_SECRET (base64 text). */
export function totpKey(appSecret) {
  const ikm = Buffer.from(String(appSecret ?? ''), 'base64')
  if (ikm.length < 32) throw new Error('APP_SECRET must decode (base64) to at least 32 bytes')
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), 'kk-totp-v1', 32))
}

/** lib/secrets.js:19-27: `v1.<iv>.<tag>.<ct>`. */
export function decryptTotp(payload, key) {
  const [v, iv, tag, ct] = String(payload).split('.')
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unrecognised TOTP ciphertext')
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

/** Build the plaintext from users rows (db.js:30-44). Decrypts TOTP with the app's key; never logs. */
export function buildPlaintext(rows, appSecret, exportedAt = new Date()) {
  let key = null
  const users = rows.map((r) => {
    let totp = null
    if (Number(r.totp_enabled) === 1 && r.totp_secret_enc) {
      key ??= totpKey(appSecret)
      try {
        totp = decryptTotp(r.totp_secret_enc, key)
      } catch {
        throw new Error(`Cannot decrypt the TOTP secret of user id ${r.id}: wrong APP_SECRET?`)
      }
    }
    return {
      legacy_id: Number(r.id),
      username: r.username,
      name: r.name,
      role: r.role,
      disabled: Number(r.disabled) === 1,
      password_hash: r.password_hash,
      password_changed_at: toIso(r.password_changed_at),
      must_change_password: Number(r.must_change_password) === 1,
      totp_secret: totp,
      totp_last_step: totp && r.totp_last_step != null ? Number(r.totp_last_step) : null,
    }
  })
  return { format: FORMAT, app: CLIENT_ID, exported_at: exportedAt.toISOString(), users }
}

const SQL = `SELECT id, username, name, role, disabled, password_hash, password_changed_at, must_change_password,
  totp_secret_enc, totp_enabled, totp_last_step FROM users ORDER BY id`

function arg(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export async function main(argv = process.argv.slice(2), env = process.env, log = console.log) {
  const code = arg(argv, '--code') ?? env.IMPORT_CODE
  if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Give the 43-character import code: IMPORT_CODE=… or --code …')
  if (!env.APP_SECRET) throw new Error('APP_SECRET is not set (use the same value the app runs with)')
  const out = arg(argv, '--out') ?? `/tmp/${CLIENT_ID}.bundle`
  const rows = await readRows(env, SQL)
  const plaintext = buildPlaintext(rows, env.APP_SECRET)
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
