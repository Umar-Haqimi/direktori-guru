# Direktori Guru — Direktori Akaun & Peranan Guru

[![Hono](https://img.shields.io/badge/Backend-Hono-E36002?style=flat-square&logo=hono&logoColor=white)](https://hono.dev)
[![Node.js](https://img.shields.io/badge/Node.js-24.7%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![React](https://img.shields.io/badge/Frontend-React%2019-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Vite](https://img.shields.io/badge/Bundler-Vite-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev)
[![shadcn/ui](https://img.shields.io/badge/Design-shadcn%2Fui-000000?style=flat-square&logo=shadcnui&logoColor=white)](https://ui.shadcn.com)
[![OIDC](https://img.shields.io/badge/Protocol-OpenID%20Connect-F78C40?style=flat-square&logo=openid&logoColor=white)](https://openid.net/connect/)
[![Database](https://img.shields.io/badge/Database-SQLite%20%7C%20MySQL-003B57?style=flat-square)](https://sqlite.org)
[![Tests](https://img.shields.io/badge/Tests-node%3Atest%20%2B%20vitest-brightgreen?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/api/test.html)

**Direktori Guru** is the single place where a school's teacher accounts, passwords, passkeys, two-factor codes and roles live. Every school app (Kawalan Kelas, Laporan Disiplin, and any later one) stops storing credentials and signs teachers in through the directory using standard OpenID Connect: one sign-in, one set of roles, one place to switch a teacher off.

Admins add teachers (or import a CSV), print a *slip* (temporary password sheet), give each teacher a role per app, and read the audit log. Teachers sign in once with a password and optionally a passkey or authenticator code, land on *Laman utama* (the launcher showing only their apps), and manage their own security in *Keselamatan akaun*. The UI is in Malay.

---

## 📑 Table of Contents

- [🏫 Introduction & Use Cases](#-introduction--use-cases)
- [✨ Key Features](#-key-features)
  - [1. Sign-in](#1-sign-in)
  - [2. OpenID Connect provider](#2-openid-connect-provider)
  - [3. Teacher screens](#3-teacher-screens)
  - [4. Pentadbiran (admin console)](#4-pentadbiran-admin-console)
  - [5. Import from the built apps](#5-import-from-the-built-apps)
  - [6. Security hardening](#6-security-hardening)
- [🏛️ System Architecture](#️-system-architecture)
- [📁 Project Directory Structure](#-project-directory-structure)
- [⚙️ Requirements & Prerequisites](#️-requirements--prerequisites)
- [🚀 Local Setup & Running](#-local-setup--running)
  - [Step 1: Clone the repository](#step-1-clone-the-repository)
  - [Step 2: Install dependencies](#step-2-install-dependencies)
  - [Step 3: Environment variables](#step-3-environment-variables)
  - [Step 4: Create the owner account](#step-4-create-the-owner-account)
  - [Step 5: Run in development mode](#step-5-run-in-development-mode)
- [📦 Building & Deploying for Production](#-building--deploying-for-production)
  - [Option A: Standalone self-hosted](#option-a-standalone-self-hosted-recommended)
  - [Option B: systemd service](#option-b-systemd-service)
  - [Option C: Nginx reverse proxy](#option-c-nginx-reverse-proxy)
  - [Option D: Docker](#option-d-docker)
  - [Deploying on Dokploy](#deploying-on-dokploy)
- [🔧 Environment Configuration Reference](#-environment-configuration-reference)
- [🧰 npm Scripts](#-npm-scripts)
- [🗺️ Routes Overview](#️-routes-overview)
- [🔗 Interop: Apps, Client IDs & Role Keys](#-interop-apps-client-ids--role-keys)
- [📦 Client Kit & Export Scripts](#-client-kit--export-scripts)
- [🛟 Operations: Backup, Break-glass & Device Checks](#-operations-backup-break-glass--device-checks)
- [⚠️ Known Limitations](#️-known-limitations)
- [🧪 Running Automated Tests](#-running-automated-tests)
- [📄 License & Acknowledgments](#-license--acknowledgments)

---

## 🏫 Introduction & Use Cases

A school runs several small web apps (*Kawalan Kelas* for class attendance control, *Laporan Disiplin* for discipline reports). Each one used to keep its own teacher accounts. That caused real problems:

1. **Many passwords per teacher**: every app has its own username, password, TOTP and backup codes, so teachers forget, reuse or write them down.
2. **Slow offboarding**: when a teacher leaves or transfers, an admin must disable the account in every app, and forgetting one leaves a live account.
3. **Scattered roles**: who is *Ketua Warden* here and *Guru* there is decided in three places and drifts apart.
4. **Duplicated security work**: each app re-implements password hashing, 2FA, lockout and audit, and each can get it wrong.

**Direktori Guru** solves these issues with:

- **One account per teacher** (username + password, optional passkey, TOTP for admin roles), with single sign-on across every registered app.
- **Disable once, locked out everywhere**: disabling an account deletes its sessions and revokes every app's grants and refresh tokens; apps re-check access at most every 10 minutes.
- **Roles managed centrally**: per-app roles, groups that map to roles ("change a group, every app follows") and per-user overrides, shown in one roles panel.
- **Security done once**: Argon2id passwords, TOTP with backup codes, passkeys, lockout, CSRF/CSP headers and an audit log, reviewed in one codebase.
- **A safe migration path**: an encrypted export bundle brings each app's existing accounts, password hashes and TOTP secrets over, so teachers keep their passwords.

---

## ✨ Key Features

### 1. Sign-in

- **Username + password**: generic failure message and equal timing for unknown user and wrong password; 5 failures per username and 20 per IP per 15 minutes, then a 15-minute lockout.
- **Passkeys (WebAuthn)**: discoverable sign-in without typing a username; a passkey counts as two factors.
- **TOTP + backup codes**: authenticator step after the password; ten one-time backup codes shown once.
- **Forced steps**: temporary passwords (valid 7 days) must be replaced at first sign-in; teachers holding a `requires_2fa` role must set up TOTP (or a passkey) before the sign-in completes.
- **Sessions**: opaque 32-byte token in an `HttpOnly; Secure; SameSite=Lax` cookie, stored hashed, rotated on every stage change; 14 days sliding.

### 2. OpenID Connect provider

- **`oidc-provider` library** mounted at `/oidc/*` and `/.well-known/openid-configuration` (never through Hono).
- **Authorization code + PKCE S256 only**, refresh tokens with rotation, revocation, userinfo and RP-initiated logout that also ends the directory session.
- **Per-client claims**: `role`, `roles` and `legacy_id` for the requesting app only; no code is issued to a user with no role in that app.
- **Exact redirect URIs**: https only (http://localhost only for apps flagged `dev`), no wildcards, no fragments, no userinfo, never the directory's own origin.
- **Issuer pinned to `ISSUER`**: discovery and redirects use `https://` behind Cloudflare and Traefik, whatever `Host` the request carries.

### 3. Teacher screens

- **Log masuk** (`/log-masuk`): password, TOTP, backup code, passkey, forced password change and forced TOTP setup on one page, with `?uid=` carrying an app's sign-in through.
- **Laman utama** (`/`): launcher tiles for the apps where the teacher has a role, plus a one-time passkey nudge.
- **Keselamatan akaun** (`/keselamatan`): change password, add/rename/remove passkeys, TOTP on/off, regenerate backup codes, list and end signed-in devices.
- **Tiada akses** (`/tiada-akses`): shown when the teacher has no role in the app they came from.

### 4. Pentadbiran (admin console)

- **Pengguna**: search and filter, add a teacher with a printable slip, CSV import with preview, edit, disable/enable, reset password, reset 2FA, per-user roles panel (group-inherited roles shown read-only).
- **Kumpulan**: groups, members and group-to-role mappings.
- **Aplikasi**: register a client, see the client secret once, rotate it, manage the app's role list, activate or deactivate.
- **Log audit**: sign-ins (per app), failed attempts, account and role changes, imports; filters by user, app, action and date.
- **Owner protections**: the last *Pemilik* cannot be removed or disabled; only the owner touches protected roles and shielded accounts.
- **App managers**: holders of a `manages_app` role see only the users list and grant non-protected roles in their own app.

### 5. Import from the built apps

- **Import code** (shown once, valid 60 minutes, single use) → run the app's export script → upload the encrypted bundle → **preview** (new, linked, merged, leftover) → **confirm**.
- **Leftovers** are fixed by hand: *Pautkan ke…* (link to an existing user), *Cipta akaun baharu* (create, keeping the imported hash and TOTP) or *Abaikan* (ignore).
- **Never overrides directory-created accounts**: an import only ever links them; it never replaces credentials of anyone holding a directory role or a protected role.

### 6. Security hardening

- No plaintext passwords, TOTP secrets, backup codes, import codes or client secrets are stored; none are logged (a test captures every log line of a full scripted run and greps for the fixtures).
- Production refuses to boot without `APP_SECRET`, `ISSUER`, `RP_ID` and `ORIGIN`, or with `http://` issuer/origin.
- CSP `default-src 'self'` with `frame-ancestors 'none'` on every page, `X-Frame-Options: DENY`, `Cache-Control: no-store` on `/api`, two-layer CSRF check, 64 KB body limit (5 MB on import upload).

---

## 🏛️ System Architecture

```text
┌─────────────────────────────────────────────────────────────┐
│ Browser — React SPA · shadcn/ui · TanStack Query            │
│  /log-masuk  /  (Laman utama)  /keselamatan  /tiada-akses   │
│  /pentadbiran: pengguna · kumpulan · aplikasi · log-audit · │
│                import · import/baki                         │
└──────────────┬──────────────────────────────┬───────────────┘
               │ JSON REST API (/api/*)       │ OIDC (/oidc/*, /.well-known/*)
               ▼                              ▼
┌─────────────────────────────┐   ┌────────────────────────────────┐
│ Hono API (Node.js)          │   │ oidc-provider (Koa), mounted by │
│  app.js  — headers, CSRF,   │   │ server.js at the Node http      │
│            body limits      │   │ level; the issuer is pinned to  │
│  /api/auth        sign-in   │   │ ISSUER                          │
│  /api/interaction OIDC UI   │   └───────────────┬────────────────┘
│  /api/me          Keselamatan│                  │
│  /api/launcher    Laman utama│                  │
│  /api/admin/users|groups|   │                  │
│            apps|audit|      │                  │
│            imports|         │                  │
│            import-leftovers │                  │
└──────────────┬──────────────┘                  │
               ▼                                 ▼
┌─────────────────────────────────────────────────────────────┐
│ App DB  database/data.db            * SQLite or MySQL       │
│  users · passkeys · backup_codes · sessions · auth_challenges│
│  apps · app_roles · user_roles · teacher_groups ·            │
│  group_members · group_roles · user_app_links ·              │
│  oidc_store · signing_keys · import_codes · imports ·        │
│  import_leftovers · audit_log · meta                         │
└─────────────────────────────────────────────────────────────┘
```

---

## 📁 Project Directory Structure

```text
direktori-guru/
├── server.js               # entry: dispatches /oidc/* to oidc-provider, the rest to Hono
├── app.js                  # Hono app: security headers, CSP, CSRF, body limits, routers, SPA
├── config.js               # reads/validates env once; production fail-fast; derives keys (HKDF)
├── db.js                   # connection, schema (SQLite + MySQL), seed of the three apps
├── Dockerfile              # multi-stage build, non-root, HEALTHCHECK
├── .env.example            # every variable the code reads
├── lib/                    # passwords (Argon2id), TOTP, secrets, WebAuthn, roles, names, bundle, db-adapter
├── middleware/             # sessions + stage guards (auth.js), rate-limit queues (limits.js)
├── oidc/                   # provider config, DB adapter, signing keys, revoke
├── routes/
│   ├── auth.js  interaction.js  me.js  launcher.js
│   └── admin/              # users.js groups.js apps.js audit.js imports.js
├── queries/                # SQL per domain (raw SQL, no ORM)
├── scripts/                # create-owner.js, reset-owner.js
├── client-kit/             # copy-verbatim client for apps + the two export scripts
│   ├── lib/directory-client.js
│   └── scripts/export-kawalan-kelas.js · export-laporan.js
├── frontend/               # Vite + React SPA (src/pages, src/copy = Malay text, src/api)
├── docs/                   # API.md, IMPORT_FORMAT.md, DECISIONS.md, DEVICE_TEST.md, client + migration guides
└── tests/                  # node:test: auth, oidc, admin, me, import, client-kit, lib, hardening
```

---

## ⚙️ Requirements & Prerequisites

- **Node.js 24.7 or higher** (`26` recommended, see `.nvmrc`) and **npm**. Argon2id comes from `node:crypto` (needs 24.7+) and SQLite from `node:sqlite`, so there are no native modules to compile.
- **Database engines**
  - *Standard setup*: **SQLite**, built into Node.js, zero configuration (`database/data.db`).
  - *Multi-host setup*: **MySQL 8.0+** or **MariaDB 10.5+** (`APP_DB_TYPE=mysql`; see [Known Limitations](#️-known-limitations)).
- A public **https** hostname for production (default `auth.umarh.my`), because passkeys and OIDC require it.

---

## 🚀 Local Setup & Running

### Step 1: Clone the repository

```bash
git clone <repository-url> direktori-guru
cd direktori-guru
```

### Step 2: Install dependencies

One `npm install` at the root covers the backend and the frontend (npm workspaces):

```bash
npm install
```

### Step 3: Environment variables

```bash
cp .env.example .env
```

The defaults work out of the box in development (SQLite, `http://localhost`, a fixed development `APP_SECRET`). Production needs real values: see the [reference table](#-environment-configuration-reference).

### Step 4: Create the owner account

The first account is the *Pemilik* (owner). The command refuses if an owner already exists, and prints a one-time temporary password:

```bash
npm run create-owner -- --username umar --name "Umar Haqimi" --staff-no 1234
```

Sign in with it, choose your own password, then set up TOTP or a passkey (owners must).

### Step 5: Run in development mode

#### Terminal 1 — Backend (Hono API + OIDC):

The API runs at `http://localhost:8000` and restarts on save.

```bash
npm run dev
```

#### Terminal 2 — Frontend (Vite Dev Server):

*The web application will open at: http://localhost:5173* (Vite automatically proxies `/api` calls to port `8000`).

```bash
npm run dev -w frontend
```

---

## 📦 Building & Deploying for Production

Production mode (`NODE_ENV=production`) refuses to start unless `APP_SECRET`, `ISSUER`, `RP_ID` and `ORIGIN` are set and `ISSUER`/`ORIGIN` are `https://`. Generate the secret with `openssl rand -base64 32` and keep it with your backups.

### Option A: Standalone self-hosted (Recommended)

```bash
# 1. Build the production React frontend
npm run build

# 2. Start the server (serves the API, OIDC and the built SPA)
NODE_ENV=production npm start
```

### Option B: systemd service

`/etc/systemd/system/direktori-guru.service` (use the real path, then `sudo systemctl daemon-reload && sudo systemctl enable --now direktori-guru`):

```ini
[Unit]
Description=Direktori Guru - Direktori Akaun & Peranan Guru
After=network.target

[Service]
Type=simple
User=umar
WorkingDirectory=/opt/projects/direktori-guru
Environment=NODE_ENV=production HOST=127.0.0.1
ExecStart=/usr/bin/node --env-file-if-exists=.env server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Put `APP_SECRET`, `ISSUER`, `RP_ID`, `ORIGIN` (and `CLIENT_IP_HEADER` if proxied) in `/opt/projects/direktori-guru/.env`.

### Option C: Nginx reverse proxy

```nginx
server {
    listen 80;
    server_name auth.umarh.my;

    client_max_body_size 6M;   # import bundles are up to 5 MB

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Terminate TLS in front (or add a `listen 443 ssl` block): `ISSUER` and `ORIGIN` must be the public `https://` URL. If you set `CLIENT_IP_HEADER`, make the proxy overwrite that header; never trust one a client can send.

### Option D: Docker

The repo's `Dockerfile` is a two-stage build (frontend build, then a runtime image with production dependencies only). It runs as the unprivileged `node` user, keeps SQLite in `/app/database` (declare it a volume), contains `client-kit/` and `scripts/`, and has a `HEALTHCHECK` on `/api/health`.

```dockerfile
# Stage 1: install everything and build the React app
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: runtime — backend production dependencies + built SPA only
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8000 HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
COPY --from=build /app/frontend/dist frontend/dist
RUN mkdir -p database && chown -R node:node database
VOLUME ["/app/database"]
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--env-file-if-exists=.env", "server.js"]
```

(Abridged: the file in the repo has comments. `.dockerignore` keeps `node_modules`, `database/`, `.env`, `tests/` and `.git` out of the image.)

```bash
# 1. Build the image
docker build -t direktori-guru .

# 2. Run it with a persistent database folder and the env file (APP_SECRET, ISSUER, RP_ID, ORIGIN, …)
docker run -d --name direktori-guru -p 8000:8000 -v ./database:/app/database --env-file .env direktori-guru
```

The container user is `node` (uid 1000): a bind-mounted `./database` must be writable by it (`chown 1000:1000 database`). Named volumes need no change.

### Deploying on Dokploy

1. **Create the application** from the repository: **General → Build Type: `Dockerfile`**, Docker File `Dockerfile`, Docker Context Path `.`.
2. **Environment** (the `.env` file is dockerignored, so this tab is the only source): `NODE_ENV=production` is already set by the image; add `APP_SECRET`, `ISSUER=https://auth.umarh.my`, `RP_ID=auth.umarh.my`, `ORIGIN=https://auth.umarh.my`, and `CLIENT_IP_HEADER=cf-connecting-ip` when Cloudflare sits in front. Keep comments on their own lines.
3. **Advanced → Volumes**: a volume mounted at `/app/database`. Without it every redeploy wipes the database.
4. **Domains**: host `auth.umarh.my`, container port `8000`, HTTPS on.
5. Deploy, then create the owner inside the container (Dokploy's terminal, or `docker exec`):

   ```bash
   docker exec -it <container> npm run create-owner -- --username umar --name "Umar Haqimi"
   ```

6. Check `https://auth.umarh.my/.well-known/openid-configuration`: every URL must start with `https://`.

---

## 🔧 Environment Configuration Reference

| Variable | Type | Default Value | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | string | *(unset)* | `production` turns on fail-fast config validation and Secure cookies. |
| `PORT` | int | `8000` | HTTP port. |
| `HOST` | string | `0.0.0.0` | Bind address. |
| `APP_SECRET` | base64 (≥ 32 bytes) | dev key | **Required in production.** `openssl rand -base64 32`. Derives all encryption/HMAC keys (TOTP secrets, signing keys, backup codes, OIDC cookies, import leftovers). Changing it makes stored TOTP secrets, signing keys and backup codes unreadable. |
| `ISSUER` | https URL | `http://localhost:<PORT>` | **Required in production.** The OIDC issuer, no trailing slash. Never derived from `Host`. |
| `RP_ID` | domain | `localhost` | **Required in production.** WebAuthn relying-party ID; changing it invalidates all passkeys. |
| `RP_NAME` | string | `Direktori Guru` | Name shown in the passkey prompt. |
| `ORIGIN` | https URL | `http://localhost:5173` | **Required in production.** Public origin of the SPA; used for CSRF and WebAuthn. |
| `SESSION_DAYS` | number | `14` | Lifetime of a full session (sliding). |
| `CLIENT_IP_HEADER` | header name | *(unset)* | Header holding the real client IP (e.g. `cf-connecting-ip`); first value is used. Unset = socket address. |
| `COOKIE_SECURE` | bool | `true` in production, else `false` | Force the `Secure` flag on the session cookie. |
| `APP_DB_TYPE` | `sqlite` \| `mysql` | `sqlite` | Database engine. |
| `APP_DB_PATH` | path | `database/data.db` | SQLite file (use `/app/database/data.db` in Docker). |
| `APP_DB_HOST` | string | `localhost` | MySQL host. |
| `APP_DB_PORT` | int | `3306` | MySQL port. |
| `APP_DB_USER` | string | *(none)* | MySQL user. |
| `APP_DB_PASSWORD` | string | *(none)* | MySQL password. |
| `APP_DB_NAME` | string | *(none)* | MySQL database name. |

---

## 🧰 npm Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Backend with `--watch` and `.env` loading. Pair with `npm run dev -w frontend` for Vite on `:5173`. |
| `npm start` | Production server (`node --env-file-if-exists=.env server.js`). |
| `npm run build` | Builds the SPA into `frontend/dist`. |
| `npm test` | Server tests (`node --test`, one file at a time) then the frontend's `vitest run`. |
| `npm run test:server` | Server tests only. |
| `npm run create-owner -- --username <u> --name "<n>" [--staff-no <no>]` | Creates the first *Pemilik*; refuses if one exists. |
| `npm run reset-owner [-- --username <u>]` | Break-glass: new temporary password for the owner (see [Operations](#-operations-backup-break-glass--device-checks)). |

---

## 🗺️ Routes Overview

The full contract (request/response shapes, error codes) is in [`docs/API.md`](docs/API.md). Errors are always `{ detail, code? }` with a Malay `detail`.

| Area | Routes | Notes |
| --- | --- | --- |
| Health | `GET /api/health` | `{ ok: true }`; used by the Docker `HEALTHCHECK`. |
| Sign-in | `/api/auth/*` | `password`, `totp`, `backup-code`, `password-change`, `totp-setup/*`, `options/passkey`, `passkey`, `logout`, `me`. |
| OIDC interaction | `/api/interaction/:uid[/details\|finish\|abort]` | The SPA's side of an app's sign-in. |
| Keselamatan | `/api/me/*` | Password, passkeys, TOTP, backup codes, devices. |
| Launcher | `GET /api/launcher` | Tiles for the teacher's apps. |
| Admin | `/api/admin/users`, `groups`, `apps`, `audit`, `imports`, `import-leftovers` | Directory admins (app managers: users list and their own app's roles). |
| OIDC | `/.well-known/openid-configuration`, `/oidc/auth`, `/oidc/token`, `/oidc/me`, `/oidc/jwks`, `/oidc/token/revocation`, `/oidc/session/end` | Served by `oidc-provider`, not Hono. |
| SPA | `/`, `/log-masuk`, `/log-keluar`, `/tiada-akses`, `/keselamatan`, `/pentadbiran/{pengguna,kumpulan,aplikasi,log-audit,import}` | Built React app; unknown paths return `index.html`. |

---

## 🔗 Interop: Apps, Client IDs & Role Keys

`db.js` seeds the directory and the two built apps with their real redirect URIs and role lists. The two apps are seeded **inactive** with no client secret: an admin opens *Pentadbiran → Aplikasi*, generates the secret (shown once), pastes it into the app's `DIRECTORY_CLIENT_SECRET`, then activates the app (cutover step, see [`docs/CUTOVER.md`](docs/CUTOVER.md)).

| App | `client_id` | Home | Role keys (label, rank) | Redirect URI | Post-logout URI |
| --- | --- | --- | --- | --- | --- |
| Direktori Guru (this app) | `direktori` | — | `pengguna` (Pengguna, 10; every active account holds it implicitly), `pentadbir` (Pentadbir, 50, requires 2FA, manages), `pemilik` (Pemilik, 100, requires 2FA, manages, **protected**) | none (never an OIDC client) | — |
| Kawalan Kelas | `kawalan-kelas` | `https://kelas.umarh.my/` | `guru` (Guru, 10), `pkhem` (PK HEM, 50, 2FA, manages), `ketua` (Ketua, 60, 2FA, manages), `pemilik` (Pemilik, 100, 2FA, manages, **protected**) | `https://kelas.umarh.my/api/auth/oidc/callback` | `https://kelas.umarh.my/` |
| Laporan Disiplin | `laporan` | `https://laporan.umarh.my/` | `normal` (Pelapor, 10), `admin` (Admin / Ketua Warden, 50, 2FA, manages), `owner` (Pemilik, 100, 2FA, manages, **protected**) | `https://laporan.umarh.my/api/auth/oidc/callback` | `https://laporan.umarh.my/` |

Rules that apply to every client: redirect URIs are matched **exactly** (https only; `http://localhost` / `127.0.0.1` only for apps flagged `dev`); PKCE S256 is required; the token endpoint accepts `client_secret_basic` (the client kit's default) or `client_secret_post`; the ID token carries `role`, `roles` and `legacy_id` for that client only. Roles marked *protected* are held by one person at most and only granted by the directory owner. Additional apps are registered in *Aplikasi* with the same fields.

---

## 📦 Client Kit & Export Scripts

`client-kit/` ships inside the Docker image and is meant to be **copied verbatim** into the other apps.

| File | Used for |
| --- | --- |
| `client-kit/lib/directory-client.js` | The app-side OIDC client (`start`, `callback`, `recheck`, `logout`). Needs `openid-client`. See [`client-kit/README.md`](client-kit/README.md). |
| `client-kit/scripts/export-kawalan-kelas.js` | Run **inside the Kawalan Kelas container**: writes the encrypted import bundle. |
| `client-kit/scripts/export-laporan.js` | Same for the Laporan container. |

Export, in the app's container (the app's own `APP_SECRET` / `APP_SECRET_KEY` and `APP_DB_*` are already in its environment; the code comes from *Pentadbiran → Import → Kod import baharu* and is single-use, 60 minutes):

```bash
# copy the one script into the app's container, then:
IMPORT_CODE=<code> node export-kawalan-kelas.js --out /tmp/kawalan-kelas.bundle   # or export-laporan.js
```

Upload the bundle in *Pentadbiran → Import*, check the preview (new / linked / merged / leftover), confirm, then fix the leftovers. The file format is in [`docs/IMPORT_FORMAT.md`](docs/IMPORT_FORMAT.md).

Guides (written for each app's real file names):

- [`docs/CLIENT_GUIDE.md`](docs/CLIENT_GUIDE.md): integrating any app, including non-JS ones.
- [`docs/MIGRATE-KAWALAN.md`](docs/MIGRATE-KAWALAN.md): moving Kawalan Kelas over.
- [`docs/MIGRATE-LAPORAN.md`](docs/MIGRATE-LAPORAN.md): moving Laporan Disiplin over.
- [`docs/CUTOVER.md`](docs/CUTOVER.md): the runbook (import, secrets, switch, rollback).

---

## 🛟 Operations: Backup, Break-glass & Device Checks

- **Back up `/app/database`** (the SQLite file, or the MySQL database) **every night, and before cutover**. The database is as sensitive as every app's password table together: it holds password hashes, encrypted TOTP secrets and the OIDC signing key. Store the backup like a password vault, and keep `APP_SECRET` with it: a backup restored under a different `APP_SECRET` cannot decrypt TOTP secrets, signing keys or backup codes (users would have to re-enrol 2FA).
- **Break-glass: the owner is locked out** (forgot password, lost authenticator and passkey). On the server:

  ```bash
  docker exec -it <container> npm run reset-owner            # npm run reset-owner -- --username umar  when there are several
  ```

  It prints a new 7-day temporary password once, clears the owner's TOTP, backup codes and passkeys, ends their sessions and app grants, re-enables a disabled owner, and writes an `owner.reset` audit row.
- **Rotate a client secret**: *Pentadbiran → Aplikasi → the app → Jana rahsia*; the old secret stops working at once, update the app's `DIRECTORY_CLIENT_SECRET`.
- **Real-device checks**: before cutover run [`docs/DEVICE_TEST.md`](docs/DEVICE_TEST.md) on iPhone Safari, Android Chrome and a desktop.

---

## ⚠️ Known Limitations

- **No owner transfer (D-GAP-1).** "At most one holder of a protected role" and "never remove the last owner" together mean the current *Pemilik* cannot hand the role to someone else through the UI/API. Until a transfer endpoint exists (a future `POST /api/admin/owner/transfer`), `npm run reset-owner` only recovers the *existing* owner account, so treat the owner as an institutional account whose credentials are handed over deliberately, and raise the need with the maintainer.
- **MySQL check-then-write atomicity (D-DB-5).** On SQLite every transaction runs under `BEGIN IMMEDIATE`, so the last-owner, protected-role-taken and username checks are serialised. On MySQL those reads take no `FOR UPDATE`, so two simultaneous owner-level requests could in theory interleave. The risk is accepted (only the owner grants protected roles, and unique indexes still back usernames and role holders), but prefer SQLite unless you need MySQL.
- **Single process.** Rate limits and lockout counters are in memory (D-SEC-3): run one Node process; they reset on restart.
- **Disabling is not instant in the apps.** The directory kills its own sessions and revokes tokens immediately, but an app notices at its next re-check (up to 10 minutes). Back-channel logout is a later item.
- **`prompt=login` and `max_age` are not honoured** (D-OIDC-15); an app that needs re-authentication sends the user to `/log-keluar` first. `response_mode` is `query` only.
- **Existing passkeys are not migrated**: they are bound to each old app's hostname; teachers register a new passkey on the directory.
- **Imported credentials rehash on first sign-in** (D-SEC-6): until then an imported Kawalan Kelas hash verifies slightly faster than a directory hash.

---

## 🧪 Running Automated Tests

```bash
npm test                # server (node:test) + frontend (vitest)
npm run test:server     # server only
npm test -w frontend    # frontend only
```

### Test Coverage Highlights:

- `tests/lib/**`: password hashes of both source apps verify and rehash, TOTP against the RFC 6238 vectors, WebAuthn with a software authenticator, names/roles/bundle golden vectors.
- `tests/auth/**`: every sign-in stage, equal timing, lockout, temporary-password expiry, forced TOTP, token rotation, concurrency-safe rate limits.
- `tests/oidc/**`: the full code + PKCE → token → userinfo → refresh → logout flow through `server.js`, SSO, role isolation (P0), revoke on disable, https discovery, shared-PC account switch.
- `tests/admin/**`, `tests/me/**`: admin authorisation (P0), owner protections, groups, apps and secrets, CSV, Keselamatan rules.
- `tests/import/**`: fixture counts (new / linked / merged / leftover), re-import refused, both apps' TOTP formats, credential shielding, leftover actions.
- `tests/client-kit/**`: the client kit against an in-process directory (`ok` / `signed_out` / `unreachable`).
- `tests/hardening/**`: log hygiene (no secret fixture in captured stdout/stderr/console during a full scripted run), production boot refusals and healthy boot, headers/CSP/CSRF/body limits/404 shape, production cookie flags, `npm audit`.
- `frontend/src/**/*.test.jsx`: sign-in happy path, passkey cancel, launcher, add teacher and slip, role grant, create app (secret shown once), import flow.

---

## 📄 License & Acknowledgments

- Developed for the school apps *Kawalan Kelas* and *Laporan Disiplin*, as their shared sign-in and role directory.
- Protocol: [`oidc-provider`](https://github.com/panva/node-oidc-provider) and [`openid-client`](https://github.com/panva/openid-client); passkeys: [SimpleWebAuthn](https://simplewebauthn.dev); TOTP: [otplib](https://otplib.yeojz.dev).
- Design System: shadcn/ui, with Lucide icons.

Developed with ❤️ by **Umar Haqimi**.
