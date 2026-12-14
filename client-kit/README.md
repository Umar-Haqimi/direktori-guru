# Directory client kit

One file, `lib/directory-client.js`, copied verbatim into an app. It signs teachers in through the school directory
(OIDC authorization code + PKCE S256), re-checks access with the refresh token, and signs out. It imports nothing
from the directory repo.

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

(In the shorthand of the brief: ISSUER, CLIENT_ID, CLIENT_SECRET, REDIRECT_URI, POST_LOGOUT_REDIRECT_URI.)
`createDirectoryClient()` reads them; or pass an options object (`issuer`, `clientId`, `clientSecret`, `redirectUri`,
`postLogoutRedirectUri`). `allowInsecure: true` permits an `http://` issuer for local development only; never set it in production.

## API

All functions are on the object returned by `createDirectoryClient()`. The kit stores nothing: you keep `pending` and the tokens.

- `start({ next })` returns `{ url, pending }`. Put `pending` in a short-lived signed cookie (or server session), redirect to `url`. `next` is reduced to a same-origin relative path.
- `callback(currentUrl, pending)` returns `{ claims, tokens, next }`. Validates state, nonce, `iss`, the ID token and PKCE. Delete `pending` afterwards.
  `claims` = `{ sub, name, preferred_username, role, roles, legacy_id }`; `tokens` = `{ accessToken, refreshToken, idToken, expiresAt }`.
- `recheck({ refreshToken })` returns exactly one of `{ status: 'ok', claims, tokens }`, `{ status: 'signed_out' }`, `{ status: 'unreachable' }`.
- `logout({ refreshToken, idToken })` returns `{ url, revoked }`: revokes the refresh token at `/oidc/token/revocation`, then builds the end-session URL with `id_token_hint` and `post_logout_redirect_uri`. Redirect the browser to `url`.
- Errors: `DirectoryStateError`, `DirectoryNonceError`, `DirectoryAuthorizationError` (e.g. `access_denied`: no role in this app), `DirectoryUnreachableError`, `DirectoryConfigError`, all extending `DirectoryError` (stable `.code`).

## Hono example

```js
import { Hono } from 'hono'
import { getSignedCookie, setSignedCookie, deleteCookie } from 'hono/cookie'
import { createDirectoryClient, DirectoryError } from './lib/directory-client.js'

const dir = createDirectoryClient()          // reads DIRECTORY_* from the environment
const GRACE_MS = 30 * 60 * 1000              // how long an unreachable directory is tolerated
const RECHECK_MS = 10 * 60 * 1000
const app = new Hono()

app.get('/api/auth/oidc/start', async (c) => {
  const { url, pending } = await dir.start({ next: c.req.query('next') })
  await setSignedCookie(c, 'oidc_pending', JSON.stringify(pending), SECRET, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth/oidc', maxAge: 600 })
  return c.redirect(url)
})

app.get('/api/auth/oidc/callback', async (c) => {
  const pending = JSON.parse((await getSignedCookie(c, SECRET, 'oidc_pending')) || 'null')
  deleteCookie(c, 'oidc_pending', { path: '/api/auth/oidc' })
  try {
    const { claims, tokens, next } = await dir.callback(c.req.url, pending)
    await createAppSession(c, { claims, tokens, checkedAt: Date.now() })   // store refreshToken + idToken server-side only
    return c.redirect(next)
  } catch (e) {
    if (e instanceof DirectoryError) return c.redirect('/log-masuk?error=' + e.code)
    throw e
  }
})

// recheck middleware: every 10 minutes
app.use('/api/*', async (c, next) => {
  const s = c.get('session')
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
  await destroyAppSession(c)
  if (!s) return c.json({ redirect: '/' })
  const { url } = await dir.logout({ refreshToken: s.refreshToken, idToken: s.idToken })
  return c.json({ redirect: url })
})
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
(single-flight), so parallel requests are safe. Across several instances of the app, serialise per session yourself (a row lock or
`UPDATE ... WHERE refresh_token = old` compare-and-set) and re-read the session after losing the race.
The kit never logs tokens or secrets; do not log them either. Store the refresh token encrypted at rest.

## Do not

- Do not send `max_age` or `prompt=login`: SSO inside the directory is intended, and these force a second password prompt.
- Do not use `response_mode=form_post` (or fragment): the directory supports the query response mode only.
- Do not enable `allowInsecure` outside local development; the issuer must be https.
- Do not request `offline_access`; refresh tokens are issued without it.
- Do not skip the refresh-token revocation on logout (`logout()` does it for you); end-session alone leaves the refresh token valid.
- Do not accept an absolute URL as `next`; use the value `callback` returns.
