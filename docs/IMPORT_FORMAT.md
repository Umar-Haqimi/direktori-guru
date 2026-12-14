# Import bundle format — `direktori-import/1`

**Frozen contract.** Produced by `client-kit/scripts/export-kawalan-kelas.js` / `client-kit/scripts/export-laporan.js` (one per app, D-IMP-1; run inside that app's container),
consumed by `lib/bundle.js` + `routes/admin/imports.js` in the directory. SPEC §2.1 "Import bundle format", traps 2, 8, 9.

## 1. Import code

- Created by a directory admin: Pentadbiran → Import → "Kod import baharu" (`POST /api/admin/imports/codes`).
- 32 random bytes, shown **once** as base64url without padding (43 characters).
- Stored as `sha256(code string, UTF-8)` hex in `import_codes.code_hash`, with the target `app_id`,
  `expires_at` = now + 60 min, `used_at` set when an import is confirmed (single use).

## 2. Plaintext (never written to disk)

```json
{
  "format": "direktori-import/1",
  "app": "kawalan-kelas",
  "exported_at": "2026-12-20T02:15:00.000Z",
  "users": [
    {
      "legacy_id": 12,
      "username": "ahmad.zaki",
      "name": "Ahmad Zaki bin Ali",
      "role": "pkhem",
      "disabled": false,
      "password_hash": "$argon2id$v=19$m=19456,t=2,p=1$…$…",
      "password_changed_at": "2026-11-02T08:00:00.000Z",
      "must_change_password": false,
      "totp_secret": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
      "totp_last_step": 58900123
    }
  ]
}
```

| field | type | notes |
|---|---|---|
| `format` | `"direktori-import/1"` | exact |
| `app` | string | the client_id the bundle is for (`kawalan-kelas`, `laporan`); must equal the app chosen in the UI |
| `exported_at` | ISO-8601 UTC | |
| `users[].legacy_id` | positive integer | the app's `users.id` |
| `users[].username` | string | as stored (not re-validated by the script) |
| `users[].name` | string | Kawalan Kelas `users.name`; Laporan `users.full_name` |
| `users[].role` | string | the app's `users.role` (equals a seeded role key) |
| `users[].disabled` | boolean | Kawalan Kelas `users.disabled`; Laporan always `false` (no flag) |
| `users[].password_hash` | string | argon2id PHC as stored |
| `users[].password_changed_at` | ISO string | |
| `users[].must_change_password` | boolean | |
| `users[].totp_secret` | base32 string \| null | **decrypted** with the app's key; `null` unless `totp_enabled=1` |
| `users[].totp_last_step` | integer \| null | |

Not exported: passkeys (bound to the old RP ID, trap 2), backup codes (HMACs keyed per app), sessions.

## 3. Encryption

```
ikm   = base64url-decode(import code)            // 32 bytes
salt  = 16 random bytes
key   = HKDF-SHA256(ikm, salt, info = "direktori-import/1" (UTF-8), L = 32)
iv    = 12 random bytes
ct, tag = AES-256-GCM(key, iv, plaintext = UTF-8 JSON above, no AAD)   // tag 16 bytes
file  = JSON { "v": 1, "salt": b64url(salt), "iv": b64url(iv), "tag": b64url(tag), "data": b64url(ct) }
```
base64url is RFC 4648 §5 without padding. The file is UTF-8 JSON, conventionally named `<client_id>.bundle`.

## 4. Directory-side checks (in order)

1. Import code exists for that app, unexpired, unused → else `import_code_invalid` (failed attempts rate limited 10/IP/hour). Checked first so nothing untrusted is parsed without a valid code (D-IMP-1).
2. File parses as `{ v: 1, salt, iv, tag, data }` with base64url strings of the right lengths → else `bundle_corrupt`.
3. GCM decrypt succeeds → else `bundle_corrupt` (wrong code or tampered file look the same).
4. Plaintext validates against the Zod schema in `lib/bundle.js`, then the directory's own row checks → else `bundle_corrupt`: every `password_hash` passes `parsePhc` with bounded argon2 parameters (m ≤ 131072 KiB, t ≤ 10, p ≤ 8) and ≤ 255 chars; every `password_changed_at` is a valid date not later than now + 5 min (stored normalised as ISO); `name` non-empty; field lengths within the MySQL columns; `legacy_id` ≤ 2^31−1; `totp_last_step` ≤ the current step; at most 5000 users.
5. `plaintext.app` equals the chosen app's client_id → else `bundle_wrong_app`.
6. `sha256(file text)` not already in `imports` for that app → else `bundle_already_imported`.
7. TOTP secrets are re-encrypted with `config.keys.totp` **immediately** (trap 9); nothing from the bundle is logged.

## 5. App-side key handling (export script)

| app | users table columns | TOTP at rest | decrypt |
|---|---|---|---|
| Kawalan Kelas (`12c8883`) | `id, username, name, role, disabled, password_hash, password_changed_at, must_change_password, totp_secret_enc, totp_enabled, totp_last_step` | `v1.<iv>.<tag>.<ct>` (dot-separated base64url), AES-256-GCM, key = HKDF-SHA256(base64-decode(`APP_SECRET`), salt = empty, info = `kk-totp-v1`, 32) | `lib/secrets.js:5-24`, `lib/keys.js:7` |
| Laporan (`e02cd2d`) | `id, username, full_name, role, password_hash, password_changed_at, must_change_password, totp_secret_enc, totp_enabled, totp_last_step` (no `disabled`) | `v1:<iv>:<tag>:<ct>` (colon-separated base64url), AES-256-GCM, key = base64-decode(`APP_SECRET_KEY`) (exactly 32 bytes, no KDF) | `auth/totp.js:109-141` |

Golden vectors for both formats are in `tests/vectors/kawalan-kelas.json` and `tests/vectors/laporan.json`;
a fixed bundle is in `tests/vectors/bundle.json` (`docs/VECTORS.md`).
