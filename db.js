// db.js — the directory's database connection, schema (SQLite + MySQL) and seed.
// FROZEN CONTRACT (docs/ORCHESTRATION.md). SQL for each domain lives in queries/*.js.
//
// Naming differences from SPEC §2.1 (MySQL 8 reserves GROUPS, RANK and KEY — see docs/DECISIONS.md D-DB-1):
//   groups            → teacher_groups
//   app_roles.key     → app_roles.role_key
//   app_roles.rank    → app_roles.role_rank
// Additions to SPEC §2.1 (D-DB-2): users.passkey_nudge_at, apps.dev, apps.is_directory, oidc_store.account_id,
// import_codes table, import_leftovers.payload_enc.
import { join } from 'node:path'
import { createDb } from './lib/db-adapter.js'

const ROOT = import.meta.dirname

export const db = createDb({
  type: process.env.APP_DB_TYPE,
  path: process.env.APP_DB_PATH ?? join(ROOT, 'database', 'data.db'),
  envPrefix: 'APP_DB',
})

export const SCHEMA_VERSION = 1
export const now = () => new Date().toISOString()

// ---------------------------------------------------------------- schema (SQLite)

const SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS meta (
  name TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sub TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  staff_no TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  temp_password_expires_at TEXT,
  password_changed_at TEXT NOT NULL,
  totp_secret_enc TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  totp_last_step INTEGER,
  webauthn_user_handle TEXT NOT NULL UNIQUE,
  passkey_nudge_at TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  disabled_at TEXT,
  origin TEXT NOT NULL DEFAULT 'directory' CHECK (origin IN ('directory','import'))
);
CREATE TABLE IF NOT EXISTS passkeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  device_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
CREATE TABLE IF NOT EXISTS backup_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_backup_codes_user ON backup_codes(user_id);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('password_ok','needs_totp_setup','needs_password_change','full')),
  amr TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS auth_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('webauthn_reg','webauthn_auth','totp_setup')),
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  home_url TEXT,
  redirect_uris TEXT NOT NULL DEFAULT '[]',
  post_logout_redirect_uris TEXT NOT NULL DEFAULT '[]',
  secret_hash TEXT,
  icon TEXT,
  dev INTEGER NOT NULL DEFAULT 0,
  is_directory INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  role_key TEXT NOT NULL,
  label TEXT NOT NULL,
  role_rank INTEGER NOT NULL,
  requires_2fa INTEGER NOT NULL DEFAULT 0,
  manages_app INTEGER NOT NULL DEFAULT 0,
  protected INTEGER NOT NULL DEFAULT 0,
  UNIQUE (app_id, role_key)
);
CREATE TABLE IF NOT EXISTS teacher_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES teacher_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);
CREATE TABLE IF NOT EXISTS group_roles (
  group_id INTEGER NOT NULL REFERENCES teacher_groups(id) ON DELETE CASCADE,
  app_role_id INTEGER NOT NULL REFERENCES app_roles(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, app_role_id)
);
CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_role_id INTEGER NOT NULL REFERENCES app_roles(id) ON DELETE CASCADE,
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, app_role_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(app_role_id);
CREATE TABLE IF NOT EXISTS user_app_links (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  legacy_user_id INTEGER NOT NULL,
  linked_at TEXT NOT NULL,
  PRIMARY KEY (user_id, app_id),
  UNIQUE (app_id, legacy_user_id)
);
CREATE TABLE IF NOT EXISTS oidc_store (
  model TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  grant_id TEXT,
  account_id TEXT,
  uid TEXT,
  user_code TEXT,
  expires_at TEXT,
  consumed_at TEXT,
  PRIMARY KEY (model, id)
);
CREATE INDEX IF NOT EXISTS idx_oidc_grant ON oidc_store(grant_id);
CREATE INDEX IF NOT EXISTS idx_oidc_account ON oidc_store(model, account_id);
CREATE INDEX IF NOT EXISTS idx_oidc_uid ON oidc_store(model, uid);
CREATE INDEX IF NOT EXISTS idx_oidc_user_code ON oidc_store(model, user_code);
CREATE INDEX IF NOT EXISTS idx_oidc_expires ON oidc_store(expires_at);
CREATE TABLE IF NOT EXISTS signing_keys (
  kid TEXT PRIMARY KEY,
  jwk_enc TEXT NOT NULL,
  created_at TEXT NOT NULL,
  retired_at TEXT
);
CREATE TABLE IF NOT EXISTS import_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  file_sha256 TEXT NOT NULL,
  imported_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  at TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '{}',
  UNIQUE (app_id, file_sha256)
);
CREATE TABLE IF NOT EXISTS import_leftovers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  legacy_user_id INTEGER NOT NULL,
  legacy_username TEXT NOT NULL,
  legacy_name TEXT NOT NULL,
  legacy_role TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('name_mismatch','invalid_username','duplicate')),
  payload_enc TEXT,
  resolved_at TEXT,
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id INTEGER,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  app_id INTEGER,
  ip TEXT,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target_type, target_id);
