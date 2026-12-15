# Migrating Kawalan Kelas to the directory

Written against Kawalan Kelas `12c8883` (Node 24+, Hono, `node:sqlite` or MySQL, React). These steps are carried out later, in the Kawalan Kelas repo
and its own session; nothing here is done from the directory repo. Read `docs/CLIENT_GUIDE.md` first (the pattern, the rules, the kit API). The day-of
order is in `docs/CUTOVER.md`.

Line numbers refer to `12c8883`; search for the function name if the file has moved.

Everything is behind `AUTH_MODE` (`local` is the default and today's behaviour). Nothing is dropped; the new columns are additive. Rolling back is
`AUTH_MODE=local` and a redeploy.

## 1. What the app has today (and what happens to it)

| today | file | in `directory` mode |
|---|---|---|
| password login, 2FA step, own password change | `routes/auth.js` (`/login` line 35, `/2fa/totp`, `/2fa/backup`, `/password`) | 404 `directory_mode` |
| passkey login and management | `routes/passkeys.js` (`passkeyLogin`, `passkeyManage`) | 404 `directory_mode` |
| TOTP and backup codes | `routes/security.js` | 404 `directory_mode` |
| account management by PK HEM / Ketua | `routes/accounts.js` | 404 `directory_mode` (the directory decides roles and accounts) |
| owner transfer | `routes/owner.js` (`owner.post('/transfer')`, line 49) | 404 `directory_mode` (the role comes from the directory) |
| owner audit log and SQLite backup | `routes/owner.js` (`/audit`, `/backup`) | **kept** |
| session cookie `kk_session`, `loadSession`, `requireFull`, `requireRole` | `middleware/auth.js`, `config.js` (`SESSION_COOKIE`) | **kept**, unchanged |
| `GET /api/auth/me`, `POST /api/auth/logout` | `routes/auth.js` (lines 79 and 72) | kept; `logout` also ends the directory session; `me` unchanged |
| `users`, `passkeys`, `backup_codes` tables, `lib/passwords.js`, `lib/totp.js`, `lib/webauthn.js` | `db.js`, `lib/` | **kept untouched** (rollback needs them) |

Do not delete any local auth code in this change. N1 removes it after 30 stable days.

## 2. Install the kit

```sh
npm i openid-client@^6.9.1                      # from the repo root, goes into package.json dependencies
cp <directory-repo>/client-kit/lib/directory-client.js lib/directory-client.js
cp <directory-repo>/client-kit/scripts/export-kawalan-kelas.js scripts/export-kawalan-kelas.js   # for the import, section 9
```

Commit the lock file. Check `engines` stays `>=24.7`.

## 3. Environment

Add to the Dokploy app's Environment tab (and `.env.example`):

```
AUTH_MODE=local                  # local | directory. Ship with local, switch on cutover day
DIRECTORY_ISSUER=https://auth.umarh.my
DIRECTORY_CLIENT_ID=kawalan-kelas
DIRECTORY_CLIENT_SECRET=         # shown once in Pentadbiran -> Aplikasi -> Jana rahsia
DIRECTORY_REDIRECT_URI=https://kelas.umarh.my/api/auth/oidc/callback
DIRECTORY_POST_LOGOUT_URI=https://kelas.umarh.my/
DIRECTORY_RECHECK_MS=600000      # optional
DIRECTORY_GRACE_MS=1800000       # optional
```

Leave `APP_SECRET`, `RP_ID` and `ORIGIN` exactly as they are (changing `APP_SECRET` breaks every TOTP secret; changing `RP_ID` kills every local passkey, which
the rollback relies on).

`config.js`: add to `Schema` (line 13) and to the frozen object returned by `load()` (line 55):

```js
// in Schema
AUTH_MODE: z.enum(['local', 'directory']).default('local'),
DIRECTORY_ISSUER: z.string().optional(),
DIRECTORY_CLIENT_ID: z.string().optional(),
DIRECTORY_CLIENT_SECRET: z.string().optional(),
DIRECTORY_REDIRECT_URI: z.string().optional(),
DIRECTORY_POST_LOGOUT_URI: z.string().optional(),
DIRECTORY_RECHECK_MS: z.coerce.number().int().positive().default(10 * 60 * 1000),
DIRECTORY_GRACE_MS: z.coerce.number().int().positive().default(30 * 60 * 1000),

// in load(), next to the isProd check
if (e.AUTH_MODE === 'directory') {
  const missing = ['DIRECTORY_ISSUER', 'DIRECTORY_CLIENT_ID', 'DIRECTORY_CLIENT_SECRET', 'DIRECTORY_REDIRECT_URI', 'DIRECTORY_POST_LOGOUT_URI'].filter((k) => !e[k])
  if (missing.length) throw new Error(`AUTH_MODE=directory needs: ${missing.join(', ')}`)
}

// in the returned object
authMode: e.AUTH_MODE,
directoryUrl: e.DIRECTORY_ISSUER?.replace(/\/+$/, '') ?? null,
recheckMs: e.DIRECTORY_RECHECK_MS,
graceMs: e.DIRECTORY_GRACE_MS,
```

The kit reads the `DIRECTORY_*` variables from `process.env` itself. `server.js` already exits with a clear message when `config.js` throws (lines 2-8).

## 4. Schema (additive)

Add to `db.js`, called from `initDb()` after `appDb.exec(...)` (line 246-258, next to `ensureStudentsStatusColumn()`). `CREATE TABLE IF NOT EXISTS` cannot add columns to an
existing table, so check and `ALTER`, the same way `ensureStudentsStatusColumn` does. Kawalan Kelas has no `meta.schema_version` (checked: nothing in the repo reads or seeds one), so there is no version gate to get wrong:
`ensureDirectoryColumns()` runs **unconditionally on every boot**, for fresh and existing databases alike (a fresh database gets the full table from the DDL, and the checks then find nothing to add). Do not wrap it
in a version or "first run" test; keep it idempotent. If a version row is ever introduced, it must be written after this function succeeds, never seeded ahead of it.

```js
async function hasColumn(table, column) {
  if (appDb.type === 'mysql') return (await appDb.all(`SHOW COLUMNS FROM ${table} LIKE '${column}'`)).length > 0   // constants only
  return (await appDb.all(`PRAGMA table_info(${table})`)).some((c) => c.name === column)
}

async function ensureDirectoryColumns() {
  const mysql = appDb.type === 'mysql'
  if (!(await hasColumn('users', 'directory_sub'))) {
    if (mysql) await appDb.run('ALTER TABLE users ADD COLUMN directory_sub VARCHAR(40) NULL, ADD UNIQUE KEY uq_users_directory_sub (directory_sub)')
    else {
      await appDb.run('ALTER TABLE users ADD COLUMN directory_sub TEXT')
      await appDb.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_directory_sub ON users (directory_sub)')
    }
  }
  for (const [col, type] of [['refresh_token_enc', 'TEXT'], ['id_token_enc', 'TEXT'], ['checked_at', 'VARCHAR(32)'], ['unreachable_since', 'VARCHAR(32)']]) {
    if (!(await hasColumn('sessions', col))) await appDb.run(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`)
  }
  await appDb.run(
    mysql
      ? 'CREATE TABLE IF NOT EXISTS directory_pending (id CHAR(64) PRIMARY KEY, pending TEXT NOT NULL, expires_at VARCHAR(32) NOT NULL)'
      : 'CREATE TABLE IF NOT EXISTS directory_pending (id TEXT PRIMARY KEY, pending TEXT NOT NULL, expires_at TEXT NOT NULL)',
  )
}
```

and in `sweepExpired()` (line 263) add `await appDb.run('DELETE FROM directory_pending WHERE expires_at <= ?', [t])`. `savePending` below also prunes on every insert and caps the table, so the sweep is only a backstop.

`directory_sub` is 40 characters wide because the directory's `users.sub` is `VARCHAR(40)`. `refresh_token_enc` and `id_token_enc` hold AES-GCM ciphertext (below), not raw tokens.
Existing rows get NULL everywhere, so the change is invisible in `local` mode.

`lib/keys.js` (lines 5-8), add a third derived key next to `totpKey` and `backupKey`:

```js
let directory
export const directoryKey = () => (directory ??= deriveKey(config.appSecret, 'kk-directory-v1'))
```

(`deriveKey` is already imported there; the info string is new, so this key is independent of the TOTP and backup-code keys. The export script only needs `kk-totp-v1`.)

## 5. New server code

All new files are in the existing layers: routes call queries, queries call `appDb`.

### `lib/directory.js` (new)

```js
// lib/directory.js — the one directory client of this process, only built in directory mode.
import { config } from '../config.js'
import { createDirectoryClient } from './directory-client.js'

