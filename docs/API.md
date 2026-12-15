# Direktori Guru — API contract

**Frozen contract** (see `docs/ORCHESTRATION.md`). Implementers build to this document; a change needs a `CONTRACT_CHANGE`.
SPEC references in brackets.

## 0. Conventions

- JSON only, every route under `/api/`. OIDC endpoints live under `/oidc/` and are served by `oidc-provider`, not Hono.
- Request bodies are validated with Zod via `validate()` (`lib/validate.js`): failures → **422** `{ detail: ZodIssue[] }`.
- Every other error → `{ detail: string, code?: string }`. `detail` is a **Malay sentence** a page can show as-is;
  `code` is a stable machine code for the UI to branch on. Throw with `fail(status, code, detail?)` from
  `lib/errors.js` (default `detail` comes from `ERRORS[code]`).
- Times are UTC ISO-8601 strings. Ids in URLs are the integer row ids (`users.id`, `apps.id`, …) except where noted;
  the OIDC `sub` is never used as a URL id.
- Auth: the directory session cookie `dg_session` (HttpOnly, SameSite=Lax, Path=/, Secure in prod). Opaque 32-byte
  base64url token; DB stores `sha256(token)` hex as `sessions.id`. The token **rotates on every stage change**.
- CSRF: every state-changing `/api/*` request must carry an `Origin` header in `config.allowedOrigins` (`hono/csrf`).
- Body limit 64 KB (`/api/admin/imports/*` 5 MB).
- Middleware (in `middleware/`), used by routes:
  - `loadSession` — global on `/api/*`: sets `c.get('session')` / `c.get('user')` or leaves them `null`.
  - `requireStage(...stages)` — 401 `not_authenticated` without a session; 403 `wrong_stage` if the stage isn't listed.
  - `requireFull` = `requireStage('full')`.
  - `requireDirectoryAdmin` — full + holds `direktori:pentadbir` or `direktori:pemilik` (via `lib/roles.js`) else 403 `forbidden`.
  - `requireAdminArea` — full + directory admin **or** manager of at least one app (F14) else 403 `forbidden`.
  - `rateLimit(...)` — see F6.
- `c.get('user')` shape (only these fields are guaranteed to other code):
  `{ id, sub, username, name, status, mustChangePassword, totpEnabled, hasPasskey }`
- `c.get('session')`: `{ id, userId, stage, amr: string[], createdAt, expiresAt }`.

### Error codes (`lib/errors.js` `ERRORS`)

