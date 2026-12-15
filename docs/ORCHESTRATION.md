# Orchestration — spec-swarm build of SPEC.md

Integration branch: `swarm/integration`. Worktrees: `.swarm/wt/<id>` on branches `swarm/<id>`.
Build: `npm run build`. Tests: `npm test` (= `npm run test:server` + `npm test -w frontend`).
Node 26 (`.nvmrc`); in this container `/opt/node22` points at Node 26.15.0.

Model routing (user instruction, 14 Dec 2026): **every implementer, researcher and per-task reviewer runs on
Sonnet**. Opus only for the big reviews: T8, T10, T11, T13 (security-critical) and the final acceptance verifier.

## Frozen contracts (read, never edit — propose `CONTRACT_CHANGE`)

`package.json`, `frontend/package.json`, `config.js`, `db.js`, `app.js`, `server.js`, `lib/db-adapter.js`,
`lib/validate.js`, `lib/errors.js`, `lib/_stub.js`, `queries/audit.js`, `oidc/revoke.js` (signatures),
`middleware/auth.js` (export names + docs/API.md behaviour), every `lib/*.js` stub's export names and signatures,
`docs/API.md`, `docs/IMPORT_FORMAT.md`, `tests/vectors/**`, `tests/contracts/**`,
`frontend/vite.config.js`, `frontend/index.html`, `frontend/components.json`, `frontend/src/main.jsx`,
`frontend/src/App.jsx`, `frontend/src/routes.jsx`, `frontend/src/api/client.js`, `frontend/src/api/session.js`,
`frontend/src/copy/common.js`, `frontend/src/index.css`, `frontend/src/lib/**`, `frontend/src/hooks/**`,
`frontend/src/components/ui/**`, `frontend/src/components/common/**`, `frontend/src/test/setup.js`.

Dependencies: a task that needs a new npm package returns `CONTRACT_CHANGE` (the orchestrator installs it).
A task **owning** a stub file replaces its body but keeps the exported names/signatures.

## Tasks

| id | goal | spec | depends | owns | review | done when |
|---|---|---|---|---|---|---|
| T1 | Port crypto libs: passwords, secrets, totp, rate-limit | §2.1, §2.3, trap 9–10, F6 | — | `lib/passwords.js`, `lib/secrets.js`, `lib/totp.js`, `lib/rate-limit.js`, `tests/lib/crypto/**` | sonnet | both apps' PHC vectors verify + rehash flag; RFC 6238 vectors; KK ported tests green |
| T2 | Port WebAuthn wrapper | §2.3, trap 3, F2 | — | `lib/webauthn.js`, `tests/lib/webauthn/**` | sonnet | options/verify with a software authenticator; RP ID from config |
| T3 | Domain libs: roles, names, bundle + role queries | §2.1 roles, trap 1, 8, §7.1 | — | `lib/roles.js`, `lib/names.js`, `lib/bundle.js`, `queries/roles.js`, `tests/lib/domain/**` | sonnet | names + bundle vectors; role matrix unit tests |
| T4 | Sign-in + teacher frontend | §4 screens 1–4, 6, F1–F11 UI | — | `frontend/src/pages/auth/**`, `pages/home/**`, `pages/security/**`, `components/layout/**`, `copy/{auth,home,security}.js`, `api/{auth,me,launcher}.js` | sonnet | vitest: sign-in happy path (password→TOTP→app), passkey cancel, no-access, launcher |
| T5 | Admin frontend: shell, Pengguna, roles panel, slip, CSV | §4 screen 5, F12–F14, F17 | — | `frontend/src/pages/admin/AdminLayout.jsx`, `pages/admin/users/**`, `components/admin/**`, `copy/adminUsers.js`, `api/adminUsers.js` | sonnet | vitest: add teacher + slip, grant role |
| T6 | Admin frontend: Kumpulan, Aplikasi, Log audit | F15, F16, F19 | — | `frontend/src/pages/admin/{groups,apps,audit}/**`, `copy/adminRest.js`, `api/{adminGroups,adminApps,adminAudit}.js` | sonnet | vitest: create app shows secret once |
| T7 | Import frontend | §4 screen 5 import, F18 | — | `frontend/src/pages/admin/import/**`, `copy/import.js`, `api/imports.js` | sonnet | vitest: code → upload → preview → confirm |
| T8 | Sign-in core API: sessions, middleware, password/TOTP/backup/passkey/forced steps, lockout | F1–F6, §6, trap 16 (partial) | T1 T2 T3 | `middleware/**`, `routes/auth.js`, `queries/users.js`, `queries/sessions.js`, `queries/credentials.js`, `tests/auth/**` | **opus** | every row of API §1–2; equal-timing; lockout; temp expiry; forced TOTP; token rotation |
| T9 | Keselamatan + launcher API | F10, F11 | T8 | `routes/me.js`, `routes/launcher.js`, `queries/security.js`, `tests/me/**` | sonnet | API §4–5 incl. 409 `totp_required_by_role` |
| T10 | OIDC provider + interactions + revoke | F7–F9, F20 (revoke), traps 1, 4, 5, 12, 14, 15 | T8 | `oidc/**`, `routes/interaction.js`, `queries/oidc.js`, `tests/oidc/**` | **opus** | P0 role isolation; full flow through `server.js`; SSO; refresh `invalid_grant` after revoke; https discovery |
| T11 | Admin API: users, roles panel, groups, CSV, owner protections | F12–F15, F17, F20, F21, §6 | T8 T3 | `routes/admin/users.js`, `routes/admin/groups.js`, `queries/admin-users.js`, `queries/groups.js`, `tests/admin/users/**` | **opus** | P0 admin authorisation; trap 16 refusals; disable → `revokeUser` |
| T12 | Admin API: apps/clients, audit list; owner scripts | F16, F19, F21 | T8 T3 | `routes/admin/apps.js`, `routes/admin/audit.js`, `queries/apps.js`, `queries/audit-list.js`, `scripts/**`, `tests/admin/apps/**` | sonnet | exact redirect URIs; secret once + rotate; break-glass script |
| T13 | Import backend + export script | F18, traps 2, 8, 9 | T10 T11 | `routes/admin/imports.js`, `queries/imports.js`, `client-kit/scripts/**`, `tests/import/**` | **opus** | fixture counts new/linked/merged/leftover; re-import refused; both apps' TOTP formats decrypt |
| T14 | Client kit (`directory-client.js`) | §5.4, traps 6, 7, 13 | T10 | `client-kit/lib/**`, `client-kit/README.md`, `tests/client-kit/**` | sonnet | in-process directory: start→callback→recheck ok/signed_out/unreachable |
| T15 | Migration guides + cutover runbook | F22, §5.4 | T13 T14 | `docs/CLIENT_GUIDE.md`, `docs/MIGRATE-KAWALAN.md`, `docs/MIGRATE-LAPORAN.md`, `docs/CUTOVER.md`, `client-kit/README.md` | sonnet | real file names in both apps |
| T16 | Hardening + release files | §6, M8, §9 | T9 T10 T11 T12 T13 | `tests/hardening/**`, `Dockerfile`, `.dockerignore`, `.env.example`, `README.md`, `docs/DEVICE_TEST.md`, follow-ups: `routes/admin/imports.js`, `tests/import/**`, `frontend/src/pages/admin/apps/validate.js`, `frontend/src/pages/admin/apps/*.test.jsx`, `frontend/src/copy/auth.js`, `frontend/src/pages/auth/NoAccessPage.jsx` | sonnet | log hygiene test; prod boot refusals; npm audit clean |