export const dir = config.authMode === 'directory' ? createDirectoryClient() : null   // reads DIRECTORY_* from process.env
```

### `queries/directory.js` (new; part of the auth seam like `queries/auth.js`)

```js
// queries/directory.js — pending sign-ins, directory tokens on sessions, shadow users.
import { ROLES } from '../config.js'
import { appDb } from '../db.js'
import { directoryKey } from '../lib/keys.js'
import { decrypt, encrypt, newToken, sha256Hex } from '../lib/secrets.js'

const iso = (t = Date.now()) => new Date(t).toISOString()
const SHADOW_HASH = '!directory'            // not a valid PHC string: password login can never match it (trap 11)

export const PENDING_MAX = 1000             // refuse new sign-ins beyond this many live pending rows

/** Throws `{ capacity: true }` when too many live rows exist; the route answers 503. */
export async function savePending(pending) {
  await appDb.run('DELETE FROM directory_pending WHERE expires_at <= ?', [iso()])       // prune on every insert
  const { n } = await appDb.get('SELECT COUNT(*) AS n FROM directory_pending')
  if (n >= PENDING_MAX) throw Object.assign(new Error('directory_pending full'), { capacity: true })
  const id = newToken(32)
  await appDb.run('INSERT INTO directory_pending (id, pending, expires_at) VALUES (?, ?, ?)', [
    sha256Hex(id), encrypt(JSON.stringify(pending), directoryKey()), iso(Date.now() + 10 * 60 * 1000),
  ])
  return id
}