| code | status | detail (Malay) |
|---|---|---|
| `not_authenticated` | 401 | Sesi anda telah tamat. Sila log masuk semula. |
| `wrong_stage` | 403 | Lengkapkan langkah log masuk dahulu. |
| `forbidden` | 403 | Anda tiada akses ke halaman ini. |
| `csrf` | 403 | Permintaan ditolak. (cross-site or form-like non-GET without an allowed Origin) |
| `not_found` | 404 | Tidak dijumpai. |
| `bad_credentials` | 401 | Nama pengguna atau kata laluan salah. |
| `locked_out` | 429 | Terlalu banyak percubaan. Cuba lagi selepas 15 minit. |
| `temp_expired` | 401 | Kata laluan sementara telah tamat. Minta pentadbir set semula. |
| `bad_totp` | 400 | Kod tidak sah atau sudah digunakan. |
| `bad_backup_code` | 400 | Kod sandaran tidak sah atau sudah digunakan. |
| `passkey_failed` | 400 | Kunci laluan tidak dapat disahkan. Cuba lagi atau guna kata laluan. |
| `bad_password` | 400 | Kata laluan semasa salah. |
| `weak_password` | 422 | Kata laluan mesti sekurang-kurangnya 8 aksara. |
| `same_password` | 422 | Kata laluan baharu mesti berbeza daripada yang lama. |
| `totp_required_by_role` | 409 | Peranan anda memerlukan pengesahan dua langkah. Tambah kunci laluan dahulu sebelum mematikan pengesah. |
| `totp_off` | 409 | Pengesahan dua langkah belum dihidupkan. |
| `totp_already_on` | 409 | Pengesahan dua langkah sudah dihidupkan. |
| `no_access` | 403 | Anda tiada akses ke aplikasi ini. |
| `interaction_expired` | 400 | Permintaan log masuk ini telah tamat. Kembali ke aplikasi dan cuba lagi. |
| `username_taken` | 409 | Nama pengguna ini sudah digunakan. |
| `invalid_username` | 422 | Nama pengguna mesti 3–32 aksara: huruf kecil, nombor, titik atau garis bawah. |
| `last_owner` | 409 | Tidak boleh membuang Pemilik terakhir direktori. |
| `self_lockout` | 409 | Anda tidak boleh melakukan ini pada akaun anda sendiri. |
| `protected_role` | 403 | Hanya Pemilik direktori boleh memberi atau menarik peranan ini. |
| `protected_taken` | 409 | Peranan ini hanya boleh dipegang oleh seorang pengguna. |
| `user_disabled` | 409 | Akaun ini telah dinyahaktifkan. |
| `client_id_taken` | 409 | ID klien ini sudah digunakan. |
| `bad_redirect_uri` | 422 | URI ubah hala mesti https:// yang tepat (atau http://localhost untuk aplikasi pembangunan). |
| `app_no_secret` | 409 | Jana rahsia klien dahulu sebelum mengaktifkan aplikasi ini. |
| `directory_app_readonly` | 403 | Aplikasi Direktori Guru tidak boleh diubah di sini. |
| `role_key_taken` | 409 | Kunci peranan ini sudah digunakan dalam aplikasi ini. |
| `role_in_use` | 409 | Peranan ini masih dipegang oleh pengguna atau kumpulan. Tarik balik dahulu. |
| `import_code_invalid` | 400 | Kod import tidak sah, sudah digunakan atau tamat tempoh. |
| `bundle_wrong_app` | 400 | Fail ini untuk aplikasi lain. |
| `bundle_corrupt` | 400 | Fail import rosak atau kod import salah. |
| `bundle_already_imported` | 409 | Fail ini sudah diimport. |
| `leftover_resolved` | 409 | Rekod ini sudah diselesaikan. |
| `credential_write_refused` | 409 | Kelayakan akaun ini tidak boleh diganti oleh import. Muat semula dan cuba lagi. (import merge: the target account is not `origin = 'import'`, so its credentials are not replaced — D-IMP-1) |
| `name_taken` | 409 | Nama ini sudah digunakan. |
| `invalid_name` | 422 | Nama tidak boleh kosong. |
| `invalid_role` | 422 | Peranan tidak sah. |
| `csv_invalid` | 422 | Fail CSV tidak dapat dibaca. |

## 1. Sign-in stages [F1–F6]

Session `stage` values and what each may call:

| stage | meaning | allowed `/api` calls (others → 403 `wrong_stage`) |
|---|---|---|
| `password_ok` | password right, TOTP on: needs code | `GET /auth/me`, `POST /auth/totp`, `POST /auth/backup-code`, `POST /auth/logout`, `GET /interaction/:uid` |
| `needs_password_change` | temp password, must choose own | `GET /auth/me`, `POST /auth/password-change`, `POST /auth/logout`, `GET /interaction/:uid` |
| `needs_totp_setup` | holds a `requires_2fa` role, no TOTP, no passkey | `GET /auth/me`, `POST /auth/totp-setup/start`, `POST /auth/totp-setup/finish`, `POST /auth/logout`, `GET /interaction/:uid` |
| `full` | signed in | everything their roles allow |

**Order** after a correct password: `password_ok` (if `totp_enabled`) → `needs_password_change` (if
`must_change_password`) → `needs_totp_setup` (if `lib/roles.requires2fa(...)` and no TOTP and no passkey) → `full`.
Passkey sign-in skips TOTP (it is two-factor) but still goes through `needs_password_change` if set.
Each transition **rotates the session token** (new cookie). Intermediate stages live 10 minutes; `full` slides 14 days.
`amr`: `["pwd"]`, `["pwd","otp"]` (TOTP or backup code or forced TOTP setup) or `["hwk","user"]` (passkey).

