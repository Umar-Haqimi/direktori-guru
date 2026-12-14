// oidc/revoke.js — INTERFACE FROZEN (signatures); called by the admin lane (SPEC F20, trap 5).
// Both work inside or outside a request, and are safe to call when the user/client has no grants.
// They go straight to SQL (queries/oidc.js), never through the provider: inside a caller's db.transaction() only the
// `tx` handle may be used, and deleting rows is exactly what the provider's own revoke does (D-OIDC-12).
import { db } from '../db.js'
import {
  TOKEN_MODELS,
  deleteAccountRecords,
  deleteGrantAndTokens,
  grantIdsForAccount,
  idsForClient,
} from '../queries/oidc.js'
import { deleteUserSessions } from '../queries/sessions.js'

const inTx = (tx, fn) => (tx ? fn(tx) : db.transaction(fn))

/** Revoke every grant, refresh token and access token of a user (all clients), and delete their
 *  directory sessions. `userId` is `users.id` (a `users.sub` string is accepted too). Pass `tx` to run the
 *  session/grant deletes in the caller's transaction. */
export async function revokeUser(userId, { tx } = {}) {
  return inTx(tx, async (q) => {
    let id = userId
    let sub = null
    if (typeof userId === 'string' && userId.startsWith('u_')) {
      sub = userId
      id = (await q.get('SELECT id FROM users WHERE sub = ?', [sub]))?.id ?? null
    } else if (userId != null) {
      sub = (await q.get('SELECT sub FROM users WHERE id = ?', [userId]))?.sub ?? null
    }
    if (sub) {
      for (const grantId of await grantIdsForAccount(q, sub)) await deleteGrantAndTokens(q, grantId)
      await deleteAccountRecords(q, sub) // tokens without a grant id, provider sessions, anything left
    }
    if (id != null) await deleteUserSessions(q, id)
  })
}

/** Revoke every grant/token issued to one client (app deactivated or secret rotated). */
export async function revokeClient(clientId, { tx } = {}) {
  if (typeof clientId !== 'string' || !clientId) return
  return inTx(tx, async (q) => {
    for (const { id } of await idsForClient(q, ['Grant'], clientId)) await deleteGrantAndTokens(q, id)
    for (const { model, id } of await idsForClient(q, TOKEN_MODELS, clientId)) {
      await q.run('DELETE FROM oidc_store WHERE model = ? AND id = ?', [model, id])
    }
  })
}
