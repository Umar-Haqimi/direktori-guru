// oidc/revoke.js — INTERFACE FROZEN; body owned by the OIDC task. Called by the admin lane (SPEC F20, trap 5).
// Both must work inside or outside a request, and must be safe to call when the user/client has no grants.

/** Revoke every grant, refresh token and access token of a user (all clients), and delete their
 *  directory sessions. Pass `tx` to run the session/grant deletes in the caller's transaction. */
export async function revokeUser(userId, { tx } = {}) {
  void userId
  void tx
}

/** Revoke every grant/token issued to one client (app deactivated or secret rotated). */
export async function revokeClient(clientId, { tx } = {}) {
  void clientId
  void tx
}
