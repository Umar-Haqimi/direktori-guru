# Migrating Laporan to the directory

Written against Laporan `e02cd2d` (Node 24+, Hono, `node:sqlite` or MySQL, React). Laporan is a Node app, so the JavaScript client kit applies to it directly (it is not FastAPI).
These steps are carried out later, in the Laporan repo and its own session; nothing here is done from the directory repo. Read `docs/CLIENT_GUIDE.md` first. The day-of order is in
`docs/CUTOVER.md`; Laporan moves **after** Kawalan Kelas has been stable. Kawalan Kelas has a parallel guide (`docs/MIGRATE-KAWALAN.md`) with the same shape; Laporan differs in file names,
session table and role keys.

Line numbers refer to `e02cd2d`; search for the function name if the file has moved.

Everything is behind `AUTH_MODE` (`local` is the default and today's behaviour). Nothing is dropped; the new columns are additive. Rolling back is `AUTH_MODE=local` and a redeploy.

## 1. What the app has today (and what happens to it)

| today | file | in `directory` mode |
|---|---|---|
| password login, TOTP step | `routes/auth.js` (`/login` line 30, `/totp` line 63) | 404 `directory_mode` |
| passkey login | `routes/auth.js` (`/passkey/options` 85, `/passkey/verify` 87) | 404 `directory_mode` |
| own password, passkeys, authenticator app | `routes/me.js` (`/password` 42, `/passkeys*` 64-90, `/totp*` 100-139) | 404 `directory_mode` |
| `GET /api/me` | `routes/me.js` line 24 | **kept** |
| account management (create, edit, reset, remove factors, delete) | `routes/accounts.js` | 404 `directory_mode` (the directory decides) |
| owner activity log and backup | `routes/owner.js` | **kept** |
| cookie `laporan_sesi`, `lookupSession`, `requireSession`, `requireAction`, `auth/permissions.js` | `auth/sessions.js`, `middleware/requireSession.js`, `middleware/requireRole.js` | **kept**, unchanged |
| `POST /api/auth/logout` | `routes/auth.js` line 106 | kept; also ends the directory session |
| `auth/passwords.js`, `auth/totp.js`, `auth/webauthn.js`, `users` / `passkeys` / `backup_codes` tables | `db.js` | **kept untouched** (rollback needs them) |

Do not delete any local auth code in this change. N1 removes it after 30 stable days.

## 2. Install the kit

```sh
npm i openid-client@^6.9.1                      # repo root; a dependency, not a devDependency
cp <directory-repo>/client-kit/lib/directory-client.js lib/directory-client.js
cp <directory-repo>/client-kit/scripts/export-laporan.js scripts/export-laporan.js        # for the import, section 9
```

Commit the lock file.

## 3. Environment

Dokploy app Environment tab (and `.env.example`; Laporan reads `process.env` directly, there is no `config.js`):

```
AUTH_MODE=local                  # local | directory. Ship with local, switch on cutover day
DIRECTORY_ISSUER=https://auth.umarh.my
DIRECTORY_CLIENT_ID=laporan
DIRECTORY_CLIENT_SECRET=         # shown once in Pentadbiran -> Aplikasi -> Jana rahsia
DIRECTORY_REDIRECT_URI=https://laporan.umarh.my/api/auth/oidc/callback
DIRECTORY_POST_LOGOUT_URI=https://laporan.umarh.my/
DIRECTORY_RECHECK_MS=600000      # optional
DIRECTORY_GRACE_MS=1800000       # optional
```

Leave `APP_SECRET_KEY`, `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGIN` exactly as they are (changing the key breaks every TOTP secret; changing the RP ID kills the local passkeys the rollback relies on).

`lib/directory.js` (new) is the single place that reads the switch:

```js
// lib/directory.js — AUTH_MODE and the one directory client of this process.
import { createDirectoryClient } from './directory-client.js'

export function authMode() {
  const v = process.env.AUTH_MODE || 'local'
  if (v !== 'local' && v !== 'directory') throw new Error(`AUTH_MODE must be local or directory, got "${v}"`)   // a typo must not silently mean local
  return v
}
export const directoryUrl = () => process.env.DIRECTORY_ISSUER?.replace(/\/+$/, '') || null
export const recheckMs = () => Number(process.env.DIRECTORY_RECHECK_MS) || 10 * 60 * 1000
export const graceMs = () => Number(process.env.DIRECTORY_GRACE_MS) || 30 * 60 * 1000

let client
export const getDir = () => (client ??= createDirectoryClient())     // reads DIRECTORY_*; throws DirectoryConfigError when one is missing
```

`server.js` (lines 9-14, the production checks): add `if (authMode() === 'directory') getDir()` so a missing variable stops the boot instead of failing at the first sign-in.

## 4. Schema (additive)

`db.js` already says where migrations go: `SCHEMA_VERSION = 1` (line 259) and the comment in `initDb()` (line 268): "read meta.schema_version, apply ALTERs for each newer version, then bump it."
Set `SCHEMA_VERSION = 2`, but **do not gate the migration on the stored version**. `initDb()` seeds `meta.schema_version` with `INSERT OR IGNORE ... String(SCHEMA_VERSION)` (line 267), so a brand-new
database (staging, a fresh deploy, and `tests/helpers.js`, which runs `initDb()` on `:memory:`) is seeded with `'2'` straight away. A guard such as `if (Number(value) < 2) migrateToV2()` would then never run on it,
and `directory_sub`, the session columns and `directory_pending` would never be created. Instead `migrateToV2()` runs on **every boot**, is idempotent (column checks, `CREATE TABLE IF NOT EXISTS`), and the
version row is set to `'2'` only after it has succeeded. Add to `db.js`:

```js
async function hasColumn(table, column) {
  if (db.type === 'mysql') return (await db.all(`SHOW COLUMNS FROM ${table} LIKE '${column}'`)).length > 0   // constants only
  return (await db.all(`PRAGMA table_info(${table})`)).some((c) => c.name === column)
}

async function migrateToV2() {
  const mysql = db.type === 'mysql'
  if (!(await hasColumn('users', 'directory_sub'))) {
    if (mysql) await db.run('ALTER TABLE users ADD COLUMN directory_sub VARCHAR(40) NULL, ADD UNIQUE KEY uq_users_directory_sub (directory_sub)')
    else {
      await db.run('ALTER TABLE users ADD COLUMN directory_sub TEXT')
      await db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_directory_sub ON users (directory_sub)')
    }
  }
  if (mysql) {   // directory usernames are up to 32 characters; Laporan's MySQL column is VARCHAR(24)
    const [col] = await db.all("SHOW COLUMNS FROM users LIKE 'username'")
    if (!/varchar\(32\)/i.test(col.Type)) await db.run('ALTER TABLE users MODIFY username VARCHAR(32) NOT NULL')
  }
  for (const [col, type] of [['refresh_token_enc', 'TEXT'], ['id_token_enc', 'TEXT'], ['checked_at', 'VARCHAR(32)'], ['unreachable_since', 'VARCHAR(32)']]) {
    if (!(await hasColumn('sessions', col))) await db.run(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`)
  }
  await db.run(
    mysql
      ? 'CREATE TABLE IF NOT EXISTS directory_pending (id CHAR(64) PRIMARY KEY, pending TEXT NOT NULL, expires_at VARCHAR(32) NOT NULL)'
      : 'CREATE TABLE IF NOT EXISTS directory_pending (id TEXT PRIMARY KEY, pending TEXT NOT NULL, expires_at TEXT NOT NULL)',
  )
}

