# SPEC: “Direktori Guru”, one teacher account and role directory that every school app signs in through

Dec 14, 2026 · @Umar Haqimi

> **Working name:** Direktori Guru (repo name `direktori-guru`, rename freely). Default address `auth.umarh.my` (from the whiteboard; see 10.3). This document is the **single source of truth** for an autonomous build by Claude Code. The planning source is Umar's whiteboard **"Teacher directory plan"** (claude.ai, 11 Dec 2026, answers updated 14 Dec 2026). The two apps that move onto it are already built: **Laporan Disiplin** (`better-asrama/laporan`, `laporan.umarh.my`) and **Kawalan Kelas** (`better-asrama/kawalan-kelas`, `kelas.umarh.my`). Read their code before designing anything that touches them. **Precedence:** when this spec and an upstream source (library docs or source code, including the two apps' code) disagree, upstream wins; record the discrepancy in `docs/DECISIONS.md`. **Stack:** Umar's personal web stack (load the `personal-web-stack` skill): Node.js + Hono JSON API, raw SQL through `lib/db-adapter.js` (SQLite default, MySQL optional), Vite + React + shadcn/ui, one repo, one Node process in production. Do not re-invent anything the skill defines. **Scope of this build:** the directory repo only. **Never push to, open PRs on, or deploy the Laporan or Kawalan Kelas repos from this build.** For them this build writes migration guides and a copyable client kit; each app is changed later in its own session.

---

## 1. What we're building

A mini "Active Directory" for the school apps. One service owns teacher accounts, passwords, passkeys, 2FA and roles. Apps stop storing credentials: they send the teacher to the directory, which signs them in once (single sign-on) and hands back who they are plus their role **in that app only**. The directory speaks standard **OpenID Connect** (authorization code + PKCE), so every app plugs in the same way. Admins manage accounts, groups and roles in one place, and disabling an account locks the teacher out of every app.

Main capabilities:

