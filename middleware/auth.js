// middleware/auth.js — session loading and access guards (docs/API.md §0).
// INTERFACE FROZEN (export names + behaviour in docs/API.md); body owned by the sign-in core task.
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { FULL_SESSION_MS, PARTIAL_SESSION_MS, SESSION_COOKIE, config } from '../config.js'
import { db } from '../db.js'
import { fail } from '../lib/errors.js'
import { canUseAdminArea, isDirectoryAdmin } from '../lib/roles.js'
import { getUserRoleRows } from '../queries/roles.js'
import { findSessionByToken, touchSession } from '../queries/sessions.js'

const cookieOptions = (maxAgeMs) => ({
  httpOnly: true,
  sameSite: 'Lax',
  secure: config.cookieSecure,
  path: '/',
  maxAge: Math.floor(maxAgeMs / 1000),
})

/** Set the session cookie. Full sessions live 14 days (sliding), every other stage 10 minutes. */
export function setSessionCookie(c, token, stage) {
  setCookie(c, SESSION_COOKIE, token, cookieOptions(stage === 'full' ? FULL_SESSION_MS : PARTIAL_SESSION_MS))
}

export function clearSessionCookie(c) {
  // same flags as the cookie that set it (HttpOnly, SameSite, Path, Secure); deleteCookie only changes the expiry
  const { httpOnly, sameSite, secure, path } = cookieOptions(0)
  deleteCookie(c, SESSION_COOKIE, { httpOnly, sameSite, secure, path })
}

/** Global on /api/*: sets c.get('session') and c.get('user') (or null). */
export async function loadSession(c, next) {
  c.set('session', null)
  c.set('user', null)
  const token = getCookie(c, SESSION_COOKIE)
  if (token) {
    const found = await findSessionByToken(db, token)
    if (!found) {
      clearSessionCookie(c)
    } else {
      const { user, session } = found
      if (await touchSession(db, session)) {
        // sliding expiry: re-issue the cookie with a fresh Max-Age (full sessions only; partial ones never slide)
        if (session.stage === 'full') setSessionCookie(c, token, 'full')
      }
      c.set('session', session)
      c.set('user', user)
    }
  }
  await next()
}

/** 401 not_authenticated without a session; 403 wrong_stage when the stage isn't listed. */
export const requireStage =
  (...stages) =>
  async (c, next) => {
    const session = c.get('session')
    if (!session) fail(401, 'not_authenticated')
    if (!stages.includes(session.stage)) fail(403, 'wrong_stage')
    await next()
  }

export const requireFull = requireStage('full')

const requireRoles = (allowed) => async (c, next) => {
  await requireFull(c, async () => {})
  const rows = await getUserRoleRows(db, c.get('user').id)
  if (!allowed(rows)) fail(403, 'forbidden')
  c.set('roleRows', rows)
  await next()
}

/** full + direktori:pentadbir|pemilik (lib/roles.isDirectoryAdmin). Sets c.get('roleRows'). */
export const requireDirectoryAdmin = requireRoles(isDirectoryAdmin)
/** full + directory admin or manager of ≥1 app (lib/roles.canUseAdminArea). Sets c.get('roleRows'). */
export const requireAdminArea = requireRoles(canUseAdminArea)

/** Client IP: config.clientIpHeader (first value) when set, else the socket address. */
export function clientIp(c) {
  if (config.clientIpHeader) {
    const first = c.req.header(config.clientIpHeader)?.split(',')[0]?.trim()
    if (first) return first.slice(0, 64)
    // header configured but absent: do not fall back to a spoofable value; fall through to the socket
  }
  return c?.env?.incoming?.socket?.remoteAddress ?? null
}