// in initDb(), where the "Future migrations" comment is (after the meta row is seeded, before ensureStudentsStatusColumn()):
await migrateToV2()                                                    // unconditional: safe on fresh and existing databases
await db.run('UPDATE meta SET value = ? WHERE name = ?', [String(SCHEMA_VERSION), 'schema_version'])   // existing DBs go '1' -> '2'; fresh ones are already '2'
```

Result: a fresh database is created by the DDL, seeded `'2'`, and `migrateToV2()` adds the directory columns and table; an existing version-1 database gets the same additions and its row moves to `'2'`;
a second boot changes nothing. In both cases `schema_version` is `2` and the columns exist, which is what CUTOVER.md checks. The one-time `hasColumn` and `SHOW COLUMNS` reads on each boot are cheap.

The MySQL `MODIFY` keeps the column's NOT NULL and UNIQUE index (an index on a widened VARCHAR is fine). SQLite has no length limit. Laporan's own forms still validate `USERNAME_RE = /^[a-z0-9.]{3,24}$/` (`schemas/accounts.js` line 4)
but in directory mode usernames come from the directory (`a-z0-9._`, 3 to 32), so the DB must accept them. `refresh_token_enc` and `id_token_enc` hold AES-GCM ciphertext, never raw tokens.
Existing rows get NULL, so `local` mode does not notice.

Also prune pending rows: in `auth/sessions.js` `pruneExpiredSessions` (line 94), add `await db.run('DELETE FROM directory_pending WHERE expires_at <= ?', [new Date().toISOString()])` (it already runs at boot and every 6 hours from `server.js`).
`savePending` below also prunes and caps the table on every insert, so the 6-hourly sweep is only a backstop.

## 5. New server code

### `auth/directory.js` (new): tokens, pending, shadow users

The refresh and id tokens and the pending payload are encrypted with a key **derived** from `APP_SECRET_KEY` for this purpose only, the same design as Kawalan's `kk-directory-v1`, so a bug or leak
involving the TOTP key does not expose directory tokens (and the reverse). `APP_SECRET_KEY` is read the same way `auth/totp.js` `secretKey()` reads it (32 bytes, base64; `hasSecretKey()` already guards boot).
The ciphertext format is the same `v1:<iv>:<tag>:<ct>` as `encryptSecret` (`auth/totp.js` lines 31 and 38), with a different key.

```js
// auth/directory.js — pending sign-ins, directory tokens on sessions, shadow users.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { db } from '../db.js'
import { ROLES } from './permissions.js'