| T17 | Review follow-ups (non-blocking items from W2–W3 reviews) | §6, D-OIDC-15 | T8–T12 | `middleware/limits.js`, `routes/me.js`, `routes/admin/apps.js`, `queries/oidc.js`, `frontend/src/pages/auth/**`, `frontend/src/api/auth.js`, `tests/me/**`, `tests/admin/apps/**`, `tests/auth/**`, `tests/oidc/**` | sonnet | listed items each tested |
| T18 | Final fixes: logout cookie flags, CSRF JSON tests, per-app export command in import UI | §6, D-API-4, D-IMP-1 | T16 | `middleware/auth.js`, `tests/hardening/**`, `frontend/src/pages/admin/import/ImportPage.jsx`, `frontend/src/pages/admin/import/import.test.jsx`, `frontend/src/copy/import.js` | sonnet | 0 todo tests; import page shows per-app command |

## Waves

| wave | tasks | parallel |
|---|---|---|
| W1 | T1, T2, T3, T4, T5, T6, T7 | 7 |
| W2 | T8 | 1 |
| W3 | T9, T10, T11, T12 | 4 |
| W4 | T13, T14, T17 | 3 |
| W5 | T15, T16 | 2 |
| W6 | T18 | 1 |
| — | acceptance verifier (opus) | |

## Status

| id | status |
|---|---|
| T1–T7 | merged (W1; T1, T5, T7 needed 1 retry each) |
| T8 | merged (W2; 2 retries — concurrency-safe rate limits) |
| T9, T12 | merged (W3, first attempt) |
| T11 | merged (W3; 1 retry — MySQL LIKE escape) |
| T10 | merged (W3; 2 retries — shared-PC logout, response modes, forced-2FA SPA race) |
| T17 | merged (W4, first attempt) |
| T14 | merged (W4; 1 retry — proxy redirect_uri, resilient logout, pending storage) |
| T13 | merged (W4; 2 retries — import account takeover, directory-origin merge, PHC DoS, group-role shield) |
| T15 | merged (W5; 1 retry — Laporan v2 migration skipped on fresh DB, accounts guard, /start limits) |
| T16 | merged (W5; 1 retry — log-hygiene and prod-boot secret coverage) |
| T18 | merged (W6; 1 retry — made-up export script fallback in the import page) |
| Phase 5 | acceptance verified (11 PASS, 2 not verifiable here, 0 FAIL) |