## 2. `/api/auth` — sign-in [F1–F6]

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/auth/me` | — | `200 Me` (below) | 401 `not_authenticated` |
| `POST /api/auth/password` | `{ username, password }` | `200 { stage }` + cookie | 401 `bad_credentials` (unknown user, wrong password, disabled — same message, equal timing), 401 `temp_expired`, 429 `locked_out` |
| `POST /api/auth/totp` | `{ code }` (6 digits) | `200 { stage }` | 400 `bad_totp`, 429 `locked_out` |
| `POST /api/auth/backup-code` | `{ code }` | `200 { stage }` | 400 `bad_backup_code`, 429 `locked_out` |
| `POST /api/auth/password-change` | `{ newPassword }` | `200 { stage }` | 422 `weak_password` / `same_password` |
| `POST /api/auth/totp-setup/start` | — | `200 { secret, uri, qr }` (qr = PNG data URL) | — |
| `POST /api/auth/totp-setup/finish` | `{ code }` | `200 { stage, backupCodes: string[] }` | 400 `bad_totp` |
| `POST /api/auth/options/passkey` | — | `200 { options }` (`PublicKeyCredentialRequestOptionsJSON`, discoverable, no allowCredentials) | 429 `locked_out` |
| `POST /api/auth/passkey` | `{ response }` (`AuthenticationResponseJSON`) | `200 { stage }` + cookie | 400 `passkey_failed`, 429 `locked_out` |
| `POST /api/auth/logout` | — | `200 { ok: true }`, cookie cleared, session row deleted | — |

`Me`:
```json
{
  "stage": "full",
  "amr": ["pwd", "otp"],
  "user": {
    "id": 7, "sub": "u_7Hq2…", "username": "ahmad.zaki", "name": "Ahmad Zaki bin Ali",
    "mustChangePassword": false, "totpEnabled": true, "hasPasskey": false,
    "requires2fa": true, "showPasskeyNudge": true
  },
  "admin": { "directory": true, "owner": false, "apps": ["kawalan-kelas"] }
}
```
For non-`full` stages `admin` is `{ "directory": false, "owner": false, "apps": [] }`.
`admin.apps` = client_ids (excluding `direktori`) where the user holds a `manages_app` role; `admin.directory` =
holds `direktori:pentadbir` or `direktori:pemilik`; `admin.owner` = holds `direktori:pemilik`.

Rate limits [F6]: failed password attempts count per username (5 / 15 min) and per IP (20 / 15 min) in the
in-memory limiter (`lib/rate-limit.js`, one Node process; counters reset on restart); reaching either locks that bucket for 15 minutes (429 `locked_out`, even with the right
password). TOTP/backup-code failures count against the same username bucket. A success resets the username bucket.

Temp passwords [F5]: `must_change_password=1` + `temp_password_expires_at`. After expiry a correct temp password
returns 401 `temp_expired`.

Rehash: after a correct password, if the stored PHC parameters differ from the directory's defaults, the hash is
replaced (`lib/passwords.needsRehash`). [trap 10]

## 3. `/api/interaction/:uid` — OIDC interaction [F7, F9]

The provider sends every `/oidc/auth` to `GET /api/interaction/<uid>` (its `interactions.url`), which answers
**303 → `${ORIGIN}/log-masuk?uid=<uid>`**. The provider's `_interaction` cookie is path-scoped to
`/api/interaction/<uid>`, so every call that needs it lives under that path (D-OIDC-3). The SPA calls:

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/interaction/:uid` | — | `303` to `/log-masuk?uid=:uid` (browser navigation from the provider) | |
| `GET /api/interaction/:uid/details` | — | `200 { uid, client: { clientId, name }, session: 'none'\|'partial'\|'full', canFinish: boolean, noAccess: boolean, user: { name, username } \| null }` | 400 `interaction_expired` |
| `POST /api/interaction/:uid/finish` | — | `200 { redirectTo }` (absolute URL back into `/oidc/auth/...`) | 401 `not_authenticated` (no full session), 403 `no_access`, 400 `interaction_expired` |
| `POST /api/interaction/:uid/abort` | — | `200 { redirectTo }` (app receives `error=access_denied`) | 400 `interaction_expired` |

- `canFinish` = full session **and** the user has ≥ 1 role in that client. When true the SPA posts `/finish`
  immediately and navigates to `redirectTo` — that is SSO [F7]; the user never sees the form.
- `noAccess` = full session but no role in the client → SPA shows **Tiada akses** [screen 2].
- With no/partial session the SPA shows the sign-in form; after the user reaches `full` it posts `/finish`.
- `/finish` re-checks everything server-side; it never trusts the provider's own session [trap 5].
- `/finish` and `/abort` use `provider.interactionResult()` (not `interactionFinished`) and return the URL as JSON;
  `/finish` must also check that the interaction's uid equals `:uid` and never finish by uid without the cookie.
