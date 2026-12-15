# Client guide: signing an app in through Direktori Guru

For any app that wants teachers to sign in at `https://auth.umarh.my` instead of keeping its own passwords.
Kawalan Kelas and Laporan have their own step-by-step guides (`docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md`); they
follow the pattern here. The kit API is `client-kit/README.md` (D-KIT-1 in `docs/DECISIONS.md`).

## 1. What the directory gives you

OpenID Connect, authorization code + PKCE (S256 only). Every app is a first-party client: no consent screen.

| thing | value |
|---|---|
| issuer | `https://auth.umarh.my` (https, no trailing slash) |
| discovery | `/.well-known/openid-configuration` |
| endpoints | `/oidc/auth`, `/oidc/token`, `/oidc/me`, `/oidc/jwks`, `/oidc/session/end`, `/oidc/token/revocation` |
| client auth | `client_secret_basic` (the kit uses it); `client_secret_post` also works (D-OIDC-15) |
| scope | `openid profile roles` (no `offline_access`; refresh tokens are issued anyway, D-OIDC-8) |
| response mode | `query` only. No `form_post`, no fragment (D-OIDC-15) |
| id_token | RS256, 10 minutes. Access token 10 minutes. Refresh token rotates, 14 days idle, 365 days absolute |
| never send | `max_age`, `prompt=login` (not honoured; they make the id_token fail validation, D-OIDC-15) |

Claims in the id_token and `/oidc/me`, computed for **your client only** (`docs/API.md` §7):

| claim | meaning |
|---|---|
| `sub` | the stable directory user id. Key your local user on this |
| `preferred_username`, `name` | username and full name. Copy them on every sign-in |
| `role` | the highest-ranked role key the user holds **in your app** (`guru`, `pkhem`, ...) |
| `roles` | every role key in your app, highest first |
| `legacy_id` | your app's old `users.id`, present only when the account was imported or linked. Use it once (section 6) |

A teacher with no role in your app never gets a code: the directory shows "Anda tiada akses ke aplikasi ini" and returns
`error=access_denied` to your callback. You never see another app's roles.

## 2. Register the app

Done by a directory admin (Pemilik or Pentadbir) in Pentadbiran → Aplikasi.

1. Kawalan Kelas (`kawalan-kelas`) and Laporan (`laporan`) are already seeded, **inactive** and without a secret (`SEED_APPS` in `db.js`).
   Any other app: "Daftar aplikasi", fill client id, home URL, redirect URIs and post-logout URIs.
2. Redirect URIs are matched **exactly** and must be `https://` (only `dev` apps may use `http://localhost`). No wildcards, no fragment.
3. Role keys must be what your app already stores, so the claim can be copied straight in. The seeded apps already match.
4. Open the app → "Jana rahsia". The secret is shown **once**. Put it in the app's environment now. Losing it means rotating it, which kills every grant of that app.
5. "Aktifkan". The button is refused (`app_no_secret`) until a secret exists.

| app | client id | redirect URI | post-logout URI | role keys |
|---|---|---|---|---|
| Kawalan Kelas | `kawalan-kelas` | `https://kelas.umarh.my/api/auth/oidc/callback` | `https://kelas.umarh.my/` | `guru`, `pkhem`, `ketua`, `pemilik` |
| Laporan | `laporan` | `https://laporan.umarh.my/api/auth/oidc/callback` | `https://laporan.umarh.my/` | `normal`, `admin`, `owner` |

## 3. Install the kit

```sh
npm i openid-client@^6.9.1            # a real dependency, Node 22+
cp client-kit/lib/directory-client.js <app>/lib/directory-client.js   # verbatim, like db-adapter.js
```

Environment (all five are required in directory mode; the kit throws `DirectoryConfigError` if one is missing):

```
DIRECTORY_ISSUER=https://auth.umarh.my
DIRECTORY_CLIENT_ID=<client id>
DIRECTORY_CLIENT_SECRET=<the secret shown once>
DIRECTORY_REDIRECT_URI=<the registered redirect URI>
DIRECTORY_POST_LOGOUT_URI=<the registered post-logout URI>
```

