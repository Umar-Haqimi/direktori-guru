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

- **D-OIDC-6** Client secrets: oidc-provider compares the plaintext `client_secret`, but SPEC §6 forbids storing it.
  The directory stores a random `secret_salt` + `sha256(secret)`; the plaintext is derived on demand as
  `base64url(HMAC-SHA256(config.keys.clientSecrets, clientId + ':' + salt))` (`lib/secrets.deriveClientSecret`).
  Rotating = new salt. A database leak alone reveals no secret; database + `APP_SECRET` does (same as TOTP secrets).
- (D-OIDC-1…5 and the rest of this section are filled from the M0 oidc-provider report.)

## Vectors

See `docs/VECTORS.md`.