const iso = (t = Date.now()) => new Date(t).toISOString()
const hash = (s) => createHash('sha256').update(s).digest('hex')
const SHADOW_HASH = '!directory'            // not a valid PHC string: password login can never match it (trap 11)
export const PENDING_MAX = 1000             // refuse new sign-ins beyond this many live pending rows

// Directory key: HKDF-SHA256 of APP_SECRET_KEY with a fixed salt and a purpose string, so it is independent of the TOTP key.
let cachedKey
function directoryKey() {
  if (cachedKey) return cachedKey
  const root = Buffer.from(process.env.APP_SECRET_KEY ?? '', 'base64')
  if (root.length !== 32) throw new Error('APP_SECRET_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)')
  return (cachedKey = Buffer.from(hkdfSync('sha256', root, Buffer.from('laporan-directory-salt-v1'), 'laporan-directory-v1', 32)))
}
function seal(plain) {                      // "v1:<iv>:<tag>:<ct>", base64url, AES-256-GCM
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', directoryKey(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', iv, c.getAuthTag(), enc].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join(':')
}
function open(stored) {
  const [v, iv, tag, enc] = String(stored).split(':')
  if (v !== 'v1' || !iv || !tag || !enc) throw new Error('bad directory ciphertext')
  const d = createDecipheriv('aes-256-gcm', directoryKey(), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8')
}

/** Throws `{ capacity: true }` when too many live rows exist; the caller answers 503. */
export async function savePending(pending) {
  const now = iso()
  await db.run('DELETE FROM directory_pending WHERE expires_at <= ?', [now])        // prune on every insert
  const { n } = await db.get('SELECT COUNT(*) AS n FROM directory_pending')
  if (n >= PENDING_MAX) throw Object.assign(new Error('directory_pending full'), { capacity: true })
  const id = randomBytes(32).toString('base64url')
  await db.run('INSERT INTO directory_pending (id, pending, expires_at) VALUES (?, ?, ?)', [hash(id), seal(JSON.stringify(pending)), iso(Date.now() + 10 * 60 * 1000)])
  return id
}

/** Read and delete in one transaction: a pending sign-in works once. */
export async function takePending(id) {
  if (!id || typeof id !== 'string' || id.length > 100) return null
  return db.transaction(async (tx) => {
    const row = await tx.get('SELECT pending, expires_at FROM directory_pending WHERE id = ?', [hash(id)])
    if (!row) return null
    await tx.run('DELETE FROM directory_pending WHERE id = ?', [hash(id)])
    if (Date.parse(row.expires_at) <= Date.now()) return null
    try { return JSON.parse(open(row.pending)) } catch { return null }
  })
}

/** `tokenHash` is sessions.token_hash. */
export const saveTokens = (tokenHash, { refreshToken, idToken }, at = Date.now()) =>
  db.run(
    'UPDATE sessions SET refresh_token_enc = ?, id_token_enc = COALESCE(?, id_token_enc), checked_at = ?, unreachable_since = NULL WHERE token_hash = ?',
    [refreshToken ? seal(refreshToken) : null, idToken ? seal(idToken) : null, iso(at), tokenHash],
  )

export async function getTokens(tokenHash) {
  const r = await db.get('SELECT refresh_token_enc, id_token_enc FROM sessions WHERE token_hash = ?', [tokenHash])
  const tryOpen = (v) => { try { return v ? open(v) : null } catch { return null } }
  return { refreshToken: tryOpen(r?.refresh_token_enc), idToken: tryOpen(r?.id_token_enc) }
}

export const markUnreachable = (tokenHash, since, retryInMs, recheckMs) =>
  db.run('UPDATE sessions SET unreachable_since = ?, checked_at = ? WHERE token_hash = ?', [iso(since), iso(Date.now() - recheckMs + retryInMs), tokenHash])

/** Copy the directory's truth into the user row. */
export async function applyClaims(userId, claims) {
  if (!ROLES.includes(claims.role)) return false
  await db.run('UPDATE users SET full_name = ?, role = ? WHERE id = ?', [claims.name, claims.role, userId])
  return true
}

/** Find or create the local user for a directory sign-in (CLIENT_GUIDE section 6). null = unknown role or username owned by another row. */
export async function upsertFromClaims(claims) {
  if (!ROLES.includes(claims.role)) return null
  const username = String(claims.preferred_username).trim().toLowerCase()
  return db.transaction(async (tx) => {
    let u = await tx.get('SELECT * FROM users WHERE directory_sub = ?', [claims.sub])
    if (!u && claims.legacy_id != null) {
      u = await tx.get('SELECT * FROM users WHERE id = ? AND directory_sub IS NULL', [claims.legacy_id])
      if (u) await tx.run('UPDATE users SET directory_sub = ? WHERE id = ? AND directory_sub IS NULL', [claims.sub, u.id])
    }
    const clash = await tx.get('SELECT id FROM users WHERE username = ? AND id <> ?', [username, u?.id ?? -1])
    if (!u) {
      if (clash) return null                               // an unlinked local row owns this name: an admin must link it
      const t = iso()
      const { lastInsertId } = await tx.run(
        `INSERT INTO users (username, full_name, role, password_hash, must_change_password, password_changed_at, totp_enabled, created_at, directory_sub)
         VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?)`,
        [username, claims.name, claims.role, SHADOW_HASH, t, t, claims.sub],
      )
      return tx.get('SELECT * FROM users WHERE id = ?', [lastInsertId])
    }
    // linked or existing: the directory is the source of truth. Never touch password_hash, totp_*, passkeys.
    await tx.run('UPDATE users SET full_name = ?, role = ?, username = ?, must_change_password = 0, temp_password_expires_at = NULL WHERE id = ?',
      [claims.name, claims.role, clash ? u.username : username, u.id])
    return tx.get('SELECT * FROM users WHERE id = ?', [u.id])
  })
}
```

`idx_users_single_owner` (`db.js` line 50) allows one `owner` row. The directory has the same rule for its `laporan:owner` role (protected, one holder), so a copy of the role never creates a second owner. Do not copy roles
for several users in one transaction in an order that could briefly collide; the code above updates one user at a time.

### `routes/oidc.js` (new)

```js
// routes/oidc.js — /api/auth/oidc/* (start, callback). Mounted in directory mode only.
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { hashToken, createSession } from '../auth/sessions.js'
import * as dq from '../auth/directory.js'
import { getDir } from '../lib/directory.js'
import { DirectoryError } from '../lib/directory-client.js'
import { clientIp } from '../lib/client-ip.js'
import { isLimited, recordFailure } from '../middleware/rateLimit.js'
import { logActivity } from '../queries/activity.js'
import { setLastLogin } from '../queries/users.js'
import { setSessionCookie } from './auth.js'

const PENDING = 'laporan_oidc'
const COOKIE = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'Lax', path: '/api/auth/oidc' }
const oidc = new Hono()
const fail = (c, code) => c.redirect(`/?error=${code}`)