The two migration guides also add `AUTH_MODE` (`local` default | `directory`), `DIRECTORY_RECHECK_MS` (default 600000) and
`DIRECTORY_GRACE_MS` (default 1800000). These are app-side switches, not kit settings. `AUTH_MODE=local` means today's behaviour, so
rolling back is one env change and a redeploy.

The app container must reach `https://auth.umarh.my` itself (server to server, for discovery, token and revocation).

## 4. The four routes

Names below are the ones the two apps use; the framework style is Hono. The full, annotated example is in `client-kit/README.md`; the
real, app-specific versions are in the migration guides.

```js
const dir = createDirectoryClient()                      // reads DIRECTORY_*

app.get('/api/auth/oidc/start', async (c) => {           // 1. send the browser to the directory
  const { url, pending } = await dir.start({ next: c.req.query('next') })
  const id = await savePending(pending)                  //    pending = PKCE verifier + nonce: SERVER SIDE only
  setCookie(c, 'oidc_pending', id, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth/oidc', maxAge: 600 })
  return c.redirect(url)
})

app.get('/api/auth/oidc/callback', async (c) => {        // 2. the directory sends the browser back with ?code=
  const pending = await takePending(getCookie(c, 'oidc_pending'))   // read AND delete: single use
  const { claims, tokens, next } = await dir.callback(c.req.url, pending)
  // 3. upsert the local user from claims, create the app's own session, store tokens.refreshToken + tokens.idToken
  return c.redirect(next)
})

app.post('/api/auth/logout', async (c) => {              // 4. revoke + end the directory session too
  const { url } = await dir.logout({ refreshToken, idToken })   // BEFORE destroying the local session
  // destroy the local session, answer { redirect: url }
})
```

Rules that matter:

- **`pending` is secret.** It holds the PKCE code verifier. A signed cookie is not enough (signed is not encrypted). Keep it in your database
  (a small `directory_pending` table keyed by `sha256(opaque id)`, 10 minute expiry), or in an AES-256-GCM sealed cookie. Delete it on
  first use, success or failure.
- **Protect `GET /start`.** It is unauthenticated and, with a database-backed `pending` store, inserts a row on every hit, so a loop of requests fills the table.
  Do both: rate limit it per client IP with the app's existing limiter (Kawalan Kelas `lib/rate-limit.js` `createRateLimiter`; Laporan `middleware/rateLimit.js` `isLimited` / `recordFailure`;
  count every hit, about 20 per 15 minutes per IP) and bound the table (prune expired rows on each insert, and refuse with 503 when more than N unexpired rows exist; the migration guides use 1000).
- **`callback` takes the request URL but only uses its query.** Behind Cloudflare and Traefik the app sees `http://` and an internal host; the
  kit rebuilds the URL from `DIRECTORY_REDIRECT_URI`, so this is safe.
- **`next` is reduced to a same-origin relative path** (`/...`, never `//` or an absolute URL). Redirect to the `next` the kit returns, nothing else (trap 13).
- Failures are `DirectoryError` subclasses with a stable `.code`: `state_mismatch`, `nonce_mismatch`, `authorization_error`
  (`e.error === 'access_denied'` means no role in this app), `unreachable`, `config`. Send the browser to your login page with a short
  `?error=` code and show a Malay message; never print the exception.
- The app session cookie stays `SameSite=Lax`. The return from the directory is a top-level GET, so Lax works (trap 14).

## 5. Keep the refresh token and re-check every 10 minutes

An app session outlives the directory's decision unless you ask again. Store, **encrypted at rest**, on the app's session row:
`refresh_token_enc`, `id_token_enc` (needed for logout), `checked_at`, `unreachable_since`.

`recheck({ refreshToken })` does a refresh-token grant and returns exactly one of:

| status | meaning | what the app does |
|---|---|---|
| `ok` (+ `claims`, `tokens`) | still allowed | **store the rotated `tokens.refreshToken` first**, copy `role` and `name` from `claims`, set `checked_at = now`, clear `unreachable_since` |
| `signed_out` | `invalid_grant` or no refresh token: the user was disabled, lost every role, or was signed out | end the app session now |
| `unreachable` | network error, timeout, 5xx, 408, 429 | **keep the session** (trap 7). Retry on the next request after 1 minute |