/** Read and delete in one transaction: a pending sign-in works once. */
export async function takePending(id) {
  if (!id) return null
  return appDb.transaction(async (tx) => {
    const row = await tx.get('SELECT pending, expires_at FROM directory_pending WHERE id = ?', [sha256Hex(id)])
    if (!row) return null
    await tx.run('DELETE FROM directory_pending WHERE id = ?', [sha256Hex(id)])
    if (Date.parse(row.expires_at) <= Date.now()) return null
    try { return JSON.parse(decrypt(row.pending, directoryKey())) } catch { return null }
  })
}

/** `sessionId` is sessions.id (the sha256 of the cookie token). Tokens are stored encrypted. */
export const saveTokens = (sessionId, { refreshToken, idToken }, at = Date.now()) =>
  appDb.run(
    'UPDATE sessions SET refresh_token_enc = ?, id_token_enc = COALESCE(?, id_token_enc), checked_at = ?, unreachable_since = NULL WHERE id = ?',
    [refreshToken ? encrypt(refreshToken, directoryKey()) : null, idToken ? encrypt(idToken, directoryKey()) : null, iso(at), sessionId],
  )

export async function getTokens(sessionId) {
  const r = await appDb.get('SELECT refresh_token_enc, id_token_enc FROM sessions WHERE id = ?', [sessionId])
  const open = (v) => { try { return v ? decrypt(v, directoryKey()) : null } catch { return null } }
  return { refreshToken: open(r?.refresh_token_enc), idToken: open(r?.id_token_enc) }
}

/** Directory said "unreachable": remember since when, and look again in about a minute. */
export const markUnreachable = (sessionId, since, retryInMs, recheckMs) =>
  appDb.run('UPDATE sessions SET unreachable_since = ?, checked_at = ? WHERE id = ?', [iso(since), iso(Date.now() - recheckMs + retryInMs), sessionId])

/** Copy the directory's truth into the session's user row. */
export async function applyClaims(userId, claims) {
  if (!ROLES.includes(claims.role)) return false
  await appDb.run('UPDATE users SET name = ?, role = ?, disabled = 0 WHERE id = ?', [claims.name, claims.role, userId])
  return true
}

/**
 * Find or create the local user for a directory sign-in (CLIENT_GUIDE section 6). Returns the row, or null when
 * the role is unknown to this app or the username belongs to a different local row.
 */