// `GET /start` is unauthenticated and writes a directory_pending row on every hit, so it is rate limited per IP with the
// existing middleware/rateLimit.js (in-memory counters: isLimited / recordFailure, 20 per IP per 15 minutes, which is
// ample for a person and stops a loop). Every hit is recorded, not only failures. savePending also prunes expired rows and
// refuses past PENDING_MAX live rows (503).
oidc.get('/start', async (c) => {
  const key = { scope: 'oidc-start', ip: clientIp(c) }
  if (isLimited(key)) return c.json({ detail: 'terlalu_banyak_percubaan' }, 429)
  recordFailure(key)
  try {
    const { url, pending } = await getDir().start({ next: c.req.query('next') })
    setCookie(c, PENDING, await dq.savePending(pending), { ...COOKIE, maxAge: 600 })
    return c.redirect(url)
  } catch (e) {
    if (e?.capacity) return c.json({ detail: 'sibuk' }, 503)
    if (e instanceof DirectoryError) return fail(c, e.code === 'unreachable' ? 'unreachable' : 'failed')
    throw e
  }
})

oidc.get('/callback', async (c) => {
  const pending = await dq.takePending(getCookie(c, PENDING))
  deleteCookie(c, PENDING, COOKIE)
  let result
  try {
    result = await getDir().callback(c.req.url, pending)
  } catch (e) {
    if (!(e instanceof DirectoryError)) throw e
    return fail(c, e.error === 'access_denied' ? 'no_access' : e.code === 'unreachable' ? 'unreachable' : 'failed')
  }
  const { claims, tokens, next } = result
  const user = await dq.upsertFromClaims(claims)
  if (!user) return fail(c, 'account_conflict')

  const token = await createSession(user.id, 'full', c.req.header('user-agent'))
  await dq.saveTokens(hashToken(token), tokens)
  setSessionCookie(c, token)
  await setLastLogin(user.id)
  await logActivity({ actor: { id: user.id, username: user.username }, action: 'login', target: user.username, ip: clientIp(c), detail: { method: 'directory' } })
  return c.redirect(next)
})

