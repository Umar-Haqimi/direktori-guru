// lib/db-adapter.js — one async API over SQLite (node:sqlite) and MySQL (mysql2).
// Boilerplate: copy as-is into every project, don't edit per app.
import { DatabaseSync } from 'node:sqlite' // if a future Node flags this name as deprecated, rename it here only
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const activeTx = new AsyncLocalStorage()

// node:sqlite refuses booleans, and Node versions differ on undefined — normalise for both backends
const clean = (params) =>
  params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))

function openSqlite(path, readOnly) {
  if (!readOnly) mkdirSync(dirname(path), { recursive: true })
  const conn = new DatabaseSync(path, { readOnly, timeout: 5000 })
  if (!readOnly) conn.exec('PRAGMA journal_mode = WAL')
  conn.exec('PRAGMA foreign_keys = ON')

  const q = {
    all: async (sql, p = []) => conn.prepare(sql).all(...clean(p)).map((r) => ({ ...r })),
    get: async (sql, p = []) => {
      const r = conn.prepare(sql).get(...clean(p))
      return r ? { ...r } : null
    },
    run: async (sql, p = []) => {
      const r = conn.prepare(sql).run(...clean(p))
      return { lastInsertId: Number(r.lastInsertRowid), changes: Number(r.changes) }
    },
    exec: async (sql) => {
      conn.exec(sql)
    },
  }

  // A single connection is shared by every request, so calls are queued: while a
  // transaction awaits between statements, no other request's SQL can slip into it.
  let tail = Promise.resolve()
  const queued = (fn) => {
    const p = tail.then(fn)
    tail = p.catch(() => {})
    return p
  }

  return {
    all: (sql, p) => queued(() => q.all(sql, p)),
    get: (sql, p) => queued(() => q.get(sql, p)),
    run: (sql, p) => queued(() => q.run(sql, p)),
    exec: (sql) => queued(() => q.exec(sql)),
    transaction: (fn) =>
      queued(async () => {
        conn.exec('BEGIN IMMEDIATE')
        try {
          const out = await fn(q)
          conn.exec('COMMIT')
          return out
        } catch (err) {
          conn.exec('ROLLBACK')
          throw err
        }
      }),
  }
}

async function openMysql(prefix) {
  const mysql = await import('mysql2/promise')
  const env = (key, fallback) => process.env[`${prefix}_${key}`] ?? fallback
  const pool = mysql.createPool({
    host: env('HOST', 'localhost'),
    port: Number(env('PORT', 3306)),
    user: env('USER'),
    password: env('PASSWORD'),
    database: env('NAME'),
    charset: 'utf8mb4',
    dateStrings: true, // timestamps come back as 'YYYY-MM-DD HH:MM:SS', same as SQLite
    decimalNumbers: true,
    connectionLimit: 10,
  })
  pool.on('connection', (c) => c.query("SET time_zone = '+00:00'")) // UTC, like SQLite's CURRENT_TIMESTAMP

  // mysql2 uses ? placeholders natively — no conversion needed
  const wrap = (c) => ({
    all: async (sql, p = []) => (await c.query(sql, clean(p)))[0],
    get: async (sql, p = []) => (await c.query(sql, clean(p)))[0][0] ?? null,
    run: async (sql, p = []) => {
      const [r] = await c.query(sql, clean(p))
      return { lastInsertId: r.insertId, changes: r.affectedRows }
    },
    exec: async (sql) => {
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) await c.query(stmt)
    },
  })

  return {
    ...wrap(pool),
    transaction: async (fn) => {
      const c = await pool.getConnection()
      try {
        await c.beginTransaction()
        const out = await fn(wrap(c))
        await c.commit()
        return out
      } catch (err) {
        await c.rollback()
        throw err
      } finally {
        c.release()
      }
    },
  }
}

// true for UNIQUE / PRIMARY KEY clashes on either backend (Python's IntegrityError case)
export const isUniqueViolation = (err) =>
  err?.code === 'ER_DUP_ENTRY' || err?.errcode === 2067 || err?.errcode === 1555

/**
 * createDb({ type, path, readOnly, envPrefix })
 *   type      'sqlite' (default) | 'mysql'
 *   path      SQLite file path (sqlite only)
 *   readOnly  open SQLite read-only (use for students.db)
 *   envPrefix e.g. 'APP_DB' → reads APP_DB_HOST, APP_DB_PORT, APP_DB_USER, ... (mysql only)
 *
 * Returns { type, all, get, run, exec, transaction } — every method is async.
 * The connection opens lazily on first use, so the app boots even if a DB is unreachable.
 */
export function createDb({ type = 'sqlite', path, readOnly = false, envPrefix }) {
  type = type.toLowerCase()
  let backend
  const open = () =>
    (backend ??= (
      type === 'mysql'
        ? openMysql(envPrefix)
        : Promise.resolve().then(() => openSqlite(path, readOnly))
    ).catch((err) => {
      backend = undefined // retry on the next call instead of caching the failure
      throw err
    }))

  const self = { type }
  const method = (name) => async (...args) => {
    if (activeTx.getStore() === self) {
      throw new Error(`db.${name}() called inside db.transaction() — use the tx argument instead`)
    }
    return (await open())[name](...args)
  }
  Object.assign(self, {
    all: method('all'), // → array of plain objects
    get: method('get'), // → plain object or null
    run: method('run'), // → { lastInsertId, changes }
    exec: method('exec'), // multi-statement DDL, no params
    transaction: async (fn) => {
      if (activeTx.getStore() === self) throw new Error('Nested db.transaction() is not supported')
      return (await open()).transaction((tx) => activeTx.run(self, () => fn(tx)))
    },
  })
  return self
}