export async function upsertFromClaims(claims) {
  if (!ROLES.includes(claims.role)) return null
  const username = String(claims.preferred_username).trim().toLowerCase()
  return appDb.transaction(async (tx) => {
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
        `INSERT INTO users (username, name, role, password_hash, must_change_password, totp_enabled, disabled, created_at, password_changed_at, directory_sub)
         VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?, ?)`,
        [username, claims.name, claims.role, SHADOW_HASH, t, t, claims.sub],
      )
      return tx.get('SELECT * FROM users WHERE id = ?', [lastInsertId])
    }
    // linked or existing: the directory is the source of truth. Never touch password_hash, totp_*, passkeys.
    await tx.run('UPDATE users SET name = ?, role = ?, username = ?, disabled = 0 WHERE id = ?', [claims.name, claims.role, clash ? u.username : username, u.id])
    return tx.get('SELECT * FROM users WHERE id = ?', [u.id])
  })
}
```

`disabled = 0` is deliberate: a teacher who passed the directory's checks is not disabled. Anyone disabled in Kawalan Kelas before cutover arrives disabled in the directory through the
import (`disabled: true`), so the directory refuses them first. On a rollback, `disabled` is whatever the last directory sign-in left (see CUTOVER.md rollback).

### `routes/oidc.js` (new)

```js
// routes/oidc.js — /api/auth/oidc/* (start, callback). Mounted in directory mode only.
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { config } from '../config.js'
import { dir } from '../lib/directory.js'
import { DirectoryError } from '../lib/directory-client.js'
import { sha256Hex } from '../lib/secrets.js'
import { clientIp, sessionTtlMs, setSessionCookie } from '../middleware/auth.js'
import { logAudit } from '../queries/audit.js'
import { createRateLimiter } from '../lib/rate-limit.js'
import * as q from '../queries/auth.js'
import * as dq from '../queries/directory.js'

const PENDING = 'kk_oidc_pending'
const COOKIE = { httpOnly: true, secure: config.cookieSecure, sameSite: 'Lax', path: '/api/auth/oidc' }
const oidc = new Hono()
const fail = (c, code) => c.redirect(`/log-masuk?error=${code}`)

// `GET /start` is unauthenticated and inserts a directory_pending row on every hit. Rate limit it per IP with the existing
// lib/rate-limit.js (createRateLimiter: check / hit, the same pattern as routes/passkeys.js) and count every hit.
// savePending also prunes expired rows and refuses past PENDING_MAX live rows (503).
const startLimiter = createRateLimiter({ limit: 20, windowMs: 15 * 60 * 1000 })

oidc.get('/start', async (c) => {
  const ipKey = `oidc-start:${clientIp(c)}`
  const lim = startLimiter.check(ipKey)
  if (lim.limited) {
    return c.json({ detail: `Terlalu banyak cubaan. Cuba lagi dalam ${Math.max(1, Math.ceil(lim.retryAfterMs / 60000))} minit.` }, 429)
  }
  startLimiter.hit(ipKey)
  try {
    const { url, pending } = await dir.start({ next: c.req.query('next') })
    setCookie(c, PENDING, await dq.savePending(pending), { ...COOKIE, maxAge: 600 })
    return c.redirect(url)
  } catch (e) {
    if (e?.capacity) return c.json({ detail: 'Sistem sibuk. Cuba lagi sebentar lagi.' }, 503)
    if (e instanceof DirectoryError) return fail(c, e.code === 'unreachable' ? 'unreachable' : 'failed')
    throw e
  }
})

oidc.get('/callback', async (c) => {
  const pending = await dq.takePending(getCookie(c, PENDING))
  deleteCookie(c, PENDING, COOKIE)
  let result
  try {
    result = await dir.callback(c.req.url, pending)
  } catch (e) {
    if (!(e instanceof DirectoryError)) throw e
    return fail(c, e.error === 'access_denied' ? 'no_access' : e.code === 'unreachable' ? 'unreachable' : 'failed')
  }
  const { claims, tokens, next } = result
  const user = await dq.upsertFromClaims(claims)
  if (!user) return fail(c, 'account_conflict')

  const old = c.get('session')
  if (old) await q.deleteSession(old.id)
  const token = await q.createSession({ userId: user.id, stage: 'full', ttlMs: sessionTtlMs(), userAgent: c.req.header('user-agent') ?? '' })
  await dq.saveTokens(sha256Hex(token), tokens)
  setSessionCookie(c, token, sessionTtlMs())
  await q.recordLogin(user.id)
  await logAudit(null, { actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, details: { method: 'directory' } })
  return c.redirect(next)
})

