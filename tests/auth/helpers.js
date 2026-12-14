// Shared setup for tests/auth/*: in-memory SQLite, the real app, a fixed password hash, request helpers.
// Import this module FIRST in a test file (it sets the environment before config.js is loaded).
import crypto from 'node:crypto'

process.env.APP_DB_TYPE = 'sqlite'
process.env.APP_DB_PATH = ':memory:'
if (!process.env.NO_IP_HEADER) process.env.CLIENT_IP_HEADER = 'x-test-ip'

export const { default: app } = await import('../../app.js')
export const { db, initDb } = await import('../../db.js')
export const { config, SESSION_COOKIE } = await import('../../config.js')
export const { hashPassword } = await import('../../lib/passwords.js')
export const { encrypt, sha256Hex } = await import('../../lib/secrets.js')
export const totp = await import('../../lib/totp.js')
export const roleQ = await import('../../queries/roles.js')
export const limits = await import('../../middleware/limits.js')

await initDb()
await db.run("UPDATE apps SET active = 1 WHERE client_id = 'kawalan-kelas'") // laporan stays inactive on purpose

export const PASSWORD = 'Kata-Laluan-123'
const hashed = await hashPassword(PASSWORD)
let seq = 0
const at = () => new Date().toISOString()

/**
 * Insert a user. Options: username, password (default PASSWORD), status, mustChange, tempExpiresAt, totpSecret
 * (enables TOTP), roles: [[clientId, roleKey], …] (direct grants).
 */
export async function mkUser(o = {}) {
  seq += 1
  const totpSecret = o.totpSecret === true ? totp.newSecret() : o.totpSecret
  const username = o.username ?? `guru${seq}`
  const hash = o.password ? await hashPassword(o.password) : (o.hash ?? hashed)
  const r = await db.run(
    `INSERT INTO users (sub, username, name, status, password_hash, must_change_password, temp_password_expires_at,
        password_changed_at, totp_secret_enc, totp_enabled, webauthn_user_handle, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `u_${username}`,
      username,
      o.name ?? `Cikgu ${username}`,
      o.status ?? 'active',
      hash,
      o.mustChange ? 1 : 0,
      o.tempExpiresAt ?? null,
      at(),
      totpSecret ? encrypt(totpSecret, config.keys.totp) : null,
      totpSecret ? 1 : 0,
      crypto.randomBytes(32).toString('base64url'),
      at(),
    ],
  )
  const id = r.lastInsertId
  for (const [clientId, key] of o.roles ?? []) {
    const role = await roleQ.findAppRole(db, clientId, key)
    await roleQ.setDirectRole(db, { userId: id, appId: role.appId, roleId: role.id })
  }
  return { id, username, sub: `u_${username}`, password: o.password ?? PASSWORD, secret: totpSecret }
}

export const userRow = (id) => db.get('SELECT * FROM users WHERE id = ?', [id])
export const audits = (action) => db.all('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action])
export const sessionRows = (userId) => db.all('SELECT * FROM sessions WHERE user_id = ?', [userId])

/** Fetch against the app. `cookie` = token; returns { res, status, body, token (new cookie token or null), setCookie }. */
export async function api(method, path, { body, cookie, ip = '10.0.0.1', headers = {} } = {}) {
  const h = { origin: config.origin, 'x-test-ip': ip, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36', ...headers }
  if (body !== undefined) h['content-type'] = 'application/json'
  if (cookie) h.cookie = `${SESSION_COOKIE}=${cookie}`
  const res = await app.request(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
  const setCookie = res.headers.get('set-cookie')
  const m = setCookie && new RegExp(`${SESSION_COOKIE}=([^;]*)`).exec(setCookie)
  let json = null
  try {
    json = await res.json()
  } catch {}
  return { res, status: res.status, body: json, setCookie, token: m && m[1] ? m[1] : null }
}

export const login = (username, password = PASSWORD, opts = {}) =>
  api('POST', '/api/auth/password', { body: { username, password }, ...opts })

/** A code the TOTP replay guard has not seen: the code for `stepsAhead` 30 s steps from now. */
export const codeAt = async (secret, stepsAhead = 0) => totp.generateCode(secret, Date.now() + stepsAhead * 30000)

/** Full session for a fresh user (password only). Returns { user, token }. */
export async function signedIn(o = {}) {
  const user = await mkUser(o)
  const r = await login(user.username)
  if (r.body?.stage !== 'full') throw new Error(`expected full, got ${JSON.stringify(r.body)}`)
  return { user, token: r.token }
}

// ---------------------------------------------------------------- software authenticator (as tests/lib/webauthn)
const origin = 'http://localhost:5173'
const rpHash = crypto.createHash('sha256').update('localhost').digest()
const cb = (v) => {
  const h = (m, n) => (n < 24 ? Buffer.from([(m << 5) | n]) : n < 256 ? Buffer.from([(m << 5) | 24, n]) : Buffer.from([(m << 5) | 25, n >> 8, n & 255]))
  if (typeof v === 'number') return v >= 0 ? h(0, v) : h(1, -1 - v)
  if (Buffer.isBuffer(v)) return Buffer.concat([h(2, v.length), v])
  if (typeof v === 'string') {
    const b = Buffer.from(v)
    return Buffer.concat([h(3, b.length), b])
  }
  if (v instanceof Map) return Buffer.concat([h(5, v.size), ...[...v].flatMap(([k, x]) => [cb(k), cb(x)])])
}

export function authenticator() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const j = publicKey.export({ format: 'jwk' })
  const cose = cb(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x, 'base64url')], [-3, Buffer.from(j.y, 'base64url')]]))
  const credId = crypto.randomBytes(16)
  return {
    credId: credId.toString('base64url'),
    cose,
    get(challenge, counter, userHandle, o = origin) {
      const ad = Buffer.concat([rpHash, Buffer.from([0x05]), Buffer.from([0, 0, 0, counter])])
      const c = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: o, crossOrigin: false }))
      const sig = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(c).digest()]), privateKey)
      return {
        id: this.credId,
        rawId: this.credId,
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: c.toString('base64url'), authenticatorData: ad.toString('base64url'), signature: sig.toString('base64url'), userHandle },
      }
    },
  }
}

/** Register a software authenticator's credential directly in the DB. */
export async function addPasskey(userId, auth) {
  await db.run(
    `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, device_name, created_at)
     VALUES (?, ?, ?, 0, '[]', 'Ujian', ?)`,
    [userId, auth.credId, auth.cose, at()],
  )
}