- Logout (`/oidc/session/end`) is handled by the provider: its `logoutSource` renders a small Malay page that
  auto-submits `logout=yes`; a `provider.use()` post-middleware on route `end_session` (status 200) deletes the
  directory session. RP-initiated logout does **not** revoke offline grants, so apps revoke their refresh token at
  `/oidc/token/revocation` before redirecting to end-session (client kit). The SPA route `/log-keluar` is for
  signing out of the directory itself (calls `POST /api/auth/logout`).

## 4. `/api/me` — Keselamatan akaun [F11]  (all `requireFull`)

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/me/security` | — | `200 Security` | |
| `POST /api/me/password` | `{ currentPassword, newPassword }` | `200 { ok }` — other sessions of this user deleted | 400 `bad_password`, 422 `weak_password`/`same_password` |
| `POST /api/me/passkeys/options` | — | `200 { options }` (`PublicKeyCredentialCreationOptionsJSON`) | |
| `POST /api/me/passkeys` | `{ response, deviceName? }` | `201 Passkey` | 400 `passkey_failed` |
| `PATCH /api/me/passkeys/:id` | `{ deviceName }` | `200 Passkey` | 404 |
| `DELETE /api/me/passkeys/:id` | — | `200 { ok }` | 409 `totp_required_by_role` (last passkey, TOTP off, role requires 2FA), 404 |
| `POST /api/me/totp/setup` | — | `200 { secret, uri, qr }` | 409 `totp_already_on` |
| `POST /api/me/totp/enable` | `{ code }` | `200 { backupCodes }` | 400 `bad_totp` |
| `POST /api/me/totp/disable` | `{ password }` | `200 { ok }` | 400 `bad_password`, 409 `totp_required_by_role` |
| `POST /api/me/backup-codes` | `{ password }` | `200 { backupCodes }` (replaces all) | 400 `bad_password`, 409 `totp_off` |
| `GET /api/me/sessions` | — | `200 { items: Device[] }` | |
| `DELETE /api/me/sessions/:id` | — | `200 { ok }` (`:id` = `Device.id`) | 404 |
| `POST /api/me/sessions/end-others` | — | `200 { ended: n }` | |
| `POST /api/me/passkey-nudge/dismiss` | — | `200 { ok }` | |

```
Security = { passwordChangedAt, totpEnabled, backupCodesRemaining, requires2fa, canDisableTotp,
             passkeys: Passkey[] }