export default oidc
```

(`sessionTtlMs` and `setSessionCookie` are exported from `middleware/auth.js` lines 13 and 15; `sha256Hex(token)` is how `createSession` derives `sessions.id`, `queries/auth.js` line 87.)

Pending cookie: `httpOnly`, `Secure`, `SameSite=Lax`, scoped to `/api/auth/oidc` (the callback path). Only an opaque id is in it; the verifier stays in the database.

### Mode switch and route guards: `app.js`

Add the imports at the top and, right after `app.use('/api/*', loadSession)` (line 68) and **before** the first `app.route(...)` (Hono answers with the first handler that returns), put:

```js
import oidc from './routes/oidc.js'
import { directoryRecheck } from './middleware/directory.js'

app.use('/api/*', directoryRecheck)

app.get('/api/auth/mode', (c) => c.json({ mode: config.authMode, directoryUrl: config.directoryUrl }))   // public, the SPA asks before login
if (config.authMode === 'directory') {
  const gone = (c) => c.json({ detail: 'directory_mode' }, 404)
  app.route('/api/auth/oidc', oidc)
  for (const p of [
    '/api/auth/login', '/api/auth/2fa/*', '/api/auth/password', '/api/auth/passkey/*',
    '/api/security', '/api/security/*', '/api/owner/transfer',
  ]) app.all(p, gone)
  // /api/accounts: only the read-only list stays. The owner's audit page loads it (useAccounts('') in AuditPage.jsx line 61) to fill the actor filter.
  // Hono's '/api/accounts/*' also matches '/api/accounts' itself, so decide by method and exact path inside one middleware.
  app.use('/api/accounts/*', (c, next) => (c.req.method === 'GET' && c.req.path.replace(/\/+$/, '') === '/api/accounts' ? next() : gone(c)))
}
// then the existing: app.route('/api/auth/passkey', passkeyLogin) ... as today
```

Everything after it stays as it is. `/api/auth/me` and `/api/auth/logout` are not in the list, so they still work.
Do not mount `passkeyLogin` etc. conditionally: leaving the code in place keeps the tests and the rollback simple.

### `middleware/directory.js` (new): the recheck

```js
// middleware/directory.js — every DIRECTORY_RECHECK_MS ask the directory whether this session may continue.
import { config, ROLES } from '../config.js'
import { dir } from '../lib/directory.js'
import { clearSessionCookie } from './auth.js'
import * as q from '../queries/auth.js'
import * as dq from '../queries/directory.js'

export async function directoryRecheck(c, next) {
  const s = c.get('session')
  if (config.authMode !== 'directory' || !s || s.stage !== 'full') return next()
  if (s.checkedAt && Date.now() - Date.parse(s.checkedAt) < config.recheckMs) return next()

  const { refreshToken } = await dq.getTokens(s.id)             // null for sessions created before cutover -> signed_out
  const r = await dir.recheck({ refreshToken })
  const end = async () => {
    await q.deleteSession(s.id)
    clearSessionCookie(c)
    c.set('session', undefined)
    c.set('user', undefined)                                    // downstream guards answer 401 "Sesi anda telah tamat"
    return next()
  }

  if (r.status === 'signed_out') return end()
  if (r.status === 'ok') {
    if (!ROLES.includes(r.claims.role)) return end()
    await dq.saveTokens(s.id, r.tokens)                         // FIRST: the refresh token has rotated
    await dq.applyClaims(c.get('user').id, r.claims)
    c.set('user', { ...c.get('user'), role: r.claims.role, name: r.claims.name })
    return next()
  }
  // unreachable: keep the session, retry in a minute, give up after the grace period
  const since = s.unreachableSince ? Date.parse(s.unreachableSince) : Date.now()
  if (Date.now() - since > config.graceMs) return end()
  await dq.markUnreachable(s.id, since, 60_000, config.recheckMs)
  return next()
}
```

`loadSession` has to expose the two timestamps. In `middleware/auth.js`, extend the object set at line 63:

```js
c.set('session', { id: row.session_id, stage: row.stage, token, createdAt: row.session_created_at,
  checkedAt: row.checked_at, unreachableSince: row.unreachable_since })
```

and in `queries/auth.js` `getSessionWithUser` (line 100), add `s.checked_at, s.unreachable_since` to the select list before `u.*`. A session with `checked_at NULL` (every pre-cutover
session) is "due" at once, has no refresh token, and ends at its first request: this is the one-time sign-out. In `local` mode the middleware returns immediately.

After the awaited `recheck`, the stored token (just written) is the newest. Parallel requests of one session share one request inside the kit (D-KIT-1), and the app runs one instance.

### Logout: `routes/auth.js`

Replace the handler at line 72 (keep its local behaviour in `local` mode):

```js
import { config } from '../config.js'
import { dir } from '../lib/directory.js'
import * as dq from '../queries/directory.js'