`

// ---------------------------------------------------------------- schema (MySQL)
// Same tables and columns; TEXT that is indexed or unique becomes VARCHAR, timestamps VARCHAR(30) (UTC ISO).

const MYSQL_DDL = `
CREATE TABLE IF NOT EXISTS meta (
  name VARCHAR(100) PRIMARY KEY,
  value TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sub VARCHAR(40) NOT NULL UNIQUE,
  username VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  staff_no VARCHAR(64),
  phone VARCHAR(32),
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  password_hash VARCHAR(255) NOT NULL,
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  temp_password_expires_at VARCHAR(30),
  password_changed_at VARCHAR(30) NOT NULL,
  totp_secret_enc VARCHAR(255),
  totp_enabled TINYINT(1) NOT NULL DEFAULT 0,
  totp_last_step BIGINT,
  webauthn_user_handle VARCHAR(64) NOT NULL UNIQUE,
  passkey_nudge_at VARCHAR(30),
  created_at VARCHAR(30) NOT NULL,
  last_login_at VARCHAR(30),
  disabled_at VARCHAR(30),
  origin VARCHAR(16) NOT NULL DEFAULT 'directory' CHECK (origin IN ('directory','import'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS passkeys (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  credential_id VARCHAR(512) NOT NULL UNIQUE,
  public_key LONGBLOB NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  transports VARCHAR(255) NOT NULL DEFAULT '[]',
  device_name VARCHAR(100) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  last_used_at VARCHAR(30),
  INDEX idx_passkeys_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS backup_codes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  used_at VARCHAR(30),
  INDEX idx_backup_codes_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  stage VARCHAR(32) NOT NULL CHECK (stage IN ('password_ok','needs_totp_setup','needs_password_change','full')),
  amr VARCHAR(100) NOT NULL DEFAULT '[]',
  created_at VARCHAR(30) NOT NULL,
  expires_at VARCHAR(30) NOT NULL,
  last_seen_at VARCHAR(30) NOT NULL,
  user_agent VARCHAR(512),
  ip VARCHAR(64),
  INDEX idx_sessions_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS auth_challenges (
  id VARCHAR(64) PRIMARY KEY,
  kind VARCHAR(32) NOT NULL CHECK (kind IN ('webauthn_reg','webauthn_auth','totp_setup')),
  user_id INT,
  value TEXT NOT NULL,
  expires_at VARCHAR(30) NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS apps (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_id VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  home_url VARCHAR(512),
  redirect_uris TEXT NOT NULL,
  post_logout_redirect_uris TEXT NOT NULL,
  secret_hash VARCHAR(128),
  icon VARCHAR(64),
  dev TINYINT(1) NOT NULL DEFAULT 0,
  is_directory TINYINT(1) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 0,
  created_at VARCHAR(30) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_roles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  app_id INT NOT NULL,
  role_key VARCHAR(32) NOT NULL,
  label VARCHAR(100) NOT NULL,
  role_rank INT NOT NULL,
  requires_2fa TINYINT(1) NOT NULL DEFAULT 0,
  manages_app TINYINT(1) NOT NULL DEFAULT 0,
  protected TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_app_role (app_id, role_key),
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS teacher_groups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(500) NOT NULL DEFAULT '',
  created_at VARCHAR(30) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS group_members (
  group_id INT NOT NULL,
  user_id INT NOT NULL,
  PRIMARY KEY (group_id, user_id),
  INDEX idx_group_members_user (user_id),
  FOREIGN KEY (group_id) REFERENCES teacher_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS group_roles (
  group_id INT NOT NULL,
  app_role_id INT NOT NULL,
  PRIMARY KEY (group_id, app_role_id),
  FOREIGN KEY (group_id) REFERENCES teacher_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (app_role_id) REFERENCES app_roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL,
  app_role_id INT NOT NULL,
  granted_by INT,
  granted_at VARCHAR(30) NOT NULL,
  PRIMARY KEY (user_id, app_role_id),
  INDEX idx_user_roles_role (app_role_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (app_role_id) REFERENCES app_roles(id) ON DELETE CASCADE,
  FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS user_app_links (
  user_id INT NOT NULL,
  app_id INT NOT NULL,
  legacy_user_id INT NOT NULL,
  linked_at VARCHAR(30) NOT NULL,
  PRIMARY KEY (user_id, app_id),
  UNIQUE KEY uq_app_legacy (app_id, legacy_user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS oidc_store (
  model VARCHAR(64) NOT NULL,
  id VARCHAR(191) NOT NULL,
  payload MEDIUMTEXT NOT NULL,
  grant_id VARCHAR(191),
  account_id VARCHAR(40),
  uid VARCHAR(191),
  user_code VARCHAR(191),
  expires_at VARCHAR(30),
  consumed_at VARCHAR(30),
  PRIMARY KEY (model, id),
  INDEX idx_oidc_grant (grant_id),
  INDEX idx_oidc_account (model, account_id),
  INDEX idx_oidc_uid (model, uid),
  INDEX idx_oidc_user_code (model, user_code),
  INDEX idx_oidc_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS signing_keys (
  kid VARCHAR(64) PRIMARY KEY,
  jwk_enc TEXT NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  retired_at VARCHAR(30)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS import_codes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  app_id INT NOT NULL,
  code_hash VARCHAR(128) NOT NULL UNIQUE,
  created_by INT,
  created_at VARCHAR(30) NOT NULL,
  expires_at VARCHAR(30) NOT NULL,
  used_at VARCHAR(30),
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS imports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  app_id INT NOT NULL,
  file_sha256 VARCHAR(64) NOT NULL,
  imported_by INT,
  at VARCHAR(30) NOT NULL,
  summary MEDIUMTEXT NOT NULL,
  UNIQUE KEY uq_import_file (app_id, file_sha256),
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE,
  FOREIGN KEY (imported_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS import_leftovers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  import_id INT NOT NULL,
  legacy_user_id INT NOT NULL,
  legacy_username VARCHAR(255) NOT NULL,
  legacy_name VARCHAR(255) NOT NULL,
  legacy_role VARCHAR(32),
  reason VARCHAR(32) NOT NULL CHECK (reason IN ('name_mismatch','invalid_username','duplicate')),
  payload_enc TEXT,
  resolved_at VARCHAR(30),
  resolved_by INT,
  resolution TEXT,
  FOREIGN KEY (import_id) REFERENCES imports(id) ON DELETE CASCADE,
  FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  at VARCHAR(30) NOT NULL,
  actor_id INT,
  actor_name VARCHAR(255) NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(32),
  target_id VARCHAR(64),
  app_id INT,
  ip VARCHAR(64),
  detail TEXT NOT NULL,
  INDEX idx_audit_at (at),
  INDEX idx_audit_actor (actor_id),
  INDEX idx_audit_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`

// ---------------------------------------------------------------- seed (SPEC §2.1 roles table)
// The role keys MUST equal the values each app already stores in users.role (SPEC §2.2 trap 11).
// kawalan-kelas and laporan are seeded INACTIVE with no secret: an admin activates them in
// Pentadbiran → Aplikasi ("Jana rahsia") at cutover step 2 (docs/CUTOVER.md). D-DB-3.

export const SEED_APPS = Object.freeze([
  {
    client_id: 'direktori',
    name: 'Direktori Guru',
    home_url: null,
    is_directory: 1,
    active: 1,
    roles: [
      { key: 'pengguna', label: 'Pengguna', rank: 10, requires_2fa: 0, manages_app: 0, protected: 0 },
      { key: 'pentadbir', label: 'Pentadbir', rank: 50, requires_2fa: 1, manages_app: 1, protected: 0 },
      { key: 'pemilik', label: 'Pemilik', rank: 100, requires_2fa: 1, manages_app: 1, protected: 1 },
    ],
  },
  {
    client_id: 'kawalan-kelas',
    name: 'Kawalan Kelas',
    home_url: 'https://kelas.umarh.my/',
    redirect_uris: ['https://kelas.umarh.my/api/auth/oidc/callback'],
    post_logout_redirect_uris: ['https://kelas.umarh.my/'],
    icon: 'school',
    is_directory: 0,
    active: 0,
    roles: [
      { key: 'guru', label: 'Guru', rank: 10, requires_2fa: 0, manages_app: 0, protected: 0 },
      { key: 'pkhem', label: 'PK HEM', rank: 50, requires_2fa: 1, manages_app: 1, protected: 0 },
      { key: 'ketua', label: 'Ketua', rank: 60, requires_2fa: 1, manages_app: 1, protected: 0 },
      { key: 'pemilik', label: 'Pemilik', rank: 100, requires_2fa: 1, manages_app: 1, protected: 1 },
    ],
  },
  {
    client_id: 'laporan',
    name: 'Laporan Disiplin',
    home_url: 'https://laporan.umarh.my/',
    redirect_uris: ['https://laporan.umarh.my/api/auth/oidc/callback'],
    post_logout_redirect_uris: ['https://laporan.umarh.my/'],
    icon: 'file-warning',
    is_directory: 0,
    active: 0,
    roles: [
      { key: 'normal', label: 'Pelapor', rank: 10, requires_2fa: 0, manages_app: 0, protected: 0 },
      { key: 'admin', label: 'Admin (Ketua Warden)', rank: 50, requires_2fa: 1, manages_app: 1, protected: 0 },
      { key: 'owner', label: 'Pemilik', rank: 100, requires_2fa: 1, manages_app: 1, protected: 1 },
    ],
  },
])

async function seed() {
  const at = now()
  for (const app of SEED_APPS) {
    await db.transaction(async (tx) => {
      let row = await tx.get('SELECT id FROM apps WHERE client_id = ?', [app.client_id])
      if (!row) {
        const { lastInsertId } = await tx.run(
          `INSERT INTO apps (client_id, name, home_url, redirect_uris, post_logout_redirect_uris, icon, dev,
             is_directory, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          [
            app.client_id,
            app.name,
            app.home_url,
            JSON.stringify(app.redirect_uris ?? []),
            JSON.stringify(app.post_logout_redirect_uris ?? []),
            app.icon ?? null,
            app.is_directory,
            app.active,
            at,
          ],
        )
        row = { id: lastInsertId }
        for (const r of app.roles) {
          await tx.run(
            `INSERT INTO app_roles (app_id, role_key, label, role_rank, requires_2fa, manages_app, protected)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [row.id, r.key, r.label, r.rank, r.requires_2fa, r.manages_app, r.protected],
          )
        }
      }
    })
  }
  const v = await db.get('SELECT value FROM meta WHERE name = ?', ['schema_version'])
  if (!v) await db.run('INSERT INTO meta (name, value) VALUES (?, ?)', ['schema_version', String(SCHEMA_VERSION)])
}

let initialised = null

/** Create tables (idempotent) and seed the directory app, the two built apps and their roles. */
export function initDb() {
  initialised ??= (async () => {
    await db.exec(db.type === 'mysql' ? MYSQL_DDL : SQLITE_DDL)
    await seed()
  })().catch((err) => {
    initialised = null
    throw err
  })
  return initialised
}