Passkey  = { id, deviceName, createdAt, lastUsedAt }
Device   = { id, current: boolean, deviceName, userAgent, ip, createdAt, lastSeenAt }
```
`Device.id` is the session row id (sha256 hex of the token); `deviceName` is derived from the user agent
(`lib/webauthn.deviceNameFromUA`). Backup codes: 10 codes `xxxx-xxxx`, shown once.

## 5. `/api/launcher` — Laman utama [F10]  (`requireFull`)

`GET /api/launcher` → `200 { apps: Tile[], showPasskeyNudge: boolean }`
`Tile = { clientId, name, homeUrl, icon, role: { key, label } }` — only **active**, non-directory apps where the
user's effective roles (direct ∪ groups) are non-empty; `role` = highest rank. Sorted by name.

## 6. `/api/admin` — Pentadbiran

Access rules (server-side, via `lib/roles.js`; hiding a tab is not access control) [F12–F16, §6, trap 16]:
- **Directory admin** (`direktori:pentadbir` or `direktori:pemilik`): everything below.
- **App manager** (holds a `manages_app` role of an app other than `direktori`): only `GET /admin/users`,
  `GET /admin/users/:id`, `GET /admin/users/:id/roles`, `PUT /admin/users/:id/roles/:clientId` for **their** apps'
  **non-protected** roles, and `GET /admin/apps` (their apps only). Everything else → 403 `forbidden`.
- Granting/revoking a **protected** role: only `direktori:pemilik` → else 403 `protected_role`. At most one holder
  per app → 409 `protected_taken`. Protected roles can't be mapped to groups (422).
- Refusals [trap 16]: removing the last `direktori:pemilik` → 409 `last_owner`; disabling yourself or removing your
  own `pentadbir`/`pemilik` → 409 `self_lockout`.
- Every change writes `audit_log` in the same transaction (`queries/audit.writeAudit(tx, …)`).

### 6.1 Users [F12, F13, F20, F21]

| Method & path | Who | Body / query | Success | Errors |
|---|---|---|---|---|
| `GET /api/admin/users` | admin area | `?q=&status=active\|disabled&app=<clientId>&role=<roleKey>&group=<groupId>&page=1&pageSize=50` | `200 { items: UserRow[], total, page, pageSize }` | |
| `POST /api/admin/users` | dir admin | `{ name, username, staffNo?, phone? }` | `201 { user: UserRow, slip: Slip }` | 409 `username_taken`, 422 `invalid_username` |
| `GET /api/admin/users/:id` | admin area | — | `200 { user: UserRow, groups: [{ id, name }], links: [{ clientId, legacyUserId }] }` | 404 |
| `PATCH /api/admin/users/:id` | dir admin | `{ name?, username?, staffNo?, phone? }` | `200 { user: UserRow }` | 409, 422 |
| `POST /api/admin/users/:id/disable` | dir admin | — | `200 { user }` — deletes all sessions, revokes all grants + refresh tokens [F20] | 409 `self_lockout`, `last_owner` |
| `POST /api/admin/users/:id/enable` | dir admin | — | `200 { user }` | |
| `POST /api/admin/users/:id/reset-password` | dir admin | — | `200 { slip: Slip }` — sets temp password (7 days), deletes the user's sessions | 409 `self_lockout` |
| `POST /api/admin/users/:id/reset-2fa` | dir admin | — | `200 { ok }` — removes TOTP, backup codes, passkeys; deletes sessions | 409 `self_lockout` |
| `GET /api/admin/users/:id/roles` | admin area | — | `200 { apps: RolesPanelApp[] }` | 404 |
| `PUT /api/admin/users/:id/roles/:clientId` | see rules | `{ roleKey: string \| null }` | `200 { app: RolesPanelApp }` — replaces the user's **direct** role in that app | 403 `forbidden`/`protected_role`, 409 `protected_taken`/`last_owner`/`self_lockout`, 404 |
| `POST /api/admin/users/csv/preview` | dir admin | `{ csv: string }` | `200 { rows: CsvRow[], valid, invalid }` | 422 `csv_invalid` |
| `POST /api/admin/users/csv/import` | dir admin | `{ csv: string }` | `201 { created: Slip[], skipped: CsvRow[] }` (only valid rows are created) | 422 `csv_invalid` |

```
UserRow = { id, sub, username, name, staffNo, phone, status: 'active'|'disabled', totpEnabled, passkeyCount,
            mustChangePassword, lastLoginAt, createdAt, disabledAt,
            roles: [{ clientId, appName, roleKey, label, source: 'direct'|'group' }] }
Slip    = { name, username, tempPassword, expiresAt, address }   // address = config.origin
RolesPanelApp = { clientId, name, canEdit: boolean,
                  options: [{ key, label, rank, protected, requires2fa }],
                  direct: string | null,                          // direct role key (or null)
                  inherited: [{ key, label, group: { id, name } }],
                  effective: string | null }                      // highest-rank key, direct ∪ groups
CsvRow  = { line, name, username, staffNo, phone, errors: string[] }  // errors in Malay
```
For app managers, `GET /admin/users/:id/roles` returns only their apps; `UserRow.roles` is filtered to their apps.
CSV [F17]: header `nama,nama_pengguna,no_staf,telefon`; `;` or `,` (sniffed from the header line, BOM stripped);
duplicates inside the file and existing usernames are row errors.

### 6.2 Groups [F15]  (dir admin)

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/admin/groups` | — | `200 { items: Group[] }` | |
| `POST /api/admin/groups` | `{ name, description? }` | `201 { group: Group }` | 409 (name taken) |
| `GET /api/admin/groups/:id` | — | `200 { group: Group, members: [{ id, name, username, status }] }` | 404 |
| `PATCH /api/admin/groups/:id` | `{ name?, description? }` | `200 { group }` | 409, 404 |
| `DELETE /api/admin/groups/:id` | — | `200 { ok }` | 404 |
| `POST /api/admin/groups/:id/members` | `{ userIds: number[] }` | `200 { group }` (adds) | 404 |
| `DELETE /api/admin/groups/:id/members/:userId` | — | `200 { group }` | 404 |
| `PUT /api/admin/groups/:id/roles` | `{ appRoleIds: number[] }` | `200 { group }` (replaces mapping) | 422 (protected role), 404 |