export default oidc
```

Laporan has no separate login URL: the SPA shows `<Login />` at the same address whenever `/api/me` answers 401 (`frontend/src/App.jsx` line 23), so errors come back as `/?error=<code>` and the
login component reads them.

`requireSession` must let these three public GETs through. In `middleware/requireSession.js`, add to `PUBLIC` (line 6):

```js
'GET /api/auth/mode', 'GET /api/auth/oidc/start', 'GET /api/auth/oidc/callback',
```

### `middleware/directoryRecheck.js` (new), and `lookupSession` exposes the timestamps

`auth/sessions.js` `lookupSession` (line 36): add `s.checked_at, s.unreachable_since` to the SELECT (line 40) and `checkedAt: row.checked_at, unreachableSince: row.unreachable_since` to the returned object (line 60).

```js
// middleware/directoryRecheck.js — every DIRECTORY_RECHECK_MS ask the directory whether this session may continue.
import { deleteCookie } from 'hono/cookie'
import { COOKIE_NAME, revokeSession } from '../auth/sessions.js'
import { ROLES } from '../auth/permissions.js'
import * as dq from '../auth/directory.js'
import { authMode, getDir, graceMs, recheckMs } from '../lib/directory.js'

export async function directoryRecheck(c, next) {
  const s = c.get('session')
  if (authMode() !== 'directory' || !s || s.stage !== 'full') return next()
  if (s.checkedAt && Date.now() - Date.parse(s.checkedAt) < recheckMs()) return next()

  const { refreshToken } = await dq.getTokens(s.tokenHash)       // null for sessions created before cutover -> signed_out
  const r = await getDir().recheck({ refreshToken })
  const end = async () => {
    await revokeSession(s.tokenHash)
    deleteCookie(c, COOKIE_NAME, { path: '/' })
    return c.json({ detail: 'not_authenticated' }, 401)
  }

  if (r.status === 'signed_out') return end()
  if (r.status === 'ok') {
    if (!ROLES.includes(r.claims.role)) return end()
    await dq.saveTokens(s.tokenHash, r.tokens)                   // FIRST: the refresh token has rotated
    await dq.applyClaims(s.user.id, r.claims)
    const user = { ...s.user, role: r.claims.role, fullName: r.claims.name }
    c.set('user', user)
    c.set('session', { ...s, user })
    return next()
  }
  // unreachable: keep the session, retry in a minute, give up after the grace period
  const since = s.unreachableSince ? Date.parse(s.unreachableSince) : Date.now()
  if (Date.now() - since > graceMs()) return end()
  await dq.markUnreachable(s.tokenHash, since, 60_000, recheckMs())
  return next()
}
```

A session with `checked_at NULL` (every pre-cutover session) is due at once, has no refresh token, and ends at its first request: the one-time sign-out. The frontend treats `401 not_authenticated` as "anon" (`fetchMe`, `frontend/src/api/auth.js` line 14)
and shows the login page.

### Mode switch and guards: `app.js`

Add the imports and, immediately after `app.use('/api/*', requireSession)` (line 71) and **before** the first `app.route(...)` (line 75):

```js
import { authMode, directoryUrl } from './lib/directory.js'
import { directoryRecheck } from './middleware/directoryRecheck.js'
import oidc from './routes/oidc.js'