auth.post('/logout', async (c) => {
  const s = c.get('session')
  let redirect = null
  if (s && config.authMode === 'directory') {
    try {
      const t = await dq.getTokens(s.id)
      redirect = (await dir.logout(t)).url                 // revokes the refresh token, then builds the end-session URL. BEFORE deleting the session
    } catch { redirect = '/' }
  }
  if (s) await q.deleteSession(s.id)
  clearSessionCookie(c)
  return c.json({ ok: true, redirect })
})
```

`dir.logout` never throws because of the directory (it returns `revoked: false` with a URL built from the issuer); the `catch` covers a local fault such as a bad key.

**Why `/api/accounts` is not blocked outright.** `frontend/src/pages/owner/AuditPage.jsx` (line 61) calls `useAccounts('')`, which is `GET /api/accounts`, to fill the "Pengguna" actor dropdown and to feed
`OwnerTools`. A blanket `app.all('/api/accounts*', gone)` would make that call 404 and break the owner's audit page. So in directory mode `GET /api/accounts` (the list, still behind `requireFull` and
`requireRole(...ADMIN_ROLES)`; it returns only id, username, name, role and status flags, no secrets) keeps working, while every other method and path under `/api/accounts`
(create, edit, reset password, reset security) answer 404 `directory_mode`. The AccountsPage UI is replaced by the redirect in section 8 step 6, so nobody reaches the write paths from the SPA.
The matching frontend change (hiding the transfer tool) is in section 8, step 7.

`GET /api/auth/me` (line 79): no change needed. The SPA learns the mode from `GET /api/auth/mode`.

### `routes/owner.js`

No code change. `POST /api/owner/transfer` is blocked by the guard in `app.js`. Ownership of Kawalan Kelas is the directory's `kawalan-kelas:pemilik` role, which cannot be moved through the
directory either (known limitation D-GAP-1, see CUTOVER.md).

## 6. Role mapping

| directory key (`claims.role`) | `users.role` | label | notes |
|---|---|---|---|
| `guru` | `guru` | Guru | rank 10 |
| `pkhem` | `pkhem` | PK HEM | rank 50, requires 2FA, manages the app |
| `ketua` | `ketua` | Ketua | rank 60, requires 2FA, manages the app |
| `pemilik` | `pemilik` | Pemilik | rank 100, protected: one holder |

The keys are identical to `ROLES` in `config.js` (line 73), so they satisfy the `CHECK (role IN (...))` on `users.role` and `ADMIN_ROLES` / `requireRole` keep working untouched.
A key outside `ROLES` is refused in `upsertFromClaims` and in `directoryRecheck`. Management in the app (who is PK HEM, who is Ketua) is done by directory admins in Pentadbiran → Pengguna, or by a group.

## 7. The `legacy_id` link

`claims.legacy_id` is the old `users.id` that the import recorded. `upsertFromClaims` links the row with that id **once**, then keys on `directory_sub`. Rows that point at users keep working
without any update: `class_records.teacher_id`, `class_records.corrected_by`, `audit_log.actor_id` (`SQLITE_DDL` and `MYSQL_DDL` in `db.js`).

Hazards: if an old row is **not** linked (a leftover set to "Abaikan", or a teacher who was never imported), a first sign-in of the same username finds the name taken and the user lands on
`/log-masuk?error=account_conflict`. Fix it by resolving the leftover with "Pautkan ke..." or "Cipta akaun baharu" (these record the legacy id), never by creating the user by hand in Pengguna.

## 8. Frontend

React 19 + react-router. Server mode is learned from `GET /api/auth/mode` (runtime, so a rollback needs no rebuild).

1. `frontend/src/api/auth.js`: add
   ```js
   export const useAuthMode = () => useQuery({ queryKey: ['auth-mode'], queryFn: () => api('/auth/mode'), staleTime: Infinity })
   ```
   and change `useLogout` (line 60) so the server's `redirect` is followed after local state is cleared:
   ```js
   onSuccess: (data) => { if (data?.redirect) window.location.assign(data.redirect) },
   ```
   (keep the existing `onSettled`).
2. `frontend/src/pages/auth/DirectoryLoginPage.jsx` (new, inside the existing `AuthLayout` from `frontend/src/pages/auth/AuthLayout.jsx`): a title, one button "Log masuk dengan Akaun Sekolah" linking to
   `/api/auth/oidc/start?next=<from>`, and the error text for `?error=`:
   | `error` | text |
   |---|---|
   | `no_access` | Anda tiada akses ke aplikasi ini. Hubungi pentadbir. |
   | `unreachable` | Pelayan akaun sekolah tidak dapat dihubungi. Cuba lagi sebentar lagi. |
   | `account_conflict` | Akaun anda tidak dapat dipautkan. Hubungi pentadbir. |
   | anything else | Log masuk gagal. Cuba lagi. |

   Auto-redirect to `/api/auth/oidc/start` only when the user was sent here from a protected page (`useLocation().state?.from`, set by `Protected` in `frontend/src/routes.jsx`) and there is no `?error=`. Opened
   directly (for example right after logging out) it shows the button, so logging out never bounces straight back into a sign-in. `next` must be a relative path starting with a single `/`.
   Footer text: "Lupa kata laluan? Minta pentadbir set semula untuk anda." Add the strings to `frontend/src/copy/ms.js` next to `login` (line 30).
3. `frontend/src/pages/auth/LoginPage.jsx`: at the top of `LoginPage()` return `<DirectoryLoginPage />` when `useAuthMode().data?.mode === 'directory'` (render the existing spinner while it loads).
   The 2FA and change-password pages are never reached (every session is `full`, `must_change_password` is 0); leave their files.
4. `frontend/src/components/layout/ProfileMenu.jsx`: in directory mode the "Keselamatan akaun" items (lines 61 and 67) become `window.location.assign(`${directoryUrl}/keselamatan`)`,
   `isPasswordOnly` (line 17) returns `false` (the directory nudges for a passkey itself), and `doLogout` (line 37) must not navigate to `/log-masuk` before the server's redirect: follow `data.redirect`.
   Add a "Laman utama" item to `${directoryUrl}/`.
5. `frontend/src/components/layout/AdminShell.jsx` (line 18): the "Akaun" item opens `${directoryUrl}/pentadbiran/pengguna` in directory mode instead of `/akaun`.
6. `frontend/src/routes.jsx`: `/keselamatan` and `/akaun` redirect to the directory in directory mode (a tiny `ExternalRedirect` component that calls `window.location.replace(url)`).
   Nothing else in the route table changes: `entryFor`, `homeFor` and `Protected` already work on `me.role`.
7. `frontend/src/pages/owner/AuditPage.jsx`: in `OwnerTools` (line 138) the second card (the "transfer" card with `KeyRound`, its button and `<TransferDialog ... />`) must not show in directory mode, because
   `POST /api/owner/transfer` answers 404 there. Read `useAuthMode().data?.mode` and render that card and the dialog only when it is not `'directory'`; leave the backup card as it is. The actor filter needs no change:
   `GET /api/accounts` stays readable (section 5, route guards).

## 9. Moving the existing accounts (the import)

Do this inside the freeze window (CUTOVER.md); the data it exports must not change between export and switch.

1. **Client and secret.** Pentadbiran → Aplikasi → Kawalan Kelas (seeded, "Belum diaktifkan"): check the redirect URI `https://kelas.umarh.my/api/auth/oidc/callback` and post-logout URI
   `https://kelas.umarh.my/`, then "Jana rahsia". Copy the secret now (it is not shown again) into `DIRECTORY_CLIENT_SECRET` in Dokploy. Press "Aktifkan" at switch time (CUTOVER.md).