`Group = { id, name, description, memberCount, roles: [{ appRoleId, clientId, appName, roleKey, label }] }`

### 6.3 Apps / clients [F16]

| Method & path | Who | Body | Success | Errors |
|---|---|---|---|---|
| `GET /api/admin/apps` | admin area | — | `200 { items: App[] }` (managers: their apps only, no secrets info changes) | |
| `POST /api/admin/apps` | dir admin | `{ clientId, name, homeUrl, redirectUris: string[], postLogoutRedirectUris: string[], icon?, dev? }` | `201 { app: App, clientSecret }` — active, secret shown **once**, stored as sha256 | 409 `client_id_taken`, 422 `bad_redirect_uri` |
| `PATCH /api/admin/apps/:id` | dir admin | same fields minus `clientId`, all optional | `200 { app }` | 422 |
| `POST /api/admin/apps/:id/secret` | dir admin | — | `200 { clientSecret }` — generates/rotates; old secret stops working | |
| `POST /api/admin/apps/:id/activate` | dir admin | — | `200 { app }` | 409 `app_no_secret` |
| `POST /api/admin/apps/:id/deactivate` | dir admin | — | `200 { app }` — revokes the app's grants | |
| `POST /api/admin/apps/:id/roles` | dir admin | `{ key, label, rank, requires2fa, managesApp }` | `201 { role: AppRole }` | 409, 422 |
| `PATCH /api/admin/apps/:id/roles/:roleId` | dir admin | `{ label?, rank?, requires2fa?, managesApp? }` | `200 { role }` | |
| `DELETE /api/admin/apps/:id/roles/:roleId` | dir admin | — | `200 { ok }` | 409 `protected_role` / `role_in_use` (held by a user or mapped by a group) |

On the `direktori` app every mutation above returns 403 `directory_app_readonly`. Role create: 409 `role_key_taken`; key `^[a-z0-9_-]{2,40}$`, rank integer 0–100. PATCH/DELETE of a protected role: 409 `protected_role` (status overridden; elsewhere `protected_role` is 403).

```
App     = { id, clientId, name, homeUrl, redirectUris, postLogoutRedirectUris, icon, dev, active,
            isDirectory, hasSecret, userCount, roles: AppRole[] }
AppRole = { id, key, label, rank, requires2fa, managesApp, protected }
```
Redirect URIs [trap 12]: exact `https://` URLs (no wildcard, no fragment); `http://localhost:<port>/…` or
`http://127.0.0.1:<port>/…` only when `dev` is true. The `direktori` app can't be edited into a client.
`clientId`: `^[a-z0-9-]{3,40}$`. `icon`: a lucide icon name (kebab-case) or null.

### 6.4 Audit log [F19]  (dir admin)

`GET /api/admin/audit?user=<id>&app=<clientId>&action=<action>&from=<iso date>&to=<iso date>&page=1&pageSize=50`
→ `200 { items: AuditRow[], total, page, pageSize }` newest first. `from`/`to` are `YYYY-MM-DD` in
Asia/Kuala_Lumpur, converted to UTC bounds server-side. Actions are listed in §8.
`AuditRow = { id, at, actorId, actorName, action, targetType, targetId, app: { clientId, name } | null, ip, detail }`

### 6.5 Import from a built app [F18]  (dir admin)

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/admin/imports/codes` | `{ clientId }` | `201 { code, expiresAt }` — 32 random bytes base64url, shown once, valid 60 min, single use | 404 |
| `POST /api/admin/imports/preview` | `{ clientId, code, bundle }` | `200 ImportPreview` (does not consume the code) | 400 `import_code_invalid`/`bundle_wrong_app`/`bundle_corrupt`, 409 `bundle_already_imported`, 429 |
| `POST /api/admin/imports/confirm` | `{ clientId, code, bundle }` | `201 { importId, summary: ImportSummary }` — consumes the code | same |
| `GET /api/admin/imports` | — | `200 { items: [{ id, clientId, appName, at, importedBy: { id, name } \| null, summary: ImportSummary }] }` | |
| `GET /api/admin/import-leftovers` | `?status=open\|resolved\|all` | `200 { items: Leftover[] }` | |
| `POST /api/admin/import-leftovers/:id/link` | `{ userId }` | `200 { leftover }` — links legacy id to that user (user_app_links) and grants the legacy role | 409 `leftover_resolved` |
| `POST /api/admin/import-leftovers/:id/create` | `{ username? }` (required when the legacy username is invalid/taken) | `200 { leftover, user: UserRow }` — new account keeping the imported password hash and TOTP | 409, 422 |
| `POST /api/admin/import-leftovers/:id/ignore` | — | `200 { leftover }` | 409 |

`bundle` is the file's text content (the `{ v, salt, iv, tag, data }` JSON; see `docs/IMPORT_FORMAT.md`).
Import-code attempts are rate limited: 10 per IP per hour.
```
ImportPreview = { clientId, exportedAt, counts: { new, linked, merged, leftover },
                  rows: [{ legacyId, username, name, role, disabled,
                           outcome: 'new'|'linked'|'merged'|'leftover',
                           reason: 'name_mismatch'|'invalid_username'|'duplicate'|null,
                           user: { id, username, name } | null }] }
