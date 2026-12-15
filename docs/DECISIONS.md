# Decisions

Upstream (library source, the two apps' code) wins over SPEC.md; every discrepancy is recorded here.
M0 research ran on 14 Dec 2026 against: oidc-provider 9.16.1, openid-client 6.9.1, @simplewebauthn/server +
browser 14.2.0, otplib 13.6.0, csv-parse 7.0.3, hono 5.0.3, @hono/node-server 2.1.12, Node 26.15.0;
`better-asrama/kawalan-kelas@12c8883`, `better-asrama/laporan@e02cd2d`.

## Environment

- **D-ENV-1** The container shipped Node 22, which has no `crypto.argon2` (needs ≥ 24.7). Node 26.15.0 was installed
  at `/opt/node26` and `/opt/node22` was pointed at it. `.nvmrc` = 26, `engines.node >= 24.7` (same as both apps).
- **D-ENV-2** Build `npm run build`; tests `npm test` = `node --test --test-concurrency=1 'tests/**/*.test.js'` then
  `vitest run` in `frontend/` (Laporan's frontend test setup: vitest 5, jsdom, Testing Library).

## Upstream apps (re-checked in M0)

- **D-APP-1** Laporan `main` is now `e02cd2d`; since the spec's `987ee9d` only a frontend logout fix changed
  (`frontend/src/api/auth.js:50-58`). No server auth change.
- **D-APP-2** Laporan's name column is `users.full_name` (`db.js:38`), not `name`. It has **no disabled flag** and
  hard-deletes accounts (`routes/accounts.js:384-390`); exports send `disabled:false`. Single owner is a partial unique
  index on SQLite only (`db.js:50`), code-enforced on MySQL.
- **D-APP-3** Laporan TOTP at rest: key = `Buffer.from(APP_SECRET_KEY,'base64')`, exactly 32 bytes, **no KDF**;
  `v1:<iv>:<tag>:<ct>` colon-separated base64url, AES-256-GCM, 12-byte IV, no AAD (`auth/totp.js:109-141`).
- **D-APP-4** Kawalan Kelas TOTP at rest: key = HKDF-SHA256(ikm = base64-decoded `APP_SECRET`, salt = empty,
  info = `kk-totp-v1`, 32) (`lib/secrets.js:5`, `lib/keys.js:7`); `v1.<iv>.<tag>.<ct>` **dot**-separated base64url,
  AES-256-GCM, no AAD (`lib/secrets.js:10-24`).
- **D-APP-5** Both apps' PHC strings use **standard** base64 (`+`/`/`), unpadded, `v=19` only (KK `lib/passwords.js:21`,
  Laporan `auth/passwords.js:32-51`). KK m=19456,t=2,p=1; Laporan m=65536,t=3,p=1, tag 32 bytes.
- **D-APP-6** Neither app has `TRUST_PROXY` + `CLIENT_IP_HEADER` together: Kawalan Kelas uses only `CLIENT_IP_HEADER`
  (first value; `middleware/auth.js:27-38`); Laporan uses only `TRUST_PROXY` (rightmost `X-Forwarded-For`;
  `lib/client-ip.js`). Neither reads the scheme from the proxy: origins and `Secure` come from env. The directory
  follows Kawalan Kelas: `CLIENT_IP_HEADER=cf-connecting-ip` in production; ORIGIN/ISSUER from env.
- **D-APP-7** Kawalan Kelas sessions have stages `password_ok|full` only; forced password change is a user flag;
  no temp-password expiry. The directory adds `needs_password_change`, `needs_totp_setup` and the 7-day expiry (F5).
- **D-APP-8** Kawalan Kelas `frontend/src/index.css` is light-only. The directory copies the light values verbatim and
  adds a `.dark` block from shadcn's neutral dark palette (SPEC §4 asks for both). Copy lives in
  `frontend/src/copy/<area>.js` (KK uses one `copy/ms.js`; split per lane to avoid ownership overlap).
- **D-APP-9** Kawalan Kelas per-IP login limit is 5; the directory uses SPEC F6 (20 per IP, 5 per username).
- **D-APP-10** Backup codes in both apps are HMACs keyed per app and local user id (KK `kk-backup-v1`; Laporan
  `APP_SECRET_KEY` over `"<userId>:<CODE>"`): not portable, matching the spec (not exported).
- **D-APP-11** Laporan also stores `report_idempotency.user_id` (no FK); both apps keep the integer `users.id` as the
  local key, so the migration needs no FK rewrites (shadow row by `directory_sub`).

## Database

- **D-DB-1** MySQL 8 reserves `GROUPS`, `RANK` and `KEY`. Renamed: table `groups` → `teacher_groups`, columns
  `app_roles.key` → `role_key`, `app_roles.rank` → `role_rank`. API JSON still uses `key`/`rank`.
- **D-DB-2** Added to SPEC §2.1: `users.passkey_nudge_at` (one-time banner dismissed), `apps.dev` (trap 12 localhost
  redirect allowed), `apps.secret_salt` (D-OIDC-6), `apps.is_directory`, table `import_codes`,
  `import_leftovers.payload_enc` (credentials kept encrypted with `config.keys.leftovers` so "Cipta akaun baharu" can
  keep the imported hash/TOTP), `UNIQUE(app_id, file_sha256)` on `imports` (re-import refused).
- **D-DB-3** `kawalan-kelas` and `laporan` are seeded **inactive** with their real redirect URIs and role lists but no
  secret; the admin generates the secret and activates at cutover step 2. `direktori` is seeded active, `is_directory=1`,
  and is never an OIDC client.
- **D-DB-4** "At most one holder of a protected role per app" and "protected roles can't be group-mapped" are enforced
  in code inside the granting transaction (no portable partial unique index).

## Security

- **D-SEC-1** New password hashes use m=65536, t=3, p=1 (Laporan's, the stronger of the two): the directory guards
  every app. Imported hashes verify with their own parameters and are rehashed on the next sign-in (trap 10).
- **D-SEC-2** All keys derive from `APP_SECRET` with HKDF-SHA256 (empty salt) and distinct info strings
  (`config.js`): `direktori-totp-v1`, `-signing-keys-v1`, `-backup-v1`, `-oidc-cookies-v1`, `-client-secret-v1`,
  `-leftover-v1`.
- **D-SEC-3** Rate limiting is in-memory (Kawalan Kelas `lib/rate-limit.js` port): one Node process; counters reset on
  restart. The `rate_limits` table first sketched in db.js was dropped.
- **D-SEC-4** CSRF has two layers, as in Kawalan Kelas: `hono/csrf` plus an Origin/`Sec-Fetch-Site` check on every
  non-GET, because `hono/csrf` skips `application/json`.
- **D-SEC-5** Errors are `{ detail, code }`; `detail` is Malay, `code` stable (`lib/errors.js`). `writeAudit` drops
  keys that look secret (`queries/audit.js`).

## Libraries

- **D-LIB-1** otplib 13 is functional: `generateSecret`, `generateURI`, `verify({ secret, token, epoch (seconds),
  epochTolerance: 30, afterTimeStep })` → `{ valid, timeStep }`; it **throws** on malformed tokens (wrap; pre-check
  `^\d{6}$`). It rejects secrets under 16 bytes (`SecretTooShortError`) — the spec's `JBSWY3DPEHPK3PXP` is used only
  for the encryption vectors; code vectors use the RFC 20-byte secret. `epoch` is in **seconds** (a researcher's ms
  mistake produced a bogus vector; corrected value at t=1700000000 is `921300`).
- **D-LIB-2** openid-client 6.9.1: `discovery(new URL(issuer), clientId, metadata, ClientSecretBasic(secret),
  { execute: [allowInsecureRequests] })` for http tests; `authorizationCodeGrant(cfg, currentUrl, { pkceCodeVerifier,
  expectedState, expectedNonce })` — `currentUrl` must be rebuilt from the public origin behind the proxy.
  Only a 4xx JSON error becomes `ResponseBodyError` (`.error`); 5xx → `ClientError OAUTH_RESPONSE_IS_NOT_CONFORM`,
  timeout → `ClientError OAUTH_TIMEOUT`, network → `TypeError`. Classifier: **only** `ResponseBodyError` with
  `invalid_grant` → `signed_out`; everything else (incl. `invalid_client`, logged loudly) → `unreachable` (traps 6–7).
  Never call `discovery` at module load: cache lazily with a 30 s backoff.
- **D-LIB-3** @simplewebauthn/server 14.2.0 (same as both apps): `userID` must be a `Uint8Array`; verify functions throw
  on failure; discoverable login omits `allowCredentials`; look the credential up by `response.id`, cross-check
  `userHandle`. Browser: `startAuthentication({ optionsJSON })`; user cancel = `err.name === 'NotAllowedError'`.
- **D-LIB-4** csv-parse 7.0.3: `import { parse } from 'csv-parse/sync'`; `bom: true`; **do not** use
  `delimiter: [',', ';']` (it splits "Ali bin Abu, Cikgu" mid-field) — sniff the delimiter from the header line;
  `skip_empty_lines: true`; `info: true` for per-row line numbers.
- **D-LIB-5** qrcode: `await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 240 })`.

## OIDC (oidc-provider 9.16.1)

Verdict (M0): no stop condition. 9.16.1 is ESM-only, runs on Node 26 without warnings (runtime LTS check
`lib/index.js:7-11`), supports per-client claims, and can be forced through our interaction on every request.
Proof: `docs/spikes/oidc/{server,run}.mjs` + `output.txt` (openid-client as a fake app through the real dispatcher:
discovery → PKCE code → token → userinfo → refresh → role removed → revoke → SSO with a live provider session →
no-role `access_denied` → logout → revocation; `ALL OK`). Paths below are inside `node_modules/oidc-provider`.

- **D-OIDC-1 Routes.** `routes: { authorization: '/oidc/auth', token: '/oidc/token', userinfo: '/oidc/me',
  jwks: '/oidc/jwks', end_session: '/oidc/session/end', revocation: '/oidc/token/revocation',
  introspection: '/oidc/token/introspection', registration: '/oidc/reg', pushed_authorization_request: '/oidc/request' }`
  (`lib/helpers/defaults.js:3164-3179`). Discovery stays at `/.well-known/openid-configuration`
  (`lib/helpers/initialize_app.js:180-186`). Disable `pushedAuthorizationRequests`, `dPoP`, `devInteractions`
  (`defaults.js:1873, 1164, 1154`). `responseTypes: ['code']`.
- **D-OIDC-2 Prompt policy (trap 5).** The default login prompt skips the interaction when the provider session has an
  account (`interaction_policy/prompts/login.js:23-30`). We clear all login checks and add one that requests login
  unless this request is the resume right after our result: `policy.get('login').checks.clear();
  checks.add(new Check('directory_session', '…', (ctx) => !ctx.oidc.result?.login || !ctx.oidc.account))`
  (`ctx.oidc.result` is set only in `actions/authorization/resume.js:108`). So **every** `/oidc/auth` reaches our
  interaction, and SSO is decided by our `sessions` row. Side effect: `prompt=none` always → `login_required`.
- **D-OIDC-3 Interaction URL and cookie (SPEC change).** The `_interaction` cookie is path-scoped to
  `interactions.url` (`actions/authorization/interactions.js:141-149`). `interactions.url` = `/api/interaction/<uid>`;
  Hono's `GET /api/interaction/:uid` 303s to `/log-masuk?uid=`; the SPA calls `/details`, `/finish`, `/abort` under that
  path. Finishing needs the cookie (`interactionDetails` throws `SessionNotFound` without it, `lib/provider.js:442-450`),
  which blocks "send a victim my uid" code theft. Use `interactionResult(req, res, result,
  { mergeWithLastSubmission: false })` (returns `returnTo`, `provider.js:225-237`) with `req/res` =
  `c.env.incoming/outgoing`.
- **D-OIDC-4 Auto-grant (no consent).** In `/finish`: reuse `details.grantId` if its accountId matches, else
  `new provider.Grant({ accountId, clientId })`; `addOIDCScope` the requested scopes intersected with
  `openid profile offline_access roles`; `grantId = await grant.save()`; result
  `{ login: { accountId: sub, amr, ts: epoch(sessions.created_at), remember: false }, consent: { grantId } }`.
  No role → result `{ error: 'access_denied', error_description }` is **not** used for the UI path: the SPA shows
  Tiada akses; `/abort` sends `access_denied` to the app.
- **D-OIDC-5 findAccount + claims (trap 1).** `findAccount(ctx, sub, token)`; the requesting client is
  `ctx.oidc.client?.clientId ?? token?.clientId` at every call site (authorization, token `shared/client_auth.js:215`,
  userinfo `shared/access_token.js:59-64`). It returns `undefined` when the user is missing, disabled, or has no role in
  that client (via `lib/roles.js`) → `invalid_grant` at token/refresh (`helpers/grant_common.js:29-37`), `invalid_token`
  at `/oidc/me`. `claims: { openid: ['sub','amr'], profile: ['name','preferred_username'],
  roles: ['role','roles','legacy_id'] }` (object keys become scopes, `configuration.js:535-547`).
  **`conformIdTokenClaims: false`** or role claims never reach the id_token (`grant_common.js:171-175`). `amr` comes
  from the login result into codes/refresh tokens; for `/oidc/me`, `extraTokenClaims` copies it into the access token.
- **D-OIDC-6 Client secrets.** The provider compares plaintext (`models/client.js:540-542`). The adapter's `Client`
  `find` returns `client_secret: secret_hash` and we override
  `provider.Client.prototype.compareClientSecret = (actual) => timingSafeEqual(sha256(actual), this.clientSecret)`.
  Safe because HS256 / `client_secret_jwt` are disabled (`configuration.js:640, 665-669`); lock it with a test.
  `clientAuthMethods: ['client_secret_basic','client_secret_post']`; the provider enforces the **registered** method
  (`shared/client_auth.js:226-228`); clients default to `client_secret_basic`, so the client kit passes
  `ClientSecretBasic(secret)` explicitly (openid-client defaults to post).
- **D-OIDC-7 Clients from the DB.** Model `Client` is read through `adapter.find(client_id)` (not the static
  `clients` array, consumed once, `provider.js:164-165`): inactive app or `is_directory` → `undefined` →
  `invalid_client`. Built clients are LRU-cached by a hash of their properties (`client.js:569-611`), so admin edits
  apply on the next request. Metadata: `redirect_uris`, `post_logout_redirect_uris`, `grant_types:
  ['authorization_code','refresh_token']`, `response_types: ['code']`, `token_endpoint_auth_method`,
  `id_token_signed_response_alg: 'RS256'`. **v9 accepts `http://` redirect URIs for web clients**
  (`helpers/client_schema.js:651-666`) and matching is exact string, so trap 12 is enforced in the admin API.
- **D-OIDC-8 Tokens.** `pkce: { required: () => true }` (only S256 exists in v9: `sender_constraints.js:20-35`,
  `discovery.js:15`). `offline_access` is stripped without `prompt=consent` (`authorization/scopes.js:33-41`), so
  `issueRefreshToken: (ctx, client) => client.grantTypeAllowed('refresh_token')` and `expiresWithSession: () => false`.
  `rotateRefreshToken: true`. `ttl: { AuthorizationCode: 60, IdToken: 600, AccessToken: 600, RefreshToken: 1209600,
  Grant: 31536000, Session: 1209600, Interaction: 3600 }`. Rotation gives the 14-day idle window
  (`grants/refresh_token.js:132-171`); Grant ttl is an absolute cap (365 days). Reusing a consumed refresh token revokes
  the grant (`refresh_token.js:101-107`). `features.revocation: { enabled: true, allowedPolicy: (ctx, client, token)
  => token.clientId === client.clientId }`. `clientBasedCORS: () => false` (apps call server-side).
- **D-OIDC-9 Mounting + proxy (traps 4, 15).** `provider.callback()` is Koa's `(req, res)` handler. The provider reads
  the raw stream (`shared/selective_body.js:55-64`) so Hono must never touch `/oidc/*`. `provider.proxy = true`
  trusts X-Forwarded-Host/Proto/For (Koa `request.js`); every printed URL comes from `ctx.href`
  (`helpers/oidc_context.js:76-84`), so `server.js` **overwrites** `x-forwarded-host` and `x-forwarded-proto` from
  `ISSUER` (spike: 0 `http://` with https, 6 without).
- **D-OIDC-10 Logout.** `features.rpInitiatedLogout: { enabled: true, logoutSource, postLogoutSuccessSource }`.
  `logoutSource` is our Malay page auto-submitting `logout=yes` (served by the provider, not Hono: give it its own
  CSP with a nonce or a `<noscript>` button). A `provider.use()` post-middleware keyed on route `end_session`
  (status 200 — not `end_session_confirm`, which the account-switch path also uses, `resume.js:49-71`) deletes the
  directory session. Offline grants survive RP-initiated logout (`persistsLogout`,
  `helpers/process_response_types.js:52-57`): the client kit revokes its refresh token first.
- **D-OIDC-11 Adapter.** `upsert(id, payload, expiresIn)`, `find`, `findByUid` (Session), `findByUserCode`
  (DeviceCode, unused), `consume` (later `find` returns `consumed: <epoch s>`), `destroy`, `revokeByGrantId` (per model:
  `DELETE … WHERE model=? AND grant_id=?`). Index fields: `grantId` (AccessToken, AuthorizationCode, RefreshToken,
  Interaction), `uid` (Session), `accountId` (Grant, Session, tokens) → `oidc_store.account_id` (added).
- **D-OIDC-12 Revoke a user (F20).** Grant ids from `oidc_store WHERE model='Grant' AND account_id=sub`;
  `revokeByGrantId` on AccessToken/RefreshToken/AuthorizationCode + destroy the Grant; delete the user's provider
  Session rows and directory `sessions`. Next refresh → `invalid_grant` (spike). `findAccount` returning undefined for
  disabled users is the second layer.
- **D-OIDC-13 Keys.** `jwks: { keys: [private RS256 JWK] }` generated on first boot, stored in `signing_keys.jwk_enc`
  (AES-GCM, `config.keys.signingKeys`); `cookies.keys = config.keys.oidcCookies`. Rotation (N4) = rebuild the
  Provider with the new key first and retired keys after.
- **D-OIDC-14 Errors.** `renderError` renders a small Malay page (provider HTML, not Hono).

## Vectors

See `docs/VECTORS.md`.

### D-API-1 — Import history `importedBy` pinned (W1, from T7)
`GET /api/admin/imports` items: `importedBy: { id, name } | null` (null if the importing user was deleted), same shape as `Leftover.resolvedBy`. `summary` is the same `ImportSummary` returned by the import POST.

### D-SEC-6 — Equal timing vs imported hashes (W2, from T8 review)
Equal-timing (F1) holds for hashes with the directory's own argon2 parameters. An imported Kawalan Kelas hash (m=19456) verifies faster than `dummyVerify` (m=65536) until that user's first sign-in rehashes it (trap 10), which leaks existence of not-yet-migrated imported users to a timing attacker. Accepted: the window closes per user on first login, usernames are not secret inside the school, and rate limits still apply.

### D-SEC-7 — Login rate limits are concurrency-safe (W2, from T8 review)
Check-and-reserve of a login attempt is one synchronous step (no `await` between lock check and reservation): in-flight attempts count against the per-username and per-IP limits, so parallel requests cannot exceed the limit before failures are recorded. Passkey options are capped per IP.

### D-AUD-1 — Passkey sign-in audit rows (W2, from T8 review)
A successful passkey sign-in writes `login.passkey` (method) AND `login.success` (reached `full`). Counting sign-ins = count `login.success` only.

### D-API-2 — App admin error codes (W3, from T12)
Added to ERRORS/API.md: `directory_app_readonly` 403, `role_key_taken` 409, `role_in_use` 409. Editing/deleting a protected app role returns `protected_role` with status 409 (API.md §6.3 said 409 for delete). Role key `^[a-z0-9_-]{2,40}$`, rank 0–100. A new app is created active with its secret. GET /api/admin/apps is admin-area (managers see their managed apps); all app mutations are dir-admin only. PATCH validates the merged app (turning `dev` off with localhost URIs left → 422).

### D-OPS-1 — Owner scripts (W3, from T12)
`create-owner --username --name [--staff-no]` refuses if any `direktori:pemilik` exists. `reset-owner [--username]` (required when several owners) sets a 7-day temp password with must-change, clears TOTP, backup codes and passkeys, ends sessions, calls revokeUser, audits `owner.reset`, and re-enables the owner if disabled (break-glass must restore access). Both export `main(args, {db, out})`.

### D-API-3 — Keselamatan codes and rules (W3, from T9)
Added `totp_off` 409 (backup codes while TOTP off) and `totp_already_on` 409 (TOTP setup while on). TOTP disable is refused (`totp_required_by_role`) only when a role requires 2FA AND the user has no passkey (SPEC F11). Password re-checks on /api/me (change, TOTP disable, backup regen) share the per-username login limiter: a stolen session can't brute-force the password, at the cost of possibly locking the owner's sign-in for 15 min — accepted. Passkey-nudge dismiss is not audited.

### D-SEC-8 — Protected-role holders are shielded from non-owner admins (W3, from T11)
A directory `pentadbir` who is not `pemilik` gets 403 `protected_role` when disabling, enabling, resetting the password/2FA of, or editing the profile of any account that holds a protected role. Otherwise a pentadbir could reset the owner's password and take the account over. Refusal order: disable → `self_lockout`, then `last_owner`; removing a directory role → `last_owner`, then `self_lockout`. The last-owner check counts ACTIVE owners only. Admin reset-password also calls `revokeUser`; reset-2fa also removes passkeys (API §6.1). Group changes (delete, role mapping, own membership) that would leave the acting admin without directory admin are refused 409 `self_lockout` and rolled back. Group codes `name_taken` 409, `invalid_name` 422 and `invalid_role` 422 were added to ERRORS. CSV: header needs `nama` and `nama_pengguna`; at most 500 rows; a username taken between preview and import moves that row to `skipped`.

### D-GAP-1 — Owner transfer is not possible through the API (known limitation)
Two rules together block it: "at most one holder of a protected role" (D-DB-4) and `last_owner`. The current owner can't grant pemilik to someone else (`protected_taken`), and can't drop their own pemilik first (`last_owner`). The spec does not mention transfer. Deferred: to be raised with the user. A future `POST /api/admin/owner/transfer` (owner only, re-auth, atomic swap) would close the gap.

### D-DB-5 — MySQL check-then-write atomicity (W3, from T11 review)
On SQLite every transaction runs under `BEGIN IMMEDIATE` through the adapter queue, so the last-owner, protected-taken and username checks are serialised (race-tested). On MySQL those reads take no `FOR UPDATE`. That risk is accepted: at most one `pemilik` holder can exist through the API, only the owner grants protected roles, and unique indexes still back usernames and role holders (unique violations map to 409/skip). Revisit if MySQL becomes the production backend. The same applies to the import shield and plan reads, which are non-locking snapshot reads on MySQL REPEATABLE READ. A role grant committed in the same millisecond window can be missed; `SELECT … FOR UPDATE` on the target user row would close it (T13 review).

### D-OIDC-15 — Corrections from the T10 review (W3)
- **Corrects D-OIDC-6:** the provider does NOT enforce the registered auth method. `shared/client_auth.js:113-115,152` accepts `client_secret_basic` or `client_secret_post` for any client, and `:224` only checks that the registered method is in that list. We accept this: it is the same secret over TLS, and SPEC §6 allows both. The client kit still uses basic.
- **Adds to D-OIDC-2:** `prompt=login` and `max_age` are not honoured. `auth_time` is the directory session's `created_at`, so an app that sends `max_age` shorter than the session's age gets an id_token that openid-client rejects. The client kit must not send `max_age`/`prompt=login`. To force re-authentication, an app sends the user to `/log-keluar` first.
- **Response modes:** `query` only (`response_modes: ['query']` in client metadata, trap 14). Discovery still advertises `form_post`/`fragment` (v9 has no provider-level switch); clients are refused them — accepted, cosmetic.
- **Logout hook:** the directory session is deleted only on a genuine RP-initiated `end_session_confirm`. It is NOT deleted on the resume auto-post that oidc-provider sends on an account switch. A top-level cross-site GET to `/oidc/session/end` can still end the directory session when no provider session exists, because the provider auto-posts `logout=yes`. We accept this; the worst case is being signed out.
- **Known frontend follow-ups (owned by merged T4 / frozen client.js):** (a) a 401 from `/finish` makes the global handler navigate to `/log-masuk` without `?uid`, so the user has to restart sign-in from the app; (b) `/tiada-akses` never calls `/abort`, so the app never receives `access_denied`.

### D-APP-12 — Session expiry keeps the OIDC interaction (W3 gate, orchestrator)
The global 401 handler in `App.jsx` now carries `?uid=` through to `/log-masuk`, so an expiry in the middle of an app sign-in no longer loses the interaction (D-OIDC-15 follow-up a).

### D-KIT-1 — Client kit API shape (W4, from T14)
`client-kit/lib/directory-client.js` does not keep per-user state and works with any framework. That replaces the `start(c)/callback(c)/logoutUrl()` sketch in SPEC §5.4.
- `createDirectoryClient(opts | configFromEnv())`
- `start({next})` → `{url, pending}`. The app keeps `pending` in its own session.
- `callback(url, pending)` → `{claims, tokens, next}`
- `recheck({refreshToken})` → `{status: 'ok'|'signed_out'|'unreachable', ...}`. The app must store the rotated refresh token.
- `logout({refreshToken, idToken})` is async: it revokes, then returns `{url, revoked}`.

Env vars are `DIRECTORY_ISSUER`, `DIRECTORY_CLIENT_ID` and the like, as in SPEC. The default scope is `openid profile roles` (no offline_access, D-OIDC-8). Classification:
- `signed_out` comes only from `invalid_grant` or a missing refresh token.
- `unreachable` covers network errors, timeouts, 5xx, 408 and 429.
- Anything else throws.

Single-flight works per refresh token inside one process. If an app runs more than one instance, it must serialise rechecks per session itself. T15's guides document this shape.

### D-IMP-1 — Import contract changes (W4, from the T13 review)
- **Check order.** The import code is validated before the file is parsed (IMPORT_FORMAT §4 updated). `bundle_already_imported` can't be reached through the normal flow, because the code is consumed first; the UNIQUE(app_id, file_sha256) insert is the backstop.
- **Row validation.** Bundle rows are validated beyond the Zod schema, as listed in IMPORT_FORMAT §4 step 4: bounded argon2 parameters, valid dates that are not in the future, and length and count caps. The reason is that a crafted PHC with m=4 GiB would make a single unauthenticated sign-in allocate 4 GiB.
- **Account origin.** New column `users.origin` ('directory' | 'import', default 'directory'). Accounts created by an import, or by a leftover "Cipta akaun baharu", get `origin='import'`.
  - **Merged** means the matched account has `origin='import'`.
  - Accounts created in the directory are only ever **linked**. Their credentials are never touched by an import (API §6.5).
- **Credential shield.** An import, or a leftover link, never changes the credentials of anyone who holds any `direktori` role or any protected role, whoever the importer is. It still links the account and grants the app role.
- **Legacy-id match.** Matching by legacy id also requires an equal username or `namesMatch`. Otherwise the row becomes a leftover with `name_mismatch`.
- **Temporary passwords.** Imported temp passwords (`must_change_password`) get `temp_password_expires_at = now + TEMP_PASSWORD_DAYS`.
- **Audit.** Imported or created accounts write `user.created {via:'import', clientId}`. Credential replacement writes `user.updated {via:'import', clientId, replaced: ['password'|'totp']}` (keys named `password`/`totp` would be dropped by the audit scrubber) and calls `revokeUser`. All of this is written in the transaction.
- **No slip on "Cipta akaun baharu".** It returns `{leftover, user}` and no slip, because the account keeps its imported credentials.
- **Leftover resolution.** Stored as `linked:<id>`, `created:<id>` or `ignored`. `payload_enc` is cleared when a leftover is resolved.
- **Export scripts.** There is one per app: `client-kit/scripts/export-kawalan-kelas.js` and `client-kit/scripts/export-laporan.js`, used as `IMPORT_CODE=… node <script> [--out /tmp/<client>.bundle]`. They replace `export-for-directory.js` from SPEC §2.1, §5.4 and M6. Laporan is a Node app, not FastAPI.

### D-CLI-1 — Grace period on directory outage (W5, from the T15 review)
SPEC trap 7 says only `invalid_grant` ends an app session. The client guides add `DIRECTORY_GRACE_MS` (default 30 min): if every recheck since `unreachable_since` failed as `unreachable` for longer than this, the app ends the session. Reason: otherwise a teacher disabled during a directory outage keeps access indefinitely. Configurable per app; a successful recheck clears `unreachable_since`. Documented in CLIENT_GUIDE §5.

### D-API-4 — CSRF refusals are JSON; import credential refusal code (final fixes, orchestrator)
- `hono/csrf` throws a plain-text `403 Forbidden`. `app.js` now catches only that refusal (thrown before `next`) and answers `403 { detail: "Permintaan ditolak.", code: "csrf" }`, the same body as the Origin/Sec-Fetch-Site layer. Errors from downstream handlers are re-thrown unchanged. `csrf` is added to `lib/errors.js` and the API.md §0 table (it was already used by layer 2 but not listed).
- `credential_write_refused` (409) is added to the table: the import merge's guarded credential write (`WHERE origin = 'import'`) changed no row (D-IMP-1).

### D-SEC-9 — Production refuses a too-wide RP_ID (Phase 5, orchestrator)
`config.js` now refuses to boot in production unless `RP_ID` equals the `ORIGIN` host (SPEC trap 3: `RP_ID=umarh.my` would let every `*.umarh.my` site request assertions for these passkeys).

### D-SEC-10 — CSP allows inline styles (recorded at Phase 5)
`app.js` sends `style-src 'self' 'unsafe-inline'`, not `'self'` only (SPEC §6): the toast library (sonner) injects a `<style>` element at runtime. Scripts stay `'self'` only. Revisit if the toast library is replaced.

### D-ROLE-1 — Notes recorded at Phase 5
- A `requires_2fa` role in an **inactive** app does not force 2FA (`lib/roles.js`; tested in `tests/auth/stages.test.js`).
- SPEC trap 1 names `tests/oidc-roles.test.js`; the P0 role-isolation tests live in `tests/oidc/flow.test.js` and the P0 admin-authorisation tests in `tests/admin/users/roles.test.js`.

### D-OPEN-1 — Open questions for the owner (Phase 5)
1. **2FA for passkey holders.** A `requires_2fa` user (including directory admins) who has a passkey but no TOTP gets a `full` session from a password alone (`amr ['pwd']`). This follows F4/F11 ("neither TOTP nor a passkey") but not SPEC §2.1 ("TOTP enabled **or sign in with** a passkey"). Options: require the passkey as the second step for these users; force TOTP setup; or have admin routes require `amr` with `otp`/`hwk`. Not changed: it reworks merged sign-in behaviour (T8) and the stage contract.
2. **D-CLI-1 grace period** (30 min outage → app sessions end) deviates from trap 7. Needs owner sign-off, or set `DIRECTORY_GRACE_MS` very high.
3. **D-GAP-1** owner transfer through the API.