1. **Log masuk**: username + password, passkey optional, TOTP for roles that require it; one sign-in covers every app (SSO cookie on the directory's host).
2. **OIDC provider**: each app is a registered client with exact redirect URIs; tokens carry the user's role for that client only.
3. **Laman utama** (teacher home): an app launcher showing only the apps the teacher has a role in.
4. **Keselamatan akaun**: change password, passkeys, TOTP with backup codes, signed-in devices.
5. **Pentadbiran** (admin console): users (add, CSV import, edit, disable, reset password, reset 2FA), groups, app roles, apps (clients), audit log.
6. **Import**: bring each built app's existing accounts in (usernames, password hashes, TOTP secrets, roles) through an encrypted export bundle, with a "leftovers" list to fix by hand.
7. **Client kit + migration guides**: a copy-verbatim `client-kit/` and per-app guides so Laporan and Kawalan Kelas can switch without breaking, with an env switch to roll back.

Platform: responsive web app (phone 390 px and desktop 1280 px), React SPA served by the same Node process as the API and the OIDC endpoints. UI language: Malay.

**Settled on the whiteboard (non-negotiable):**

- Build it on the personal stack and speak OIDC; use the `oidc-provider` library, don't hand-roll the protocol.
- **Teachers only.** Students stay in the biodata DB and never get accounts here.
- **One school for now.** No `school_id`; leave room to add it later (N-list).
- **Sign-in:** a **username** + password, passkey optional, **TOTP for admins**.
- **Linking old app accounts:** by **username**, then fix leftovers by hand.
- Apps keep their own data plus a tiny local users table keyed by the directory's user id (`sub`); "made by" on a record keeps pointing at the local row.
- Groups map to app roles ("change a group, every app follows"); per-user overrides on top.
- Audit log of sign-ins and role changes. Disable once → locked out everywhere.

**Apps in scope:** Kawalan Kelas and Laporan Disiplin (built; migrate in that order). **Kehadiran kokurikulum** (`voksa-smartapps/kehadiran-koko`, FastAPI with shared passcodes, a `guru` table of names only) is "possibly" on the board: the directory must be able to register it as a client, but wiring it in is **N3**, not v1.

**Non-goals (v1)** — leave clean extension points where noted:

- No email or SMS of any kind. Accounts are set up and reset with a temporary password slip, exactly like today's apps ("Lupa kata laluan? Minta pentadbir set semula untuk anda.").
- No student or parent accounts.
- No multi-school support (leave `users` ready for a nullable `school_id`).
- No social login, no LDAP/SAML, no self-registration.
- No consent screens: every client is first-party; grants are automatic.
- No changes to the Laporan or Kawalan Kelas repos from this build (guides only).
- No migration of existing passkeys (they are bound to the old hosts; see 2.2 trap 2).

---

## 2. Critical technical facts (read before designing)

### 2.1 How it works

**Topology.**

```
teacher's browser
   │  1. opens kelas.umarh.my → "Log masuk"
   ▼
Kawalan Kelas (OIDC client) ──302──► auth.umarh.my/oidc/auth?client_id=kawalan-kelas&code_challenge=…
                                          │  2. directory session? no → /log-masuk?uid=…  (React)
                                          │  3. password (+ TOTP) or passkey → interaction finished
   ◄──302── kelas.umarh.my/api/auth/oidc/callback?code=…
   │  4. app swaps code (+ PKCE verifier, client secret) at /oidc/token → id_token + refresh_token
   │  5. app upserts its local shadow user (by sub), sets its own session cookie as today
   ▼
Kawalan Kelas works exactly as before, reading c.get('user') = { id, name, username, role }
```

- The directory is one Node process. A small dispatcher in `server.js` sends `/oidc/*` and `/.well-known/openid-configuration` to `provider.callback()` (the `oidc-provider` Koa app) and everything else to Hono through `@hono/node-server`'s `getRequestListener`. **Hono must never read the body of an `/oidc/*` request** (trap 4).
- Issuer: `ISSUER` env (e.g. `https://auth.umarh.my`). Provider routes live under `/oidc/` (`/oidc/auth`, `/oidc/token`, `/oidc/me`, `/oidc/jwks`, `/oidc/session/end`, `/oidc/token/revocation`), set through the provider's `routes` config.
- **The directory's own `sessions` table is the only sign-in state.** The provider's interaction always goes to `/log-masuk?uid=…`; that route checks the directory session cookie and, when the session is full and the user may use the client, finishes the interaction at once (that is the SSO). Record in `docs/DECISIONS.md` how the provider's prompt policy is set so this happens on every `/oidc/auth`.
- No consent: on interaction finish, the server creates or reuses a `Grant` for `openid profile offline_access` and the `roles` scope for that client.
- Tokens: authorization code (single use, 60 s), id\_token (RS256 or EdDSA, 10 min), access token (opaque, 10 min), refresh token (rotating, 14 days idle, bound to the grant). Signing keys (JWKS) are generated on first boot, stored encrypted in the DB, and support rotation (N4).

**Claims** (id\_token and `/oidc/me`), for scope `openid profile roles`:

| Claim | Value |
| --- | --- |
| `sub` | the user's opaque id, e.g. `u_7Hq2…` (never the integer row id) |
| `preferred_username` | `ahmad.zaki` |
| `name` | full name |
| `role` | the user's **highest-rank role key in this client**, e.g. `pkhem`; the token is not issued when the user has none |
| `roles` | every role key the user holds **in this client**, sorted by rank |
| `legacy_id` | the user's old row id in this client's local DB if the import linked one (integer), else absent |
| `amr` | `["pwd"]`, `["pwd","otp"]` or `["hwk","user"]` (passkey) |

**Roles.** Each app declares its roles in `app_roles` with a `key`, a Malay `label`, a `rank` (higher wins), `requires_2fa`, `manages_app` and `protected`. Seed values (the keys **must** equal the values each app already stores in its `users.role` CHECK constraint):

| App (client\_id) | key | label | rank | requires\_2fa | manages\_app | protected |
| --- | --- | --- | --- | --- | --- | --- |
| `direktori` (the directory itself) | `pengguna` | Pengguna | 10 | 0 | 0 | 0 |
|  | `pentadbir` | Pentadbir | 50 | 1 | 1 | 0 |
|  | `pemilik` | Pemilik | 100 | 1 | 1 | 1 |
| `kawalan-kelas` | `guru` | Guru | 10 | 0 | 0 | 0 |
|  | `pkhem` | PK HEM | 50 | 1 | 1 | 0 |
|  | `ketua` | Ketua | 60 | 1 | 1 | 0 |
|  | `pemilik` | Pemilik | 100 | 1 | 1 | 1 |
| `laporan` | `normal` | Pelapor | 10 | 0 | 0 | 0 |
|  | `admin` | Admin (Ketua Warden) | 50 | 1 | 1 | 0 |
|  | `owner` | Pemilik | 100 | 1 | 1 | 1 |

- Effective roles in an app = direct `user_roles` ∪ roles from every group the user is in. `role` = the highest rank. Every active account implicitly holds `direktori:pengguna`.
- `requires_2fa`: a user holding any such role must have TOTP enabled or sign in with a passkey; without either, sign-in forces TOTP setup before any interaction finishes.
- `manages_app`: holders may grant and revoke that app's non-protected roles (default for whiteboard question "Who can manage accounts?", see 10.2 Q1).
- `protected`: only the directory `pemilik` may grant or revoke it, and at most one user may hold it per app (mirrors Laporan's single-owner index).

**Database** (`database/data.db` by default, per the skill; the whiteboard calls it `identity.db`, set `APP_DB_PATH` if Umar wants that file name). Write DDL for both backends following `references/database.md`. All timestamps are UTC ISO-8601 strings (VARCHAR(30) on MySQL, like both apps).

```
meta              name PK, value                       -- schema version, first-boot flags
users             id PK, sub UNIQUE, username UNIQUE, name, staff_no NULL, phone NULL,
                  status ('active'|'disabled'), password_hash, must_change_password (0/1),
                  temp_password_expires_at NULL, password_changed_at, totp_secret_enc NULL,
                  totp_enabled (0/1), totp_last_step NULL, webauthn_user_handle UNIQUE,
                  created_at, last_login_at NULL, disabled_at NULL
passkeys          id PK, user_id FK, credential_id UNIQUE, public_key BLOB, counter,
                  transports TEXT, device_name, created_at, last_used_at NULL
backup_codes      id PK, user_id FK, code_hash, used_at NULL
sessions          id PK (sha256 of token), user_id FK, stage ('password_ok'|'needs_totp_setup'|
                  'needs_password_change'|'full'), amr TEXT, created_at, expires_at,
                  last_seen_at, user_agent, ip
auth_challenges   id PK, kind ('webauthn_reg'|'webauthn_auth'|'totp_setup'), user_id NULL,
                  value, expires_at
apps              id PK, client_id UNIQUE, name, home_url, redirect_uris TEXT (JSON),
                  post_logout_redirect_uris TEXT (JSON), secret_hash, icon NULL,
                  active (0/1), created_at
app_roles         id PK, app_id FK, key, label, rank, requires_2fa, manages_app, protected,
                  UNIQUE(app_id, key)
groups            id PK, name UNIQUE, description, created_at
group_members     group_id FK, user_id FK, PK(group_id, user_id)
group_roles       group_id FK, app_role_id FK, PK(group_id, app_role_id)
user_roles        user_id FK, app_role_id FK, granted_by NULL, granted_at, PK(user_id, app_role_id)
user_app_links    user_id FK, app_id FK, legacy_user_id, linked_at, PK(user_id, app_id),
                  UNIQUE(app_id, legacy_user_id)
oidc_store        model, id, payload TEXT (JSON), grant_id NULL, uid NULL, user_code NULL,
                  expires_at NULL, consumed_at NULL, PK(model, id)       -- oidc-provider adapter
signing_keys      kid PK, jwk_enc TEXT, created_at, retired_at NULL
imports           id PK, app_id FK, file_sha256, imported_by, at, summary TEXT (JSON)
import_leftovers  id PK, import_id FK, legacy_user_id, legacy_username, legacy_name,
                  legacy_role, reason, resolved_at NULL, resolved_by NULL, resolution TEXT
audit_log         id PK, at, actor_id NULL, actor_name, action, target_type, target_id,
                  app_id NULL, ip, detail TEXT (JSON)
```

- `sub` = `'u_' + base64url(12 random bytes)`; `webauthn_user_handle` = 32 random bytes, base64url. Neither is ever reused.
- Usernames: `^[a-z0-9._]{3,32}$`, lowercased and trimmed. This is a superset of Laporan's `^[a-z0-9.]{3,24}$` and equal to Kawalan Kelas's rule, so every existing username imports unchanged.
- Password hashes: argon2id PHC strings. The directory **verifies any argon2id PHC parameters** (both apps' hashes import as they are) and **rehashes with its own defaults on the next successful sign-in**.

**What the two built apps look like today** (read 14 Dec 2026; re-check in M0):

|  | Kawalan Kelas (`main` 12c8883) | Laporan Disiplin (`main` 987ee9d) |
| --- | --- | --- |
| Roles (`users.role`) | `guru`, `pkhem`, `ketua`, `pemilik`; admins = `pkhem`,`ketua`,`pemilik` | `normal`, `admin`, `owner` (single owner, partial unique index) |
| Username rule | `^[a-z0-9._]{3,32}$` | `^[a-z0-9.]{3,24}$` |
| Password hash | argon2id PHC, m=19456 t=2 p=1 (`lib/passwords.js`) | argon2id PHC, m=65536 t=3 p=1 (`auth/passwords.js`) |
| TOTP secret at rest | AES-GCM with a key derived from `APP_SECRET` (`lib/secrets.js` `deriveKey`) | AES-256-GCM with `APP_SECRET_KEY` (`auth/totp.js`) |
| Passkeys | `@simplewebauthn/server`, `RP_ID`=`kelas.umarh.my`, userID `kk-user-{id}` | `@simplewebauthn/server`, `WEBAUTHN_RP_ID`=`laporan.umarh.my`, userID `u{id}` |
| Disabled flag | `users.disabled` | none |
| Records pointing at users | `class_records.teacher_id`, `corrected_by`, `audit_log.actor_id` | `reports.reporter_id`, `report_history.actor_id`, `activity_log.actor_id` |
| Auth code location | seam documented in `docs/DECISIONS.md` (N6): `queries/auth.js`, `queries/accounts.js`, `queries/passkeys.js`, `middleware/auth.js`, `routes/auth.js`, `routes/security.js`, `routes/passkeys.js`, `routes/accounts.js` | `auth/*`, `middleware/requireSession.js`, `middleware/requireRole.js`, `queries/users.js`, `routes/auth.js`, `routes/me.js`, `routes/accounts.js` |

**Import bundle format** (`docs/IMPORT_FORMAT.md` is the contract; M1):

- Produced by `client-kit/scripts/export-for-directory.js`, copied into each app and run **inside that app's container**, where its own key is available.
- The admin first creates an **import code** in the directory (Pentadbiran → Import → "Kod import baharu"): 32 random bytes shown once as base64url, valid 60 minutes, single use, stored hashed with the target app.
- The script reads the app's users, decrypts TOTP secrets with the app's own key, builds JSON `{ format: 'direktori-import/1', app: client_id, exported_at, users: [{ legacy_id, username, name, role, disabled, password_hash, password_changed_at, must_change_password, totp_secret (base32) | null, totp_last_step | null }] }`, and encrypts it: AES-256-GCM, key = HKDF-SHA256(import code, salt = random 16 bytes, info = `'direktori-import/1'`), output `{ v: 1, salt, iv, tag, data }` as base64url JSON. **No passkeys, no backup codes, no sessions** are exported (trap 2, trap 8).
- The plaintext JSON never touches disk; the encrypted file is written to `/tmp` in the container and deleted by Umar after upload (the guide says so).

**Things the spec leaves out** (extract from upstream and record in `docs/DECISIONS.md` with file/line references):

- `oidc-provider` current major version, its Node requirement, and the exact config keys for: `routes`, `adapter`, `findAccount`, `claims` and scopes, `features.devInteractions` (must be off), `features.rpInitiatedLogout`, `features.revocation`, `pkce` (required, S256 only), `clientBasedCORS`, `issueRefreshToken`, `rotateRefreshToken`, TTLs, `cookies.keys`, `interactions.url` and the prompt **policy** needed so every `/oidc/auth` reaches `/log-masuk`, and `provider.proxy`.
- How `interactionDetails` / `interactionFinished` / `Grant` are used to auto-grant without consent, and how to read the requesting client inside `findAccount` so `role`/`roles` are per-client.
- The adapter interface (`upsert`, `find`, `findByUid`, `findByUserCode`, `consume`, `destroy`, `revokeByGrantId`) and which models need `grantId`/`uid` indexes.
- `openid-client` v6 API for the client kit: `discovery`, `buildAuthorizationUrl`, `randomPKCECodeVerifier`, `calculatePKCECodeChallenge`, `authorizationCodeGrant`, `refreshTokenGrant`, `buildEndSessionUrl`, and how it reports `invalid_grant` vs network errors.
- `@simplewebauthn/server` version both apps use (Kawalan Kelas pins 14.2.0) and its option names; reuse the same major.
- `otplib` version and API as used in Kawalan Kelas (13.6.0).
- Exact key derivation in Kawalan Kelas `lib/secrets.js` (`deriveKey` info string for TOTP) and Laporan `auth/totp.js` (`APP_SECRET_KEY` handling, IV/tag layout), so the export scripts decrypt correctly.
- How Dokploy/Traefik and Cloudflare forward client IP and scheme (both apps use `CLIENT_IP_HEADER=cf-connecting-ip` / `TRUST_PROXY`).

### 2.2 ⚠️ Traps

1. **P0: roles leaking across apps.** The wrong approach is putting every role the user holds into every token ("roles: \['pkhem','admin','pemilik'\]"). Laporan would then see Kawalan's `pkhem`, and any app could read another app's role. `role`/`roles`/`legacy_id` must be computed **for the requesting client only**, and the interaction must refuse (page "Anda tiada akses ke aplikasi ini") when the user has no role in that client. P0 test: a user with `kawalan-kelas:pkhem` and `laporan:normal` gets exactly `role:'normal'` in a Laporan token and `role:'pkhem'` in a Kawalan token; a user with no Laporan role gets no Laporan code at all (`tests/oidc-roles.test.js`).
2. **Passkeys cannot move.** A passkey is bound to its RP ID. Credentials made on `laporan.umarh.my` or `kelas.umarh.my` cannot sign in on `auth.umarh.my`. WebAuthn Related Origin Requests would let the directory borrow them, but [Firefox does not support it](https://web.dev/articles/webauthn-related-origin-requests) and it would tie two old hosts to the directory forever. So: **do not import passkeys**; after cutover, teachers sign in with their (imported) password and get a one-time nudge to add a passkey at the directory. The migration guides must say this to teachers in plain Malay.
3. **Passkey RP ID too wide.** Setting the directory's RP ID to `umarh.my` would let every service on any `*.umarh.my` host request assertions for these passkeys. Use the directory's own host (`RP_ID=auth.umarh.my`) and `ORIGIN=https://auth.umarh.my` from env, **never from the Host header** (both apps already do this). Changing `RP_ID` later invalidates every passkey: `.env.example` says so.
4. **Hono eating the OIDC request body.** Mounting `oidc-provider` as Hono middleware after anything that reads `c.req.json()`/`parseBody` leaves the provider with an empty stream, and `/oidc/token` fails with `invalid_request`. Dispatch `/oidc/*` at the Node `http` level before Hono (2.1). Test a real token exchange through `server.js`, not only `app.js`.
5. **Two sign-in states drifting.** If the provider's own session cookie is trusted for SSO, signing out of the directory (or disabling the user) leaves the provider still issuing codes. The directory `sessions` row is the only truth; disabling a user deletes all their sessions, revokes every grant (`revokeByGrantId`) and every refresh token.
6. **Disabled teachers keeping app access.** App sessions outlive the directory decision. The client kit re-checks every **10 minutes** with a refresh-token grant; `invalid_grant` ends the app session immediately. Document the worst case (10 minutes) in the guide. Back-channel logout is N2.
7. **Directory outage logging everyone out.** The opposite mistake: treating a network error or 5xx during the 10-minute re-check as "signed out". Only `invalid_grant` (or a disabled/no-role answer) ends the app session; network errors keep it and retry on the next request after 1 minute. Test both.
8. **Username linking merging two different people.** "ahmad" in Laporan and "ahmad" in Kawalan Kelas may be different teachers. Link by username **only when the normalised full names also match** (case, spacing and the `bin`/`binti`/`b.`/`bt.` forms folded). Any mismatch, duplicate, or invalid username goes to `import_leftovers` and nothing is created for it. When the same person exists in both apps with different passwords, keep the hash with the newer `password_changed_at` and record it in the import summary. When both have TOTP, keep the secret from the same source as the kept password; the other app's authenticator entry stops working and the summary says which users need to know.
9. **TOTP secrets in the clear.** The export decrypts TOTP secrets; they must only exist in memory and in the AES-GCM bundle. Never log bundle contents. The import re-encrypts them with the directory's key immediately.
10. **Imported hashes with other parameters.** Comparing a freshly computed hash with the stored one using the directory's defaults fails every imported password. Parse the PHC string and verify with its own parameters (Kawalan Kelas `parsePhc` already does this), then rehash on success.
11. **Shadow rows and NOT NULL columns in the apps.** Both apps' `users.password_hash` is NOT NULL and both have role CHECK constraints. Shadow rows created after cutover store an unusable hash `'!directory'` and the directory's role key, which matches the CHECK because the seed keys equal the apps' values (2.1). The guides must keep it that way.
12. **Redirect URI loose matching.** Allow only exact, pre-registered `https://` redirect URIs (and `http://localhost:5173/...` for clients flagged dev). No wildcards, no prefix match.
13. **Open redirect through `next`.** Both the directory's `/log-masuk?next=` and the apps' "return to page after sign-in" must accept only same-origin relative paths starting with a single `/`.
14. **Cookie `SameSite`.** The OIDC redirect back to the app is a top-level GET, so `SameSite=Lax` works for both the directory and app cookies. Do not switch to `form_post` response mode (that needs `SameSite=None`).
15. **Proxy scheme.** Behind Cloudflare → Traefik, Node sees `http`. Set `provider.proxy = true` and trust only the configured header; the issuer and every URL the provider prints must be `https://auth.umarh.my/...`. Test that discovery output has no `http://`.
16. **Locking out the owner.** The server refuses: removing the last directory `pemilik`, disabling yourself, removing your own `pentadbir`/`pemilik`, an app manager granting a `protected` role. A break-glass script `scripts/reset-owner.js` (run in the container) resets the owner's password and 2FA.
17. **LIKE wildcards and time zone** (same as Laporan): escape `%`/`_` in searches; store UTC, format on the client in `Asia/Kuala_Lumpur`, `ms-MY`.

### 2.3 Libraries

| Concern | Choice | Licence | Verify early (M0) | Fallback |
| --- | --- | --- | --- | --- |
| Server, routing, validation | Hono + `@hono/node-server`, Zod via `lib/validate.js` (per skill) | MIT | `getRequestListener` export for the dispatcher | — |
| OIDC provider | [`oidc-provider`](https://github.com/panva/node-oidc-provider) (panva), current major | MIT | Runs on Node 26 ESM; mounts on a raw Node handler; adapter, per-client claims, prompt policy, refresh rotation, RP-initiated logout | Stop and report (don't hand-roll OIDC) |
| OIDC client (client kit + tests) | [`openid-client`](https://github.com/panva/openid-client) v6 | MIT | Code + PKCE + refresh against the directory in-process | — |
| Passkeys | `@simplewebauthn/server` + `@simplewebauthn/browser`, same major as Kawalan Kelas | MIT | Discoverable login with no username | — |
| TOTP | `otplib`, same major as Kawalan Kelas | MIT | RFC 6238 vectors; ±1 step | RFC 6238 with `node:crypto` |
| QR for TOTP | `qrcode` | MIT | data URL | — |
| Password hashing | `node:crypto` `argon2` (async), as both apps | built-in | Present on Node 26 | `@node-rs/argon2` |
| Crypto for bundles, secrets | `node:crypto` (HKDF, AES-256-GCM) | built-in | — | — |
| CSV import | [`csv-parse`](https://csv.js.org/parse/) sync API | MIT | BOM, `;` vs `,` from Excel exports | — |
| UI | shadcn/ui, `lucide-react`, TanStack Query (per skill) | MIT | — | — |

**Reuse before writing:** Kawalan Kelas `lib/passwords.js`, `lib/totp.js`, `lib/secrets.js`, `lib/webauthn.js`, `lib/rate-limit.js` and its tests are already green (142/142 on 13 Dec 2026). Copy them, adapt names, keep their tests. Record the final versions in `docs/DECISIONS.md`.

---

## 3. Features

### MVP (must ship)

| # | Feature |
| --- | --- |
| F1 | Sign in with username + password; generic failure message "Nama pengguna atau kata laluan salah." for unknown user and wrong password alike, with equal timing |
| F2 | Sign in with a passkey (discoverable, no username first); passkey counts as two-factor |
| F3 | TOTP step after password when the user has TOTP on; backup codes accepted instead |
| F4 | Forced TOTP setup before finishing any sign-in when the user holds a `requires_2fa` role and has neither TOTP nor a passkey |
| F5 | Forced own-password step for temporary passwords; temp passwords expire after 7 days |
| F6 | Rate limits: 5 failed attempts per username per 15 min, 20 per IP per 15 min; then 15-minute lockout with "Terlalu banyak percubaan. Cuba lagi selepas 15 minit." |
| F7 | SSO: a teacher signed in to the directory reaches a second app without seeing a sign-in page |
| F8 | OIDC: discovery, JWKS, `/oidc/auth` (code + PKCE S256 only), `/oidc/token` (code, refresh), `/oidc/me`, revocation, RP-initiated logout that also ends the directory session |
| F9 | Per-client `role`, `roles`, `legacy_id` claims; no code issued when the user has no role in that client |
| F10 | Laman utama: app launcher tiles (name, icon, `home_url`) for apps where the user has a role |
| F11 | Keselamatan akaun: change password; add/rename/remove passkeys; turn TOTP on/off (off refused while a `requires_2fa` role is held and no passkey exists); regenerate backup codes; list and end signed-in devices |
| F12 | Pentadbiran → Pengguna: list with search and filters (status, app, role, group); add teacher (name, username, staff no, phone) with a temporary password slip; edit; disable/enable; reset password (new slip); reset 2FA |
| F13 | Per-user roles panel: every app with its role dropdown, showing roles inherited from groups as read-only chips |
| F14 | App managers (`manages_app` roles) see only the users list and can grant/revoke non-protected roles in their own app(s); nothing else |
| F15 | Kumpulan: create, rename, delete groups; members; group → app role mappings |
| F16 | Aplikasi: register client (name, client\_id, home URL, redirect URIs, post-logout URIs, icon); show the client secret once; rotate secret; manage the app's role list; deactivate |
| F17 | CSV import of teachers (`nama,nama_pengguna,no_staf,telefon`) with a preview, per-row errors, and printable slips for new accounts |
| F18 | Import from a built app: create import code → upload bundle → preview (new, linked, merged, leftovers) → confirm; leftovers list with "Pautkan ke…", "Cipta akaun baharu" and "Abaikan" actions |
| F19 | Audit log: sign-ins (per app), failed attempts, account and role changes, imports; filters by user, app, action, date |
| F20 | Disable account → all directory sessions deleted, all grants and refresh tokens revoked |
| F21 | Owner protections and break-glass script (trap 16) |
| F22 | `client-kit/` and `docs/CLIENT_GUIDE.md`, `docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md`, `docs/CUTOVER.md` (section 5.4) |

### Nice-to-have (after MVP, in this order)

| # | Feature |
| --- | --- |
| N1 | Cut out the old local login code from each app after 30 stable days (each app's own session) |
| N2 | OIDC back-channel logout to the apps, so disabling is instant instead of ≤ 10 min |
| N3 | Plug in Kehadiran kokurikulum (FastAPI): register its client, replace the shared passcodes; Python client via `authlib`, or after a port to the JS stack |
| N4 | Signing-key rotation screen (new key published, old key kept until its tokens expire) |
| N5 | Multi-school: nullable `users.school_id`, per-school admins |
| N6 | Activity summary on Laman utama ("Log masuk terakhir: …") and new-device notice |
| N7 | Export audit log as CSV |

---

## 4. UX / Screens

Style: shadcn/ui with the same look as Laporan and Kawalan Kelas, so teachers feel they never left: copy Kawalan Kelas's `frontend/src/index.css` theme variables (light and dark), Geist, base 15 px, inputs 16 px, touch targets ≥ 44 px. Load Anthropic's `frontend-design` skill before any UI work. Minimal motion. Malay copy everywhere; strings live in `frontend/src/copy/` like Kawalan Kelas.

Screens:

1. **Log masuk** (`/log-masuk?uid=…` or no uid when opened directly): heading "Log masuk ke akaun sekolah", the app's name when an app sent them ("untuk Kawalan Kelas"). Primary button "Log masuk dengan kunci laluan"; below, username + password. Flow: password → (TOTP or backup code) → (forced password change) → (forced TOTP setup) → back to the app. Passkey → back to the app.
2. **Tiada akses**: "Akaun anda belum diberi akses ke {app}. Minta pentadbir aplikasi itu." with a "Kembali ke laman utama" button.
3. **Laman utama**: greeting, app tiles, one-time banner after cutover: "Kunci laluan lama untuk Laporan dan Kawalan Kelas tidak lagi digunakan. Tambah kunci laluan baharu di sini." → Keselamatan.
4. **Keselamatan akaun**: Kata laluan · Kunci laluan · Pengesah (TOTP) + kod sandaran · Peranti yang log masuk. Same section layout as Laporan's security page.
5. **Pentadbiran** (tabs, shown by role): Pengguna · Kumpulan · Aplikasi · Import · Log audit. App managers see only Pengguna, filtered to role editing for their apps.
   - Add teacher: form → "Slip log masuk" (name, username, temp password, expiry, the directory address) with Print and Copy.
   - Import from app: pick app → "Kod import baharu" (shown once, copy button, 60-min countdown) → upload `.bundle` → preview table (Baharu / Dipautkan / Digabungkan / Perlu semakan) → "Sahkan import" → summary with the users whose 2FA app changed.
   - Leftovers: table with reason chips ("Nama berbeza", "Nama pengguna tidak sah", "Pendua") and the three actions.
6. **Log keluar**: ends the directory session; when reached through an app's logout, returns to that app's post-logout URI.

Shared component states: every mutation button has idle → pending (spinner, disabled) → success toast or inline error from `detail`. Error copy needed for: wrong credentials, locked out, expired temp password ("Kata laluan sementara telah tamat. Minta pentadbir set semula."), wrong/used TOTP code, passkey cancelled, passkey not supported, session expired, no access, expired or used import code, bundle for the wrong app, bundle corrupted.

---

## 5. Architecture

### 5.1 Layout

```
direktori-guru/
├── package.json, .nvmrc (26), Dockerfile, .dockerignore, .env.example   # per skill
├── server.js            # initDb(); http server: /oidc/* + discovery → provider.callback(), rest → Hono
├── app.js               # Hono: /api routers, { detail } errors, SPA
├── config.js            # env parsing + fail-fast in production (ISSUER, RP_ID, ORIGIN, APP_SECRET…)
├── db.js                # connection + DDL (SQLite and MySQL) + seed of the directori app and roles
├── lib/                 # pure, no Hono imports, unit-tested
│   ├── db-adapter.js, validate.js          # verbatim from the skill
│   ├── passwords.js, totp.js, secrets.js, webauthn.js, rate-limit.js   # from Kawalan Kelas
│   ├── roles.js         # effective roles, highest rank, 2FA requirement, manage rights (pure)
│   ├── bundle.js        # import bundle encrypt/decrypt + schema (pure)
│   └── names.js         # name normalisation for linking (pure)
├── oidc/
│   ├── provider.js      # builds the Provider (config, routes, TTLs, keys, policy)
│   ├── adapter.js       # oidc_store adapter on lib/db-adapter
│   ├── account.js       # findAccount + per-client claims
│   └── interactions.js  # Hono routes for /api/interaction/:uid (details, finish, abort)
├── queries/             # SQL per domain: users, credentials, sessions, apps, roles, groups, imports, audit
├── middleware/          # loadSession, requireFull, requireDirectoryRole, requireAppManager, rateLimit
├── routes/              # auth, interaction, me, security, passkeys, admin/users, admin/groups,
│                        # admin/apps, admin/imports, admin/audit, launcher
├── schemas/             # Zod per domain
├── scripts/             # create-owner.js, reset-owner.js
├── client-kit/          # copied verbatim into each app (see 5.4)
│   ├── lib/directory-client.js
│   ├── scripts/export-for-directory.js
│   └── README.md
├── tests/
├── docs/                # DECISIONS, PROGRESS, API, IMPORT_FORMAT, CLIENT_GUIDE, MIGRATE-KAWALAN,
│                        # MIGRATE-LAPORAN, CUTOVER, DEVICE_TEST, VECTORS
└── frontend/            # Vite + React + shadcn/ui (per skill)
```

`lib/*`, `oidc/account.js` claim building and `client-kit/lib/directory-client.js` have **no platform dependencies beyond `node:*` and their one library**, so they get fast unit tests.

### 5.2 Layering and rules

- UI → TanStack Query hooks → `api()` → Hono routes → `queries/*` → `db`. Routes never hold SQL; `lib/roles.js` is the only place that decides effective roles, and both `oidc/account.js` and the admin API call it.
- Each request that changes roles, groups or status writes its `audit_log` row in the same transaction.
- No long work inside transactions (argon2 hashing happens before `db.transaction`).
- Node 26 (`.nvmrc`), ESM, plain JavaScript, `node --test`.

### 5.3 API (summary; `docs/API.md` is the contract written in M1)

- `/api/auth/*`: `options/passkey`, `passkey`, `password`, `totp`, `backup-code`, `password-change`, `totp-setup/start`, `totp-setup/finish`, `logout`, `me`.
- `/api/interaction/:uid`: `GET` (client name, whether the session can finish now), `POST /finish`, `POST /abort`.
- `/api/me/*`: password, passkeys, totp, backup-codes, sessions.
- `/api/launcher`: the app tiles.
- `/api/admin/users|groups|apps|imports|import-leftovers|audit` and `/api/admin/users/:id/roles`.

### 5.4 Client kit and how each app moves over

**`client-kit/lib/directory-client.js`** (copied verbatim into each app, like `db-adapter.js`): wraps `openid-client` with `start(c, { next })` → 302 to the directory (state, nonce and PKCE verifier kept in a short-lived signed cookie), `callback(c)` → `{ claims, tokens }` after verifying state/nonce, `recheck(session)` → `'ok' | 'signed_out' | 'unreachable'` (traps 6, 7), and `logoutUrl(idToken, postLogoutUri)`. Config from env: `DIRECTORY_ISSUER`, `DIRECTORY_CLIENT_ID`, `DIRECTORY_CLIENT_SECRET`, `DIRECTORY_REDIRECT_URI`, `DIRECTORY_POST_LOGOUT_URI`.

**Per-app changes** (written up as `docs/MIGRATE-KAWALAN.md` and `docs/MIGRATE-LAPORAN.md` with exact file names from 2.1; carried out later in each app's own repo and session, never from this build):

1. `AUTH_MODE` env: `local` (today's behaviour, the default) or `directory`. Everything below is behind it, so **rolling back is one env change and a redeploy.**
2. Schema: `users.directory_sub` (nullable, unique); `sessions.refresh_token_enc`, `sessions.id_token` (for logout), `sessions.checked_at`. Additive only; nothing is dropped.
3. In `directory` mode: `/api/auth/oidc/start`, `/api/auth/oidc/callback`, `/api/auth/logout` (local + directory end-session), `/api/auth/me`. The local password, TOTP, passkey, security and account-management endpoints answer 404 `{ detail: 'directory_mode' }`.
4. Callback: find the shadow user by `directory_sub`; else, if `legacy_id` is present and that local row has no `directory_sub`, link it (keeps every old `teacher_id`/`reporter_id`); else insert a new shadow row (`password_hash='!directory'`). Then copy `name`, `username` and `role` from the claims into the row, and create the app's session exactly as today (`stage='full'`).
5. `loadSession`: every 10 minutes call `recheck`; update `role`/`name` from the fresh claims; end the session on `signed_out` only.
6. Frontend: the login page becomes one button "Log masuk dengan Akaun Sekolah" (auto-redirect when opened from a protected page); the Akaun and Keselamatan pages are replaced by a link to the directory; the profile menu links to the directory's Laman utama.
7. Kawalan Kelas's `disabled` flag and both apps' role-management screens stop being the source of truth in `directory` mode (the directory decides).

**Cutover runbook** (`docs/CUTOVER.md`), per app, Kawalan Kelas first, then Laporan:

1. Directory deployed at its address with Umar's owner account and TOTP; a volume backup of its database exists (ties into the school backup plan).
2. Register the app as a client (redirect `https://kelas.umarh.my/api/auth/oidc/callback`, post-logout `https://kelas.umarh.my/`); keep the secret for step 5.
3. Create an import code for the app; in the app's container run `node scripts/export-for-directory.js --code <code> --out /tmp/kawalan.bundle`; upload it; resolve leftovers; delete the file.
4. Deploy the app's directory-ready version with `AUTH_MODE=local` (no visible change); check it still works.
5. Set `AUTH_MODE=directory` and the `DIRECTORY_*` env; redeploy. Every existing app session ends once.
6. Tell teachers: same username and password; add a passkey again at the directory; authenticator codes keep working (except the users the import summary lists).
7. Rollback: set `AUTH_MODE=local`, redeploy. Local tables were never touched, so old passwords, passkeys and 2FA work again; password changes made at the directory since cutover don't carry back.
8. Repeat for Laporan. N1 removes the local code after 30 stable days.

---

## 6. Security requirements

- `APP_SECRET` (≥ 32 bytes base64) is required in production; it derives (HKDF, distinct `info` strings) the keys for TOTP secrets, signing-key encryption, backup-code HMACs and `oidc-provider` cookie keys. The server refuses to boot without it, or without `ISSUER`, `RP_ID`, `ORIGIN` (pattern from Kawalan Kelas `config.js`).
- Never stored: plaintext passwords, TOTP secrets in plaintext, backup codes in plaintext, import codes in plaintext, client secrets in plaintext (stored as SHA-256; they are 32 random bytes).
- Never logged (stdout or `audit_log`): passwords, TOTP codes or secrets, backup codes, tokens, client secrets, import codes, bundle contents.
- Session cookie: `HttpOnly`, `Secure` in production, `SameSite=Lax`, `Path=/`, opaque 32-byte token, stored hashed; 14 days sliding for full sessions, 10 minutes for intermediate stages. Rotate the token on every stage change.
- CSRF: `hono/csrf` origin check on every state-changing `/api/*` route; the provider handles its own endpoints.
- `hono/secure-headers` with a CSP that allows only `'self'`; `frame-ancestors 'none'` on every directory page (no clickjacking of the sign-in page).
- Body size limit 64 KB on `/api/*` except bundle upload (5 MB).
- Rate limits per F6, plus 10 import-code attempts per hour.
- PKCE S256 required for every client; `none` auth method refused; `client_secret_basic` or `client_secret_post` only.
- Every admin action is authorised on the server by `lib/roles.js`; hiding a tab is not access control. P0 test in 7.2.
- Database file and backups are as sensitive as every app's password table together: the README says to include the directory's volume in the nightly backup before cutover.
- Release: `NODE_ENV=production`, no source maps served, `devInteractions` off, `npm audit --omit=dev` clean of high/critical.

---

## 7. Testing strategy (this decides whether the thing works)

### 7.1 Golden test vectors (most important)

Kept in `tests/vectors/`, generated as `docs/VECTORS.md` describes:

- **Password hashes from both apps:** PHC strings produced by Laporan's `auth/passwords.js` and Kawalan Kelas's `lib/passwords.js` for a known test password (generate them by running each app's own function from a local clone; commit only the hashes). The directory must verify both and rehash.
- **TOTP:** RFC 6238 SHA-1 vectors; plus a secret encrypted by each app's code with a known test key, so the export scripts' decryption is proven against the real format.
- **Import bundle:** a fixed bundle encrypted with a fixed code and salt; decrypt and schema-validate; flip one byte → rejected.
- **Linking:** a table of name pairs that must and must not link (`"Ahmad Zaki bin Ali"` = `"AHMAD ZAKI B. ALI"`; `"Ahmad Zaki"` ≠ `"Ahmad Fauzi"`).

### 7.2 Other tests

- **P0 role isolation** (trap 1) and **P0 admin authorisation**: as `guru` with no directory role, every `/api/admin/*` call → 403; as a Kawalan app manager, editing Laporan roles or any protected role → 403.
- Full OIDC flow in-process through `server.js`: `openid-client` as a fake app with a cookie-jar fetch; code + PKCE → token → `/oidc/me` → refresh → logout. Discovery has only `https://` URLs when `ISSUER` is https (trap 15).
- SSO: sign in for client A, then `/oidc/auth` for client B finishes without credentials.
- Disable user → refresh returns `invalid_grant`; directory down → `recheck` returns `unreachable`, not `signed_out` (traps 6, 7).
- Forced TOTP setup, temp-password expiry, lockout, backup-code single use, TOTP replay in the same step.
- Import: new / linked / merged / leftovers counts on a fixture with each case; re-import of the same file is refused; second app's import links to accounts created by the first.
- Owner protections (trap 16). Redirect URI exact match and `next` open-redirect cases (traps 12, 13).
- Client kit unit tests with a stubbed issuer.
- UI happy paths: sign-in, add teacher + slip, grant role, import preview.

### 7.3 Manual device checklist (`docs/DEVICE_TEST.md`)

Android Chrome and iPhone Safari: passkey create and sign-in on `auth.umarh.my`; Google/Microsoft Authenticator QR; sign in to Kawalan Kelas then open Laporan without a second sign-in; log out of one app and confirm the directory session ended; disable a test teacher and confirm both apps sign them out within 10 minutes.

---

## 8. Build plan / milestones for Claude Code

Work milestone by milestone. At the end of each: `npm test` is green, `npm run build` passes, commit with a clear message, update `docs/PROGRESS.md`.

**M0 — Research & decisions.** Clone and read `panva/node-oidc-provider` (docs, `example/`), `panva/openid-client`, and read-only clones of `better-asrama/kawalan-kelas` and `better-asrama/laporan`. Fill every item under "Things the spec leaves out" in `docs/DECISIONS.md` with file/line references. Prove the dispatcher idea with a 30-line spike (provider + Hono in one process, token exchange works). Write `docs/VECTORS.md`. **Stop and report** if `oidc-provider` can't run on Node 26 ESM, can't make claims per client, or can't be forced through the interaction on every request.

**M1 — Contracts.** Schema DDL (both backends) and seed; `docs/API.md`; claim shapes; `docs/IMPORT_FORMAT.md`; `config.js`; Zod schemas; skeleton app that boots and serves an empty SPA.

- Depends on: M0
- Owns: `db.js`, `config.js`, `schemas/**`, `docs/API.md`, `docs/IMPORT_FORMAT.md`, `app.js`, `server.js`, `package.json`, `frontend/package.json`, `frontend/src/api/client.js`
- Lane: contracts

**M2 — Core libraries.** Port passwords, TOTP, secrets, WebAuthn, rate limit from Kawalan Kelas with their tests; write `lib/roles.js`, `lib/bundle.js`, `lib/names.js` with golden vectors.

- Depends on: M1
- Owns: `lib/**` (except `db-adapter.js`, `validate.js`), `tests/lib/**`, `tests/vectors/**`
- Lane: backend-core

**M3a — Directory sign-in API.** Sessions, password/passkey/TOTP/backup-code flows, forced steps, lockout, `/api/me/*`, launcher.

- Depends on: M2
- Owns: `routes/auth.js`, `routes/me.js`, `routes/security.js`, `routes/passkeys.js`, `routes/launcher.js`, `middleware/**`, `queries/users.js`, `queries/credentials.js`, `queries/sessions.js`, `tests/auth/**`
- Lane: backend

**M3b — Sign-in and teacher frontend.** Log masuk (all steps), Tiada akses, Laman utama, Keselamatan, built against `docs/API.md` with mocked responses until M3a lands.

- Depends on: M1
- Owns: `frontend/src/pages/auth/**`, `frontend/src/pages/home/**`, `frontend/src/pages/security/**`, `frontend/src/copy/**`, `frontend/src/components/**`, `frontend/src/index.css`
- Lane: frontend

**M4 — OIDC provider.** Adapter, provider config, `findAccount` with per-client claims, interaction routes, auto-grant, refresh rotation, RP-initiated logout ending the directory session, revoke on disable; full in-process flow tests.

- Depends on: M3a
- Owns: `oidc/**`, `routes/interaction.js`, `queries/oidc.js`, `tests/oidc/**`
- Lane: backend

**M5a — Admin API.** Users, roles panel, app managers, groups, apps/clients, audit log, CSV import, owner protections, `scripts/create-owner.js`, `scripts/reset-owner.js`.

- Depends on: M3a
- Owns: `routes/admin/**` (except `imports.js`), `queries/apps.js`, `queries/roles.js`, `queries/groups.js`, `queries/audit.js`, `scripts/**`, `tests/admin/**`
- Lane: backend-admin

**M5b — Admin frontend.** Pengguna (with slip), roles panel, Kumpulan, Aplikasi (secret shown once), Log audit.

- Depends on: M1
- Owns: `frontend/src/pages/admin/**` (except `admin/import/**`)
- Lane: frontend-admin

**M6 — Import from built apps.** Import codes, bundle upload, preview, merge rules (trap 8), leftovers and their actions, summary; `client-kit/scripts/export-for-directory.js` with adapters for both apps' schemas and keys; import UI.

- Depends on: M4, M5a, M5b
- Owns: `routes/admin/imports.js`, `queries/imports.js`, `client-kit/scripts/**`, `frontend/src/pages/admin/import/**`, `tests/import/**`
- Lane: migration

**M7 — Client kit and guides.** `client-kit/lib/directory-client.js` with tests against the in-process directory; `docs/CLIENT_GUIDE.md`, `docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md` (exact files, schema changes and code for 5.4 steps 1–7, using each app's real file names), `docs/CUTOVER.md` (5.4 runbook with the real hostnames and Dokploy steps).

- Depends on: M4, M6
- Owns: `client-kit/lib/**`, `client-kit/README.md`, `docs/CLIENT_GUIDE.md`, `docs/MIGRATE-*.md`, `docs/CUTOVER.md`, `tests/client-kit/**`
- Lane: clientkit

**M8 — Hardening and release.** Security headers, CSP, CSRF, body limits, log hygiene test (grep logs during the test run for any secret fixture), `npm audit`, Dockerfile per skill, README in house format (with an interop table: which app, which client\_id, which role keys), `docs/DEVICE_TEST.md`.

- Depends on: M5b, M6, M7
- Owns: `Dockerfile`, `.dockerignore`, `.env.example`, `README.md`, `docs/DEVICE_TEST.md`, `tests/hardening/**`
- Lane: infra

---

## 9. Acceptance criteria

- [ ] `npm test` green; `npm run build` passes; the Docker image boots in production mode and refuses to start without `APP_SECRET`, `ISSUER`, `RP_ID`, `ORIGIN`.
- [ ] P0 role-isolation test passes; P0 admin-authorisation test passes.
- [ ] A fake client completes code + PKCE → token → userinfo → refresh → logout through `server.js`.
- [ ] SSO test: second client signs in with no credentials.
- [ ] Golden vectors: both apps' password hashes verify and are rehashed; both apps' TOTP secret encodings decrypt in the export script; tampered bundle rejected.
- [ ] Import fixture gives the expected new / linked / merged / leftover counts; leftovers can be linked, created or ignored; re-import refused.
- [ ] Disabling a user makes refresh fail with `invalid_grant`; an unreachable directory makes `recheck` return `unreachable`.
- [ ] Forced TOTP setup for `requires_2fa` roles; temp-password expiry; lockout after 5 failures.
- [ ] Discovery and every redirect use `https://` behind the proxy configuration.
- [ ] Logs from a full test run contain none of the secret fixtures.
- [ ] `docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md`, `docs/CUTOVER.md` exist and name real files in each app's repo; no commit in this build touches another repo.
- [ ] Manual `docs/DEVICE_TEST.md` checklist done on Android Chrome and iPhone Safari.
- [ ] `docs/DECISIONS.md` and `docs/PROGRESS.md` are current.

---

## 10. Questions and decisions

### 10.1 Already settled on the whiteboard (do not re-ask)

- Apps: Laporan Disiplin, Kawalan Kelas, and possibly Kehadiran kokurikulum.
- One school for now. Teachers only.
- Username + password, passkey optional, TOTP for admins.
- Link old accounts by username, then fix leftovers by hand.
- Build on the personal stack, speak OIDC, use `oidc-provider`; groups map to app roles; audit log; disable once, locked out everywhere.

### 10.2 Open questions for Umar (the build uses the default unless he says otherwise)

| # | Question | Default used in this spec |
| --- | --- | --- |
| 1 | Who can manage accounts? (still blank on the board) | You (Pemilik) and the Pentadbir you appoint create, disable and reset accounts. Each app's admin roles (Laporan Admin, Kawalan Kelas PK HEM and Ketua) can only give or take away roles in their own app. |
| 2 | The directory's address | `auth.umarh.my` (the whiteboard's example) |
| 3 | Its name in the UI | "Akaun Sekolah" on buttons, "Direktori Guru" as the app name |
| 4 | Old passkeys can't move to the new address. OK for teachers to add a passkey again after the switch? | Yes; passwords and authenticator codes move, passkeys are added again |
| 5 | Which roles must use 2FA? | Directory Pentadbir and Pemilik, Laporan Admin and Pemilik, Kawalan Kelas PK HEM, Ketua and Pemilik. A passkey counts as 2FA. |
| 6 | Kehadiran kokurikulum in v1? | No: the directory can register it, but wiring it in comes later (N3) |
| 7 | Groups in the first version? | Yes (whiteboard lists them as "the AD part") |
| 8 | New accounts and resets: temporary password slip (like today's apps) or invite links (whiteboard)? | Slip, because there's no email; links can come later |
| 9 | Which app moves first? | Kawalan Kelas, then Laporan |
| 10 | Same username in both apps but different names | Not linked; goes to the leftovers list for you to sort out |
| 11 | How long to keep each app's old login for rollback | 30 days, then remove it (N1) |
| 12 | How fast must disabling take effect in the apps? | Within 10 minutes (instant logout is N2) |

### 10.3 Other defaults (override freely)

| Question | Default |
| --- | --- |
| Repo | `better-asrama/direktori-guru`, private |
| Database | SQLite at `database/data.db` (`APP_DB_PATH` can name it `identity.db`) |
| Token lifetimes | code 60 s, id/access token 10 min, refresh 14 days idle, directory session 14 days sliding |
| Temp password format | Same as Kawalan Kelas (12 characters from an unambiguous alphabet), expires after 7 days |
| Username rule | `^[a-z0-9._]{3,32}$` |
| Passkey RP ID | The directory's own host, not `umarh.my` |
| Deployment | Dokploy, School project, Dockerfile build, volume at `/app/database`, like Laporan and Kawalan Kelas |
| Licence | Private repo, no licence file (Laporan has one; add MIT if Umar open-sources it) |