ImportSummary = ImportPreview.counts & { totpSourceChanged: [{ userId, username, name, keptFrom: clientId }],
                passwordKeptFrom: [{ userId, username, keptFrom: clientId }] }
Leftover = { id, importId, clientId, appName, legacyUserId, legacyUsername, legacyName, legacyRole, reason,
             resolvedAt, resolvedBy: { id, name } | null,
             resolution: 'linked' | 'created' | 'ignored' | null,
             resolvedUser: { id, username, name } | null }   // the user linked/created
```
Outcomes [trap 8]: **new** = username unknown to the directory → account created (hash, TOTP, role, link);
**linked** = same username already in the directory with an equal normalised name and no link to this app yet →
link + role, the directory keeps its credentials when the account was created in the directory;
**merged** = linked to an account that itself came from another app's import → keep the hash with the newer
`password_changed_at`, and TOTP from the same source as the kept password; **leftover** = name mismatch, invalid
username, or duplicate (two bundle rows mapping to one user, or the username already linked for this app).

## 7. OIDC (provider) [F8, F9]

Issuer `config.issuer`. Discovery `/.well-known/openid-configuration`. Endpoints: `/oidc/auth`, `/oidc/token`,
`/oidc/me` (userinfo), `/oidc/jwks`, `/oidc/session/end`, `/oidc/token/revocation`.
Code flow + PKCE S256 only; `client_secret_basic` (default) or `client_secret_post`; scopes `openid profile offline_access roles`.
Client secrets: 32 random bytes base64url, shown once; stored as `sha256` hex in `apps.secret_hash`; the provider's
`Client.prototype.compareClientSecret` is overridden to compare hashes (D-OIDC-6). Refresh tokens are issued to
every client allowed `refresh_token` (no `prompt=consent` needed) and are not bound to the provider session.

Claims (id_token and `/oidc/me`), per requesting client only [trap 1]:

| claim | scope | value |
|---|---|---|
| `sub` | openid | `users.sub` |
| `preferred_username`, `name` | profile | |
| `role` | roles | highest-rank role key **in this client** |
| `roles` | roles | all role keys in this client, by rank desc |
| `legacy_id` | roles | `user_app_links.legacy_user_id` for this client, or absent |
| `amr` | openid | from the directory session at finish time |

No code is issued when the user has no role in the client; a refresh for a disabled user, a revoked grant, or a
user who lost every role in the client fails with `invalid_grant`.

## 8. Audit actions

`login.success`, `login.failed`, `login.locked`, `login.passkey`, `login.totp_failed`, `logout`,
`oidc.signin` (app_id = client), `oidc.denied` (no role), `password.changed`, `totp.enabled`, `totp.disabled`,
`backup_codes.regenerated`, `passkey.added`, `passkey.removed`, `session.ended`,
`user.created`, `user.updated`, `user.disabled`, `user.enabled`, `user.password_reset`, `user.2fa_reset`,
`role.granted`, `role.revoked`, `group.created`, `group.updated`, `group.deleted`, `group.member_added`,
`group.member_removed`, `group.roles_changed`, `app.created`, `app.updated`, `app.secret_rotated`,
`app.activated`, `app.deactivated`, `app.role_created`, `app.role_updated`, `app.role_deleted`,
`import.code_created`, `import.completed`, `leftover.linked`, `leftover.created`, `leftover.ignored`,
`csv.imported`, `owner.reset` (break-glass script).
`detail` never contains passwords, codes, secrets, tokens or bundle contents [§6].