2. **Import code.** Pentadbiran → Import → Aplikasi: Kawalan Kelas → "Kod import baharu". Copy the 43-character code; it is shown once, valid 60 minutes, single use.
3. **Run the export inside the app's container** (Dokploy → the app → Terminal, or `docker exec -it <container> sh`). The container already has `APP_SECRET` and the `APP_DB_*` variables:
   ```sh
   cd /app
   read -rs IMPORT_CODE && export IMPORT_CODE        # paste the code; keeps it out of the shell history
   node scripts/export-kawalan-kelas.js --out /tmp/kawalan-kelas.bundle
   unset IMPORT_CODE
   ```
   Output: `N pengguna dieksport ke /tmp/kawalan-kelas.bundle`. Variables it reads: `IMPORT_CODE` (or `--code`), `APP_SECRET` (required, base64, the same value the app runs with),
   `APP_DB_TYPE` (`sqlite` default | `mysql`), `APP_DB_PATH` (SQLite; default `database/data.db`), and for MySQL `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_USER`, `APP_DB_PASSWORD`, `APP_DB_NAME`
   (and `APP_DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` only on a private network without TLS). It refuses to overwrite an existing file. It only reads. It exports no passkeys, backup codes or sessions.
   If the script is not in the image yet, `docker cp scripts/export-kawalan-kelas.js <container>:/app/scripts/` first (it must sit in `/app` so `mysql2` resolves).
