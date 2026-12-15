# Directory client kit

One file, `lib/directory-client.js`, copied verbatim into an app. It signs teachers in through the school directory
(OIDC authorization code + PKCE S256), re-checks access with the refresh token, and signs out. It imports nothing
from the directory repo.

The kit is JavaScript only. Both built apps, Kawalan Kelas and Laporan, are Node/Hono apps, so they copy it as it is
(`docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md`). An app not written in JS (for example the possible Kehadiran koko, which is FastAPI)
follows the protocol section of `docs/CLIENT_GUIDE.md` instead.

## Install

```sh
npm install openid-client@^6.9.1     # a real dependency of the app, not a devDependency
cp client-kit/lib/directory-client.js <app>/lib/directory-client.js
```

Node 22+. Register the app in the directory first (redirect URI and post-logout URI must match exactly).

## Environment

| Variable | Example |
| --- | --- |
| `DIRECTORY_ISSUER` | `https://auth.umarh.my` (must be https) |
| `DIRECTORY_CLIENT_ID` | `kawalan-kelas` |
| `DIRECTORY_CLIENT_SECRET` | the secret shown once when the app was registered |
| `DIRECTORY_REDIRECT_URI` | `https://kelas.umarh.my/api/auth/oidc/callback` |
| `DIRECTORY_POST_LOGOUT_URI` | `https://kelas.umarh.my/` |

`createDirectoryClient()` reads them; or pass an options object (`issuer`, `clientId`, `clientSecret`, `redirectUri`,
`postLogoutRedirectUri`). `allowInsecure: true` permits an `http://` issuer for local development only; never set it in production.

## API

All functions are on the object returned by `createDirectoryClient()`. The kit stores nothing: you keep `pending` and the tokens.

- `start({ next })` returns `{ url, pending }`. Keep `pending` on the server (see below), redirect to `url`.
  **`pending` holds the PKCE code verifier and the nonce: it must never be readable by the client.** A signed cookie is not enough (signed is not encrypted). Use a server-side session store keyed by an opaque random id (only that id goes in the cookie), or an AES-256-GCM sealed cookie. `next` is reduced to a same-origin relative path.
- `callback(currentUrl, pending)` returns `{ claims, tokens, next }`. Validates state, nonce, `iss`, the ID token and PKCE. Delete `pending` afterwards.
  Only the query of `currentUrl` is used (a full URL, a path with query, a bare search string or `URLSearchParams`): the kit rebuilds the URL from the configured `redirectUri`, so a proxy-rewritten `http://` or internal-host request URL (Traefik/Dokploy) does not break the token request's `redirect_uri`.
  `claims` = `{ sub, name, preferred_username, role, roles, legacy_id }`; `tokens` = `{ accessToken, refreshToken, idToken, expiresAt }`.
- `recheck({ refreshToken })` returns exactly one of `{ status: 'ok', claims, tokens }`, `{ status: 'signed_out' }`, `{ status: 'unreachable' }`.
- `logout({ refreshToken, idToken })` returns `{ url, revoked }`: revokes the refresh token at `/oidc/token/revocation`, then builds the end-session URL with `id_token_hint` and `post_logout_redirect_uri`. Redirect the browser to `url`.
  Logout never throws because of the directory: if revocation fails (400/401/429/5xx/network) you still get `url` with `revoked: false` and `revokeError`; if discovery is down on a cold cache the URL is built from `issuer + /oidc/session/end`.
- Errors: `DirectoryStateError`, `DirectoryNonceError`, `DirectoryAuthorizationError` (e.g. `access_denied`: no role in this app), `DirectoryUnreachableError`, `DirectoryConfigError`, all extending `DirectoryError` (stable `.code`).

## Hono example

Names marked `// app-supplied` (`createAppSession`, `saveSession`, `destroyAppSession`, `c.get('session')`, the pending store) are placeholders for
your own session code; the kit does not provide them. If the pending store is a database table, `GET /start` is unauthenticated and writes a row per hit: rate limit it per IP and cap or prune the table (`docs/CLIENT_GUIDE.md` section 4). `pending` is kept server-side under an opaque id, so the browser only ever holds the id.

