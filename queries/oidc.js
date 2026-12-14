// queries/oidc.js — SQL for the OIDC provider: the adapter's `oidc_store`, signing keys, per-client account data
// and the revoke helpers (D-OIDC-11..13). `q` is db or a transaction handle; inside db.transaction() ONLY the tx
// handle may be used (lib/db-adapter.js throws otherwise), which is why oidc/revoke.js never goes through the provider.
import { now } from '../db.js'

const iso = (ms) => new Date(ms).toISOString()

// ---------------------------------------------------------------- oidc_store (adapter)

/** Insert or replace one record. Index columns come from the payload (D-OIDC-11). */
export async function storeUpsert(q, model, id, payload, expiresInSeconds) {
  const expiresAt = expiresInSeconds ? iso(Date.now() + expiresInSeconds * 1000) : null
  const args = [
    model,
    id,
    JSON.stringify(payload),
    payload.grantId ?? null,
    payload.accountId ?? null,
    payload.uid ?? null,
    payload.userCode ?? null,
    expiresAt,
  ]
  // REPLACE INTO is one atomic statement on both SQLite and MySQL (concurrent upserts of a key cannot clash) and,
  // like a new record, leaves consumed_at cleared
  await q.run(
    `REPLACE INTO oidc_store (model, id, payload, grant_id, account_id, uid, user_code, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args,
  )
}

/** Row → the payload the provider expects (with `consumed` in epoch seconds), or undefined if missing/expired. */
function toPayload(r) {
  if (!r) return undefined
  if (r.expires_at && r.expires_at <= now()) return undefined
  const payload = JSON.parse(r.payload)
  if (r.consumed_at) payload.consumed = Math.floor(Date.parse(r.consumed_at) / 1000)
  return payload
}

const COLS = 'payload, expires_at, consumed_at'

export const storeFind = async (q, model, id) =>
  toPayload(await q.get(`SELECT ${COLS} FROM oidc_store WHERE model = ? AND id = ?`, [model, id]))

export const storeFindByUid = async (q, model, uid) =>
  toPayload(await q.get(`SELECT ${COLS} FROM oidc_store WHERE model = ? AND uid = ?`, [model, uid]))

export const storeFindByUserCode = async (q, model, userCode) =>
  toPayload(await q.get(`SELECT ${COLS} FROM oidc_store WHERE model = ? AND user_code = ?`, [model, userCode]))

export const storeConsume = (q, model, id) =>
  q.run('UPDATE oidc_store SET consumed_at = ? WHERE model = ? AND id = ?', [now(), model, id])

export const storeDestroy = (q, model, id) => q.run('DELETE FROM oidc_store WHERE model = ? AND id = ?', [model, id])

export const storeRevokeByGrantId = (q, model, grantId) =>
  q.run('DELETE FROM oidc_store WHERE model = ? AND grant_id = ?', [model, grantId])

/** Housekeeping: drop expired records. */
export const purgeExpiredStore = (q) => q.run('DELETE FROM oidc_store WHERE expires_at IS NOT NULL AND expires_at <= ?', [now()])

// ---------------------------------------------------------------- clients (apps table)

/** Active, non-directory app as OIDC client metadata, or undefined (→ invalid_client). D-OIDC-7. */
export async function findClientMetadata(q, clientId) {
  if (typeof clientId !== 'string' || !clientId) return undefined
  const a = await q.get(
    `SELECT client_id, secret_hash, redirect_uris, post_logout_redirect_uris, dev
       FROM apps WHERE client_id = ? AND active = 1 AND is_directory = 0`,
    [clientId],
  )
  if (!a || !a.secret_hash) return undefined // an app with no secret can never authenticate
  const list = (json) => {
    try {
      const v = JSON.parse(json || '[]')
      return Array.isArray(v) ? v.filter((u) => typeof u === 'string') : []
    } catch {
      return []
    }
  }
  // Defence in depth for trap 12: oidc-provider v9 accepts any http:// redirect URI, so only https (and, for dev
  // apps, loopback http) is ever offered to it, whatever is in the table.
  const allowed = (u) => {
    try {
      const p = new URL(u)
      if (p.protocol === 'https:') return true
      return !!a.dev && p.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(p.hostname)
    } catch {
      return false
    }
  }
  return {
    client_id: a.client_id,
    client_secret: a.secret_hash, // sha256 hex; compared hash-to-hash (D-OIDC-6)
    redirect_uris: list(a.redirect_uris).filter(allowed),
    post_logout_redirect_uris: list(a.post_logout_redirect_uris).filter(allowed),
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    response_modes: ['query'], // no form_post / fragment (SPEC trap 14)
    token_endpoint_auth_method: 'client_secret_basic',
    id_token_signed_response_alg: 'RS256',
  }
}

/** { id, clientId, name, active, isDirectory } or null. */
export async function findAppByClientId(q, clientId) {
  const a = await q.get('SELECT id, client_id, name, active, is_directory FROM apps WHERE client_id = ?', [clientId])
  return a && { id: a.id, clientId: a.client_id, name: a.name, active: !!a.active, isDirectory: !!a.is_directory }
}

// ---------------------------------------------------------------- accounts

/** The user for a `sub` (any status), or null. */
export async function findUserBySub(q, sub) {
  const u = await q.get('SELECT id, sub, username, name, status FROM users WHERE sub = ?', [sub])
  return u && { id: u.id, sub: u.sub, username: u.username, name: u.name, status: u.status }
}

/** The user's legacy id in one app (user_app_links), or undefined. */
export async function getLegacyId(q, userId, clientId) {
  const r = await q.get(
    `SELECT l.legacy_user_id FROM user_app_links l JOIN apps a ON a.id = l.app_id
      WHERE l.user_id = ? AND a.client_id = ?`,
    [userId, clientId],
  )
  return r ? Number(r.legacy_user_id) : undefined
}

/** The directory session row (+ owner's name) for a session cookie token hash, or null. */
export const findSessionOwner = (q, id) =>
  q.get('SELECT s.id, s.user_id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?', [id])

/** Has an oidc.denied audit row already been written for this user and interaction? */
export async function hasDeniedAudit(q, userId, interactionUid) {
  const r = await q.get("SELECT 1 AS x FROM audit_log WHERE action = 'oidc.denied' AND actor_id = ? AND detail LIKE ? ESCAPE '!'", [
    userId,
    `%${`"interaction":${JSON.stringify(String(interactionUid))}`.replace(/[!%_]/g, '!$&')}%`,
  ])
  return !!r
}

// ---------------------------------------------------------------- signing keys (D-OIDC-13)

/** Newest active key first, then retired ones (still published so old tokens verify). */
export const listSigningKeys = (q) => q.all('SELECT kid, jwk_enc, created_at, retired_at FROM signing_keys ORDER BY created_at DESC, kid')

export const insertSigningKey = (q, { kid, jwkEnc }) =>
  q.run('INSERT INTO signing_keys (kid, jwk_enc, created_at) VALUES (?, ?, ?)', [kid, jwkEnc, now()])

// ---------------------------------------------------------------- revoke

const TOKEN_MODELS = ['AccessToken', 'RefreshToken', 'AuthorizationCode']

/** grant ids of every Grant held by an account (sub). */
export async function grantIdsForAccount(q, sub) {
  const rows = await q.all("SELECT id FROM oidc_store WHERE model = 'Grant' AND account_id = ?", [sub])
  return rows.map((r) => r.id)
}

const likeEscape = (s) => s.replace(/[!%_]/g, (c) => `!${c}`)

/** Ids of the records of the given models whose payload.clientId equals clientId. */
export async function idsForClient(q, models, clientId) {
  const pattern = `%${likeEscape(`"clientId":${JSON.stringify(clientId)}`)}%`
  const out = []
  for (const model of models) {
    const rows = await q.all("SELECT id, payload FROM oidc_store WHERE model = ? AND payload LIKE ? ESCAPE '!'", [model, pattern])
    for (const r of rows) {
      try {
        if (JSON.parse(r.payload).clientId === clientId) out.push({ model, id: r.id })
      } catch {}
    }
  }
  return out
}

/** Delete every token record that hangs off a grant, then the grant itself. */
export async function deleteGrantAndTokens(q, grantId) {
  await q.run('DELETE FROM oidc_store WHERE grant_id = ?', [grantId])
  await q.run("DELETE FROM oidc_store WHERE model = 'Grant' AND id = ?", [grantId])
}

/** Sub of a user by id / id of a user by sub (null when unknown). */
export const findUserSub = async (q, id) => (await q.get('SELECT sub FROM users WHERE id = ?', [id]))?.sub ?? null
export const findUserIdBySub = async (q, sub) => (await q.get('SELECT id FROM users WHERE sub = ?', [sub]))?.id ?? null

/** Everything an account owns in the store except in-flight interactions: grants, tokens, provider sessions. */
export const deleteAccountRecords = (q, sub) => q.run("DELETE FROM oidc_store WHERE account_id = ? AND model <> 'Interaction'", [sub])

export { TOKEN_MODELS }
