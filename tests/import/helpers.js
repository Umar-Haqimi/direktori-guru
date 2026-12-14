// Shared setup for tests/import/*. Import FIRST (it sets the environment via tests/auth/helpers.js).
import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { api, config, db, mkUser, sha256Hex } from '../auth/helpers.js'
import { sessionFor } from '../admin/apps/helpers.js'
import * as kk from '../../client-kit/scripts/export-kawalan-kelas.js'
import * as lap from '../../client-kit/scripts/export-laporan.js'

export { api, config, db, mkUser, sha256Hex, sessionFor, kk, lap }
export const { importCodeLimiter } = await import('../../routes/admin/imports.js')
export const { encryptBundle } = await import('../../lib/bundle.js')

export const readJson = (p) => JSON.parse(readFileSync(new URL(`../vectors/${p}`, import.meta.url), 'utf8'))
export const KK_VEC = readJson('kawalan-kelas.json')
export const LAP_VEC = readJson('laporan.json')
export const BUNDLE_VEC = readJson('bundle.json')
export const VECTOR_PASSWORD = KK_VEC.password

const TMP = mkdtempSync(join(tmpdir(), 'dg-import-'))
let n = 0
export const tmpPath = (name) => join(TMP, `${++n}-${name}`)

/** The app's own at-rest TOTP encryption (KK lib/secrets.js:11-17 / Laporan auth/totp.js:31-36), for building fixtures. */
function seal(plain, key, sep) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(sep)
}
export const KK_SECRET = KK_VEC.app_secret_value
export const LAP_SECRET = LAP_VEC.app_secret_value
export const kkSeal = (b32) => seal(b32, Buffer.from(hkdfSync('sha256', Buffer.from(KK_SECRET, 'base64'), Buffer.alloc(0), 'kk-totp-v1', 32)), '.')
export const lapSeal = (b32) => seal(b32, Buffer.from(LAP_SECRET, 'base64'), ':')

/** A SQLite file with the app's real users table (KK db.js:30-44 / Laporan db.js:35-49) holding `users`. */
export function fixtureDb(kind, users) {
  const path = tmpPath(`${kind}.db`)
  const d = new DatabaseSync(path)
  if (kind === 'kk') {
    d.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('guru','pkhem','ketua','pemilik')), password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 0, totp_secret_enc TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER, disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login_at TEXT,
      password_changed_at TEXT NOT NULL)`)
    const ins = d.prepare(`INSERT INTO users (id, username, name, role, password_hash, must_change_password, totp_secret_enc,
      totp_enabled, totp_last_step, disabled, created_at, password_changed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    for (const u of users) {
      ins.run(u.id, u.username, u.name, u.role, u.hash ?? KK_VEC.phc, u.must ? 1 : 0, u.totp ? kkSeal(u.totp) : null,
        u.totp ? 1 : 0, u.totp ? (u.step ?? 100) : null, u.disabled ? 1 : 0, '2026-01-01T00:00:00.000Z', u.changed)
    }
  } else {
    d.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner','admin','normal')), password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 0, temp_password_expires_at TEXT, password_changed_at TEXT NOT NULL,
      totp_secret_enc TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, totp_last_step INTEGER, created_at TEXT NOT NULL,
      last_login_at TEXT)`)
    const ins = d.prepare(`INSERT INTO users (id, username, full_name, role, password_hash, must_change_password,
      password_changed_at, totp_secret_enc, totp_enabled, totp_last_step, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    for (const u of users) {
      ins.run(u.id, u.username, u.name, u.role, u.hash ?? LAP_VEC.phc, u.must ? 1 : 0, u.changed, u.totp ? lapSeal(u.totp) : null,
        u.totp ? 1 : 0, u.totp ? (u.step ?? 100) : null, '2026-01-01T00:00:00.000Z')
    }
  }
  d.close()
  return path
}

/** Run the real export script against a fixture DB. @returns {Promise<string>} the bundle file text */
export async function exportBundle(kind, users, code) {
  const dbPath = fixtureDb(kind, users)
  const out = tmpPath(`${kind}.bundle`)
  const env =
    kind === 'kk'
      ? { APP_DB_PATH: dbPath, APP_SECRET: KK_SECRET }
      : { APP_DB_PATH: dbPath, APP_SECRET_KEY: LAP_SECRET }
  await (kind === 'kk' ? kk : lap).main(['--code', code, '--out', out], env, () => {})
  return readFileSync(out, 'utf8')
}

export const adminSession = () => sessionFor([['direktori', 'pentadbir']])
export const ownerSession = () => sessionFor([['direktori', 'pemilik']])

/** POST /imports/codes. @returns {Promise<string>} the code */
export async function newCode(token, clientId, ip = '10.0.0.1') {
  const r = await api('POST', '/api/admin/imports/codes', { cookie: token, body: { clientId }, ip })
  if (r.status !== 201) throw new Error(`code: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body.code
}

export const post = (path, token, body, ip = '10.0.0.1') => api('POST', `/api/admin/${path}`, { cookie: token, body, ip })
export const get = (path, token) => api('GET', `/api/admin/${path}`, { cookie: token })
export const userByName = (u) => db.get('SELECT * FROM users WHERE username = ?', [u])