app.use('/api/*', directoryRecheck)
app.get('/api/auth/mode', (c) => c.json({ mode: authMode(), directoryUrl: directoryUrl() }))     // public, the SPA asks before login
if (authMode() === 'directory') {
  const gone = (c) => c.json({ detail: 'directory_mode' }, 404)
  app.route('/api/auth/oidc', oidc)
  for (const p of [
    '/api/auth/login', '/api/auth/totp', '/api/auth/passkey/*',
    '/api/me/password', '/api/me/passkeys', '/api/me/passkeys/*', '/api/me/totp', '/api/me/totp/*',
    '/api/accounts', '/api/accounts/*',
  ]) app.all(p, gone)
}
```

`GET /api/me` and `POST /api/auth/logout` are not listed, so they still work. Leave `routes/auth.js` and `routes/me.js` mounted as they are, for the rollback and the existing tests.

### Logout: `routes/auth.js`

Replace the handler at line 106:

```js
import { authMode, getDir } from '../lib/directory.js'
import * as dq from '../auth/directory.js'

auth.post('/logout', async (c) => {
  const session = c.get('session')
  let redirect = null
  if (authMode() === 'directory') {
    try {
      redirect = (await getDir().logout(await dq.getTokens(session.tokenHash))).url   // revokes the refresh token, then builds the end-session URL. BEFORE revoking the session
    } catch { redirect = '/' }
  }
  await revokeSession(session.tokenHash)
  deleteCookie(c, COOKIE_NAME, { path: '/' })
  await logActivity({ actor: session.user, action: 'logout', target: session.user.username, ip: clientIp(c) })
  return c.json({ ok: true, redirect })
})
```

`getDir().logout` never throws because of the directory (it returns `revoked: false` and a URL built from the issuer); the `catch` covers a local fault.

## 6. Role mapping

| directory key (`claims.role`) | `users.role` | label in the app | directory flags |
|---|---|---|---|
| `normal` | `normal` | Pelapor | rank 10 |
| `admin` | `admin` | Admin (Ketua Warden) | rank 50, requires 2FA, manages the app |
| `owner` | `owner` | Pemilik | rank 100, requires 2FA, protected: one holder |

The keys are identical to `ROLES` in `auth/permissions.js` (line 4) and satisfy `CHECK (role IN ('owner','admin','normal'))`, so `TABLE`, `roleAllows` and `requireAction` keep working untouched.
A key outside `ROLES` is refused by `upsertFromClaims` and by `directoryRecheck`. Roles are now managed by directory admins (Pentadbiran → Pengguna, or a group), not at Laporan's Akaun page. Laporan's own
`denyReason` rules ("cannot_create_owner", "owner_protected") stop mattering because the account endpoints are off.

## 7. The `legacy_id` link

`claims.legacy_id` is the old `users.id` that the import recorded. `upsertFromClaims` links the row with that id **once**, then keys on `directory_sub`. Rows that point at users keep working with no update:
`reports.reporter_id`, `report_history.actor_id` and `activity_log.actor_id`. These are `ON DELETE SET NULL`, with the name copied beside them (`reporter_name`, `actor_name`),
which is why account deletion has to stay off in directory mode (`DELETE /api/accounts/:id` is in the guard list): deleting a shadow row would orphan a teacher's reports.
`report_idempotency.user_id` is different: a plain `INTEGER NOT NULL` with no foreign key (`db.js` lines 122 and 240). It is not nulled on delete, it just keeps the old id, which is
why keeping `users.id` stable (the legacy link) matters and why nothing needs updating.

Hazard: if an old row is **not** linked (a leftover set to "Abaikan", or someone never imported), that username's first sign-in finds the name taken and ends at `/?error=account_conflict`. Resolve the leftover with
"Pautkan ke..." or "Cipta akaun baharu" in the directory (they record the legacy id); do not create the user by hand in Pengguna. "Pautkan ke..." answers 409 when the target directory user, or the legacy id, is already linked to another row (`routes/admin/imports.js` in the directory repo); pick the right target or leave the row.

## 8. Frontend

React 19 + react-router, strings in `frontend/src/strings/ms.js`. The mode is learned from `GET /api/auth/mode` (runtime, so a rollback needs no rebuild).

1. `frontend/src/api/auth.js`: add
   ```js
   export const useAuthMode = () => useQuery({ queryKey: ['auth-mode'], queryFn: () => api('/auth/mode'), staleTime: Infinity })
   ```
   and in `useLogout` (line 48) follow the server's redirect after the cached state is cleared. The mutation function currently swallows errors (`.catch(() => null)`); keep that, and add
   `onSuccess: (data) => { if (data?.redirect) window.location.assign(data.redirect) }` next to the existing `onSettled`.
2. `frontend/src/pages/DirectoryLogin.jsx` (new; reuse the markup of `Login` in `frontend/src/pages/Login.jsx`): the `AppMark`, the app name, one button "Log masuk dengan Akaun Sekolah" that
   navigates to `/api/auth/oidc/start?next=<path>` (a plain link, not `fetch`), and a message for `?error=`:
   | `error` | text |
   |---|---|
   | `no_access` | Anda tiada akses ke aplikasi ini. Hubungi pentadbir. |
   | `unreachable` | Pelayan akaun sekolah tidak dapat dihubungi. Cuba lagi sebentar lagi. |
   | `account_conflict` | Akaun anda tidak dapat dipautkan. Hubungi pentadbir. |
   | anything else | Log masuk gagal. Cuba lagi. |

   Footer: "Lupa kata laluan? Minta pentadbir set semula untuk anda." Auto-redirect to `/api/auth/oidc/start` only when the path is not `/` (a deep link such as `/rekod`) and there is no `?error=`; at `/` show the button,
   so logging out never bounces straight back. `next` is the current path; it must start with a single `/` (the kit enforces this too). Put the strings in `frontend/src/strings/ms.js` beside `login`.
3. `frontend/src/App.jsx` (line 23-25): call `useAuthMode()`; show `Splash` while it loads; when `me.data.state` is `anon` (or `totp`, which cannot happen in directory mode) return
   `mode === 'directory' ? <DirectoryLogin /> : <Login />`.
4. Same file, routes (lines 49-54): in directory mode `keselamatan` and `akaun` render a small `ExternalRedirect` (new component calling `window.location.replace(url)`) to
   `${directoryUrl}/keselamatan` and `${directoryUrl}/pentadbiran/pengguna`. `pentadbir` (owner page) and `rekod` stay.
5. `frontend/src/components/ProfileMenu.jsx`: the "Keselamatan akaun" link (line 48) points to `${directoryUrl}/keselamatan` as an `<a>`; hide the `needsSecure` warning (line 16) in directory mode (the directory nudges for a passkey itself);
   add a "Laman utama" item to `${directoryUrl}/`. The logout button (line 55) already calls `logout.mutate()`; the new `onSuccess` follows the redirect.
6. `frontend/src/components/AppShell.jsx` (line 11, the `/akaun` link; verified against `e02cd2d`): the Akaun nav item opens the directory in directory mode.
7. `FirstLoginModal` (`frontend/src/components/FirstLoginModal.jsx`) is never triggered (`stage` is always `full`, `mustChangePassword` is 0); leave it.
8. Add a directory-mode case to `frontend/src/App.test.jsx`: anon shows the Akaun Sekolah button.

## 9. Moving the existing accounts (the import)

Do this inside the freeze window (CUTOVER.md); the data it exports must not change between export and switch.

1. **Client and secret.** Pentadbiran → Aplikasi → Laporan Disiplin (seeded, "Belum diaktifkan"): check the redirect URI `https://laporan.umarh.my/api/auth/oidc/callback` and post-logout URI
   `https://laporan.umarh.my/`, then "Jana rahsia". Copy the secret now (never shown again) into `DIRECTORY_CLIENT_SECRET` in Dokploy. Press "Aktifkan" at switch time (CUTOVER.md).
