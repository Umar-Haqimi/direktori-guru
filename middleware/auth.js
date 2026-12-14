// middleware/auth.js — session loading and access guards (docs/API.md §0).
// INTERFACE FROZEN (export names + behaviour in docs/API.md); body owned by the sign-in core task.

/** Global on /api/*: sets c.get('session') and c.get('user') (or null). Stub: anonymous. */
export async function loadSession(c, next) {
  c.set('session', null)
  c.set('user', null)
  await next()
}
const stub = (name) => async () => {
  throw new Error(`not implemented: ${name}`)
}
/** 401 not_authenticated without a session; 403 wrong_stage when the stage isn't listed. */
export const requireStage = (...stages) => stub(`requireStage(${stages})`)
export const requireFull = stub('requireFull')
/** full + direktori:pentadbir|pemilik (lib/roles.isDirectoryAdmin). Sets c.get('roleRows'). */
export const requireDirectoryAdmin = stub('requireDirectoryAdmin')
/** full + directory admin or manager of ≥1 app (lib/roles.canUseAdminArea). Sets c.get('roleRows'). */
export const requireAdminArea = stub('requireAdminArea')
/** Client IP: config.clientIpHeader (first value) when set, else the socket address. */
export const clientIp = () => null