4. **Upload, preview, confirm.** Get the file out: `cat /tmp/kawalan-kelas.bundle` and paste it into "Atau tampal kandungan fail", or `docker cp <container>:/tmp/kawalan-kelas.bundle .` and choose it
   under "Fail .bundle". Press "Semak fail": the preview lists each teacher as Baharu, Dipautkan, Digabungkan or Perlu semakan. Check the counts against the number the script printed, then "Sahkan import".
   The import page shows a command line with `scripts/export-for-directory.js`; that name is out of date: use `scripts/export-kawalan-kelas.js` as above (D-IMP-1).
5. **Leftovers.** Import → "Lihat baki". Reasons: "Nama berbeza", "Nama pengguna tidak sah", "Pendua". For each: "Pautkan ke..." (an existing directory user), "Cipta akaun baharu" (keeps the imported
   password and TOTP; choose a valid username), or "Abaikan" (no directory account; that teacher cannot sign in until an admin links them). Also read the summary: "Aplikasi pengesah berubah" lists
   teachers who must be told that their authenticator now follows the other app's source.
6. **Delete the bundle** on the server (and on any machine you copied it to). It holds password hashes and TOTP secrets:
   ```sh
   rm -f /tmp/kawalan-kelas.bundle
   ```
   `/tmp` in the container is wiped at the next deploy anyway, but do not rely on that.

Then check Pentadbiran → Pengguna for the Kawalan Kelas roles: each imported teacher holds the role they had (guru/pkhem/ketua/pemilik). Linking is by username and a matching full name (trap 8);
`pkhem`, `ketua` and `pemilik` require 2FA in the directory, so teachers without an authenticator app or passkey are asked to set one up at their first sign-in.

## 10. What users see

- A page with one button, "Log masuk dengan Akaun Sekolah" (or an automatic jump to the directory when they open a protected page).
- At `auth.umarh.my`: the username and password they always used, the 6-digit code if they had 2FA, and a one-time suggestion to add a passkey (their old passkeys do not carry over).
- PK HEM, Ketua and the Pemilik without 2FA are asked to set up an authenticator app before they continue.
- Back in Kawalan Kelas as before, with the same records ("Rekod saya", reports) because of `legacy_id`.
- Everyone is signed out once at the switch. A disabled teacher is signed out within 10 minutes. Logging out of Kawalan Kelas also ends the directory session.
- "Keselamatan akaun" and "Akaun" open the directory. A teacher with no Kawalan Kelas role sees "Anda tiada akses ke aplikasi ini".

## 11. Tests to add in the app repo (`tests/`, `node --test`)

Use `tests/helpers.js` and stub `dir` (`start`, `callback`, `recheck`, `logout`) rather than a live directory.

- `tests/directory-mode.test.js` (new): local endpoints answer 404 `directory_mode` in directory mode and work in local mode; `/api/auth/mode` is public.
- callback: new sub creates a shadow row with `password_hash = '!directory'`; `legacy_id` links an unlinked row and keeps its `class_records`; a username owned by another row gives `account_conflict`; an unknown role is refused;
  `access_denied` gives `no_access`; a replayed callback (pending already used) fails.
- recheck: `ok` stores the rotated token and updates role and name; `signed_out` ends the session; `unreachable` keeps it, then ends it after `DIRECTORY_GRACE_MS`; a session without a refresh token ends at once;
  `local` mode never calls the directory.
- logout returns the end-session `redirect` and deletes the session.
- `ADMIN_ROLES` route authorisation tests (`tests/authz-matrix.test.js`) must still pass untouched.

## 12. Staging

Follow `docs/CLIENT_GUIDE.md` section 10 with a `kawalan-kelas-staging` client. Also check, on a copy of the production database: run the export script against it with the production `APP_SECRET`
and confirm the number of exported users equals `SELECT COUNT(*) FROM users`; sign in as a linked PK HEM and a guru and compare the "Rekod" counts with production.