2. **Import code.** Pentadbiran → Import → Aplikasi: Laporan Disiplin → "Kod import baharu". Copy the 43-character code; shown once, valid 60 minutes, single use.
3. **Run the export inside the app's container** (Dokploy → the app → Terminal, or `docker exec -it <container> sh`). The container already has `APP_SECRET_KEY` and the `APP_DB_*` variables:
   ```sh
   cd /app
   read -rs IMPORT_CODE && export IMPORT_CODE        # paste the code; keeps it out of the shell history
   node scripts/export-laporan.js --out /tmp/laporan.bundle
   unset IMPORT_CODE
   ```
   Output: `N pengguna dieksport ke /tmp/laporan.bundle`. Variables it reads: `IMPORT_CODE` (or `--code`), `APP_SECRET_KEY` (required: base64 of exactly 32 bytes, the same value the app runs with),
   `APP_DB_TYPE` (`sqlite` default | `mysql`), `APP_DB_PATH` (SQLite; default `database/data.db`), and for MySQL `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_USER`, `APP_DB_PASSWORD`, `APP_DB_NAME`
   (and `APP_DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` only on a private network without TLS). It refuses to overwrite an existing file, only reads, and exports no passkeys, backup codes or sessions.
   Laporan has no "disabled" flag, so every user is exported as active. If the script is not in the image yet, `docker cp scripts/export-laporan.js <container>:/app/scripts/` first (it must sit in `/app` so `mysql2` resolves).
