// Shared setup for tests/admin/users/*: the auth helpers plus a recording stand-in for oidc/revoke.js.
// Import FIRST in a test file. The real revokeUser belongs to the OIDC task; here every call is recorded in
// globalThis.__revoked so a test can prove the admin routes call it (inside their transaction).
import { registerHooks } from 'node:module'

globalThis.__revoked = []
const realUrl = new URL('../../../oidc/revoke.js', import.meta.url).href
// re-export everything real; only revokeUser is replaced (a local export wins over `export *`)
const recorder = `
export * from ${JSON.stringify(realUrl + '?real')}
export async function revokeUser(userId, opts = {}) {
  globalThis.__revoked.push({ userId, hasTx: !!opts.tx })
}
`
registerHooks({
  resolve(specifier, context, next) {
    const r = next(specifier, context)
    if (r.url.endsWith('/oidc/revoke.js')) /* the '?real' URL does not end this way, so it is not intercepted */ return { ...r, url: `data:text/javascript,${encodeURIComponent(recorder)}`, shortCircuit: true }
    return r
  },
})

const h = await import('../../auth/helpers.js') // after the hook, so the app picks up the recorder
export const { api, app, config, db, login, mkUser, roleQ, userRow, audits, sessionRows, PASSWORD, SESSION_COOKIE } = h
const { login: signIn, mkUser: makeUser } = h

export const revoked = () => globalThis.__revoked

/** A signed-in actor with the given direct roles (TOTP-requiring roles: the stage is promoted as sign-in would). */
export async function actor(roles = [], o = {}) {
  const user = await makeUser({ roles, ...o })
  const r = await signIn(user.username)
  await db.run("UPDATE sessions SET stage = 'full' WHERE user_id = ?", [user.id])
  return { user, token: r.token }
}

export const owner = (o) => actor([['direktori', 'pemilik']], o)
export const pentadbir = (o) => actor([['direktori', 'pentadbir']], o)
export const manager = (clientId = 'kawalan-kelas', key = 'pkhem', o) => actor([[clientId, key]], o)
export const teacher = (o) => actor([['direktori', 'pengguna']], o)