```js
import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { randomBytes } from 'node:crypto'
import { createDirectoryClient, DirectoryError } from './lib/directory-client.js'

const dir = createDirectoryClient()          // reads DIRECTORY_* from the environment
const GRACE_MS = 30 * 60 * 1000              // how long an unreachable directory is tolerated
const RECHECK_MS = 10 * 60 * 1000
const app = new Hono()

// app-supplied: a server-side store for `pending`, keyed by an opaque id. Use your database or session table in
// production (a Map only works for one process); entries must expire after about 10 minutes.
const pendingStore = new Map()

app.get('/api/auth/oidc/start', async (c) => {
  const { url, pending } = await dir.start({ next: c.req.query('next') })
  const id = randomBytes(32).toString('base64url')
  pendingStore.set(id, pending)
  setTimeout(() => pendingStore.delete(id), 10 * 60 * 1000).unref()
  setCookie(c, 'oidc_pending', id, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth/oidc', maxAge: 600 })
  return c.redirect(url)
})

app.get('/api/auth/oidc/callback', async (c) => {
  const id = getCookie(c, 'oidc_pending')
  const pending = (id && pendingStore.get(id)) || null
  if (id) pendingStore.delete(id)               // single use, success or not
  deleteCookie(c, 'oidc_pending', { path: '/api/auth/oidc' })
  try {
    const { claims, tokens, next } = await dir.callback(c.req.url, pending)
    await createAppSession(c, { claims, tokens, checkedAt: Date.now() })   // app-supplied; store refreshToken + idToken server-side only
    return c.redirect(next)
  } catch (e) {
    if (e instanceof DirectoryError) return c.redirect('/log-masuk?error=' + e.code)
    throw e
  }
})

// recheck middleware: every 10 minutes
app.use('/api/*', async (c, next) => {
  const s = c.get('session')                    // app-supplied
  if (s && Date.now() - s.checkedAt > RECHECK_MS) {
    const r = await dir.recheck({ refreshToken: s.refreshToken })
    if (r.status === 'signed_out') { await destroyAppSession(c); return c.json({ detail: 'signed_out' }, 401) }
    if (r.status === 'ok') {
      // MUST store the rotated refresh token before anything else
      await saveSession(s.id, { refreshToken: r.tokens.refreshToken, idToken: r.tokens.idToken ?? s.idToken, role: r.claims.role, name: r.claims.name, checkedAt: Date.now(), unreachableSince: null })
    } else {
      // unreachable: keep the local session within the grace period, retry after 1 minute
      s.unreachableSince ??= Date.now()
      if (Date.now() - s.unreachableSince > GRACE_MS) { await destroyAppSession(c); return c.json({ detail: 'signed_out' }, 401) }
      await saveSession(s.id, { unreachableSince: s.unreachableSince, checkedAt: Date.now() - RECHECK_MS + 60_000 })
    }
  }
  return next()
})

app.post('/api/auth/logout', async (c) => {
  const s = c.get('session')
  if (!s) return c.json({ redirect: '/' })
  let redirect = '/'
  try {
    // revoke + build the end-session URL BEFORE the session (and its tokens) is destroyed
    redirect = (await dir.logout({ refreshToken: s.refreshToken, idToken: s.idToken })).url
  } catch { /* fall back to '/' */ }
  await destroyAppSession(c)
  return c.json({ redirect })
})
```

Sealed cookie alternative to the store (state in the cookie, encrypted and authenticated; `APP_COOKIE_KEY` is a 32-byte secret from the environment, base64):

```js
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
const KEY = Buffer.from(process.env.APP_COOKIE_KEY, 'base64')           // 32 bytes
const seal = (obj) => {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', KEY, iv)
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')
}
const unseal = (s) => {                                                    // throws on tampering
  const b = Buffer.from(s, 'base64url')
  const d = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'))
}
// start: setCookie(c, 'oidc_pending', seal(pending), { httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth/oidc', maxAge: 600 })
// callback: wrap unseal(getCookie(c, 'oidc_pending')) in try/catch, treat a failure as `null`
```

## Roles

`claims.role` is the user's highest-ranked role in this app (a key such as `guru`); `claims.roles` is all of them, highest first.
The directory decides: map the key to the app's own role, copy it on every `ok` recheck, and never trust a locally stored role over it.
`claims.legacy_id` is the app's old local user id (when the account was imported); use it once to link the existing row, then key on `sub`.
A teacher with no role in the app never gets a code (callback throws `DirectoryAuthorizationError` `access_denied`).

## Unreachable and the grace period

`recheck` returns `unreachable` for network failures, timeouts, 5xx (and 408/429). That is not a sign-out (a directory outage must not log
everyone out). Keep the local session, retry on the next request after about a minute, and only end the session if the outage lasts longer than your
grace period (suggested 30 minutes). Only `signed_out` (the directory said `invalid_grant`: revoked, disabled, role removed) ends it at once. Worst case for
a disabled teacher with a reachable directory: 10 minutes. Any other failure (`invalid_client`, bad config) is thrown, not hidden.

## Store the rotated refresh token

Refresh tokens rotate. After every `ok`, replace the stored refresh token with `tokens.refreshToken`. Reusing a consumed token
revokes the whole grant and the teacher is signed out everywhere. Within one process, concurrent `recheck` calls with the same token share a single request
(single-flight), so parallel requests are safe, and for 30 seconds afterwards a late caller holding the already-consumed token gets the same settled
result instead of replaying it (only `ok` and `signed_out` are remembered; `unreachable` and thrown errors are retried). **After awaiting `recheck`, re-read the session**: another request may
have stored a newer refresh token in the meantime, so use the stored one for anything you do next. Across several instances of the app, serialise per session yourself (a row lock or
`UPDATE ... WHERE refresh_token = old` compare-and-set) and re-read the session after losing the race.
The kit never logs tokens or secrets; do not log them either. Store the refresh token encrypted at rest.

## Do not

- Do not send `max_age` or `prompt=login`: SSO inside the directory is intended, and these force a second password prompt.
- Do not use `response_mode=form_post` (or fragment): the directory supports the query response mode only.
- Do not enable `allowInsecure` outside local development; the issuer must be https.
- Do not request `offline_access`; refresh tokens are issued without it.
- Do not skip the refresh-token revocation on logout (`logout()` does it for you); end-session alone leaves the refresh token valid.
- Do not accept an absolute URL as `next`; use the value `callback` returns.