4. **Upload, preview, confirm.** `cat /tmp/laporan.bundle` and paste it into "Atau tampal kandungan fail", or `docker cp <container>:/tmp/laporan.bundle .` and choose it under "Fail .bundle". "Semak fail":
   each teacher is Baharu, Dipautkan, Digabungkan or Perlu semakan. Compare the counts with the number the script printed, then "Sahkan import". The import page shows a command line with
   `scripts/export-for-directory.js`; that name is out of date: use `scripts/export-laporan.js` as above (D-IMP-1).
5. **Leftovers.** Import → "Lihat baki". Reasons: "Nama berbeza", "Nama pengguna tidak sah" (Laporan usernames may be as short as 3 characters and contain dots; the directory wants 3 to 32 of `a-z0-9._`), "Pendua".
   For each: "Pautkan ke..." (an existing directory user, for example the same person already imported from Kawalan Kelas under another username), "Cipta akaun baharu" (keeps the imported password and TOTP; choose a valid username), or "Abaikan".
   Read the summary too: "Aplikasi pengesah berubah" lists teachers who also exist in Kawalan Kelas and whose authenticator now follows the other source, and "Kata laluan yang dikekalkan" says which password won
   (the newer `password_changed_at`). A teacher already imported from Kawalan Kelas is *linked* by username and full name (trap 8), not duplicated.
6. **Delete the bundle** on the server (and any machine you copied it to). It holds password hashes and TOTP secrets:
   ```sh
   rm -f /tmp/laporan.bundle
   ```

Then check Pentadbiran → Pengguna for the Laporan roles (normal/admin/owner). `admin` and `owner` require 2FA in the directory, so teachers without an authenticator app or passkey are asked to set one up at their first sign-in.

## 10. What users see

- The Laporan login page has one button, "Log masuk dengan Akaun Sekolah" (a deep link such as `/rekod` jumps straight to the directory).
- At `auth.umarh.my`: the username and password they always used, the 6-digit code if they had 2FA, a one-time suggestion to add a passkey (old passkeys do not carry over).
  Teachers who already signed in to Kawalan Kelas that day are not asked again (single sign-on).
- Back in Laporan, with their old reports still attributed to them (`legacy_id`). Admin and Pemilik without 2FA set it up first.
- Everyone is signed out once at the switch. A disabled teacher is signed out within 10 minutes. Logging out of Laporan also ends the directory session, so the next sign-in to any app asks for the password again (an app session that is already open keeps working until it ends or its next re-check).
- "Keselamatan akaun" and "Akaun" open the directory. A teacher with no Laporan role sees "Anda tiada akses ke aplikasi ini".

## 11. Tests to add (`tests/`, `node --test 'tests/*.test.js'`)

Use `tests/helpers.js` and stub `getDir()` (`start`, `callback`, `recheck`, `logout`).

- local endpoints answer 404 `directory_mode` in directory mode and work in local mode (`tests/auth.test.js` must still pass in local mode); `/api/auth/mode` is public.
- callback: a new sub creates a shadow row with `password_hash = '!directory'`; `legacy_id` links an unlinked row and its `reports` stay attributed; a username owned by another row gives `account_conflict`;
  an unknown role is refused; `access_denied` gives `no_access`; a replayed callback fails.
- recheck: `ok` stores the rotated token and updates role and name; `signed_out` ends the session; `unreachable` keeps it and ends it after `DIRECTORY_GRACE_MS`; a session with no refresh token ends at once;
  `local` mode never calls the directory.
- logout returns the end-session `redirect`.
- `tests/permissions.test.js` and `tests/owner.test.js` pass untouched.

## 12. Staging

Follow `docs/CLIENT_GUIDE.md` section 10 with a `laporan-staging` client (role keys `normal`, `admin`, `owner`). Use a copy of the production database and the production `APP_SECRET_KEY`; run `scripts/export-laporan.js` against the copy and
check the number it prints equals `SELECT COUNT(*) FROM users`; sign in as a linked admin and a normal teacher and compare their report counts with production.