The unreachable grace period: remember when the outage began (`unreachable_since`). If it lasts longer than 30 minutes (`DIRECTORY_GRACE_MS`), end
the session; otherwise keep serving. A directory outage must not log everyone out, and it must not give a disabled teacher unlimited
time either.

**Deliberate deviation from SPEC trap 7.** The spec says only `invalid_grant` ends a session. This guide adds a limit on top: after `DIRECTORY_GRACE_MS` of continuous unreachability the app ends the session anyway.
Reason: a teacher disabled (or stripped of their role) while the directory is down would otherwise keep access for as long as the outage lasts, since the app can never learn it. Thirty minutes is long enough
to ride out a restart or a short network fault and short enough to bound that exposure. It is configurable: set `DIRECTORY_GRACE_MS` (milliseconds, default 1800000) per app; raise it if outages
are common and the risk is acceptable, lower it for stricter control. Never use "keep forever" as the setting. Anything else (`invalid_client`, a bad secret) is thrown by the kit and surfaces as a 500; fix the configuration.

Worst case for a disabled teacher with the directory reachable: 10 minutes (trap 6). Back-channel logout is out of scope.

Refresh tokens rotate and reuse is fatal: presenting an already-consumed token revokes the whole grant. Inside one process the kit shares
one request between concurrent callers with the same token, and answers a late caller with the settled result for 30 seconds. **After
`await recheck`, use the token you stored, not the one you read before.** If the app runs more than one instance, serialise rechecks per session
yourself (`UPDATE ... WHERE refresh_token_enc = <old>` compare-and-set). Both built apps run one instance.

Sessions created before cutover have no refresh token: `recheck` returns `signed_out` for them, which is how "every existing app session ends once"
(SPEC 5.4 step 5) happens without a purge script.

## 6. Roles and `legacy_id`

- **Roles.** Map `claims.role` to the app's own role. For the two built apps the keys are identical, so the mapping is the identity plus a guard: if the
  key is not in the app's role list, refuse the sign-in (do not insert it; the apps have `CHECK` constraints on `users.role`).
  The directory is the source of truth: overwrite the local role on every sign-in and every `ok` recheck, never trust a stored one.
- **Local shadow user.** Apps keep a small `users` table so records ("made by") keep pointing at a local row. Add `users.directory_sub` (nullable, unique) and
  upsert on sign-in:
  1. a row with `directory_sub = claims.sub`: use it;
  2. else if `claims.legacy_id` is set and the row with that `id` has `directory_sub IS NULL`: **link it** (set `directory_sub`). Every old `teacher_id` /
     `reporter_id` keeps working. Link once; after that `sub` is the key;
  3. else insert a new row with `password_hash = '!directory'` (the column is NOT NULL, and `'!directory'` is not a valid hash, so local login can never succeed) and the
     directory role key (trap 11).
  Then copy `name`, `username` and `role` from the claims. If the username is already used by a *different* local row, do not guess: refuse with a clear
  "hubungi pentadbir" message and let an admin fix it in the directory (the leftovers list links by `legacy_id`).
- **Never touch** the local `password_hash`, TOTP columns or passkey tables on a directory sign-in. They are what makes rollback work.
- Do not offer local password, TOTP, passkey or account-management endpoints in directory mode: answer 404 `{ "detail": "directory_mode" }`.

## 7. Bringing existing accounts across (apps that already have users)

Passkeys cannot move (they are bound to the old host, trap 2); passwords, authenticator-app secrets and roles can. Per app, an admin does:

1. Pentadbiran → Aplikasi → the app → "Jana rahsia" (shown once), then keep it for the app's environment.
2. Pentadbiran → Import → pick the app → "Kod import baharu". The code is shown once, valid 60 minutes, single use.
3. In the app's container, run the app's export script (`client-kit/scripts/export-kawalan-kelas.js` or `client-kit/scripts/export-laporan.js`), which writes an encrypted
   `.bundle` to `/tmp`. Exact commands are in each migration guide.
4. Upload the file (or paste its contents), "Semak fail" (preview), "Sahkan import".
5. Resolve leftovers in Import → "Lihat baki": "Pautkan ke...", "Cipta akaun baharu" or "Abaikan".
6. Delete the bundle file from the server. It contains password hashes and TOTP secrets.

Linking is by username **and** matching full name (trap 8); anything else becomes a leftover and nothing is created for it. Imported accounts never
change anyone who already holds a directory role or a protected role (D-IMP-1). Format and rules: `docs/IMPORT_FORMAT.md`.

## 8. What a teacher sees

1. Opens the app, taps "Log masuk dengan Akaun Sekolah".
2. At `auth.umarh.my`: username and password (their old ones, if imported), a 6-digit code if 2FA is on, or a passkey. With a directory session already
   open (SSO), they return to the app without typing anything.
3. Back in the app, working as before. If they have no role in the app: "Anda tiada akses ke aplikasi ini".
4. Passkeys made on the old host do not carry over; after the first sign-in the directory suggests adding one. Authenticator-app entries keep working
   (except the users the import summary lists, who now use the code from the other app's source).
5. Keselamatan akaun and account management live at the directory; the app only links to it. Logging out of the app also ends the directory session.
6. A disabled teacher is signed out of the app within 10 minutes.

## 9. Not a Node app? (protocol checklist)

Use any maintained OIDC library that supports authorization code + PKCE S256 and `client_secret_basic`, or implement exactly this:

1. Discover `https://auth.umarh.my/.well-known/openid-configuration`; refuse any issuer that is not `https://auth.umarh.my`.
2. `GET /oidc/auth?client_id&redirect_uri&response_type=code&scope=openid profile roles&state&nonce&code_challenge&code_challenge_method=S256`. Keep state, nonce
   and verifier server-side. No `max_age`, no `prompt`.
3. On the callback check `state`, exchange `code` at `/oidc/token` (`grant_type=authorization_code`, `code_verifier`, HTTP Basic client auth), verify the id_token
   (RS256 via `/oidc/jwks`, `iss`, `aud`, `exp`, `nonce`).
4. Every 10 minutes `grant_type=refresh_token` with Basic auth. `400 invalid_grant` ends the session; network error, timeout, 5xx, 408 and 429 do not (grace period as above);
   store the new refresh token.
5. Logout: `POST /oidc/token/revocation` (`token=<refresh>`, `token_type_hint=refresh_token`), then send the browser to `/oidc/session/end?id_token_hint=...&post_logout_redirect_uri=...`.
   End-session alone leaves the refresh token valid (`docs/API.md` section 3).

## 10. Testing on staging

1. Register a separate client in the directory, for example `kawalan-kelas-staging`, with the staging redirect and post-logout URIs and role keys identical to the real app's
   (Pentadbiran → Aplikasi → "Daftar aplikasi", then "Tambah peranan" for each key). Give two test teachers a role in it (Pengguna → Peranan, or a group).
2. Deploy the app's staging copy (a copy of the production database is best; keep the same `APP_SECRET` so TOTP data stays readable) with `AUTH_MODE=directory` and that client's `DIRECTORY_*`.
3. Check, in this order: sign-in as a teacher with a role; a user with no role gets "Anda tiada akses"; a linked old account keeps its records (compare the record count before and after);
   role change in the directory shows up after `DIRECTORY_RECHECK_MS` (set it to 30000 on staging); disabling the user ends the session at the next recheck; logout lands on the app's
   home and a second sign-in asks for the password again; `AUTH_MODE=local` and a redeploy bring local login back untouched.
4. The unreachable path cannot be exercised against the live directory. Cover it in the app's tests by stubbing `dir.recheck` to return `{ status: 'unreachable' }`: the session must survive
   until `DIRECTORY_GRACE_MS`, and end after it.
5. Never point staging at the production client, and never use the production secret on staging.

## 11. Do not

- Do not log tokens, the client secret, the import code or bundle contents.
- Do not put `pending`, refresh tokens or id tokens in a cookie the browser can read.
- Do not use `form_post`, `max_age`, `prompt=login` or `allowInsecure` outside local development.
- Do not accept an absolute URL as `next`.
- Do not treat a network error or a 5xx as "signed out".
- Do not delete the local password, TOTP or passkey code until the rollback window has closed (CUTOVER.md, post-cutover cleanup).
