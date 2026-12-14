// routes/interaction.js — /api/interaction: the OIDC interaction (docs/API.md §3, D-OIDC-3/4).
// The provider's `_interaction` cookie is path-scoped to /api/interaction/<uid>, so everything that needs it lives
// here. `/finish` re-checks everything server-side (full session, role in THIS client): it never trusts the
// provider's own session (trap 5) and never finishes by uid alone (the cookie must match).
import { Hono } from 'hono'
import { config } from '../config.js'
import { db } from '../db.js'
import { fail } from '../lib/errors.js'
import { effectiveRoles, requires2fa } from '../lib/roles.js'
import { clientIp, setSessionCookie } from '../middleware/auth.js'
import { OIDC_SCOPES, getProvider } from '../oidc/provider.js'
import { writeAudit } from '../queries/audit.js'
import { findAppByClientId, hasDeniedAudit } from '../queries/oidc.js'
import { getUserRoleRows } from '../queries/roles.js'
import { rotateSession } from '../queries/sessions.js'
import { countPasskeys } from '../queries/users.js'

const router = new Hono()

const epoch = (iso) => Math.floor(Date.parse(iso) / 1000)

function provider() {
  const p = getProvider()
  if (!p) fail(503, 'not_found', 'OIDC belum tersedia.')
  return p
}

/** The provider's interaction for this request's `_interaction` cookie, which must be :uid. */
async function loadInteraction(c) {
  const { incoming, outgoing } = c.env ?? {}
  if (!incoming || !outgoing) fail(400, 'interaction_expired')
  let details
  try {
    details = await provider().interactionDetails(incoming, outgoing)
  } catch {
    fail(400, 'interaction_expired') // SessionNotFound: no cookie, wrong cookie, or expired
  }
  if (details.uid !== c.req.param('uid')) fail(400, 'interaction_expired')
  return { details, incoming, outgoing }
}

const rolesIn = async (user, clientId) => effectiveRoles(await getUserRoleRows(db, user.id), clientId)

/**
 * Forced 2FA (SPEC): a role with requires_2fa may have been granted after this full session was created. A full
 * session of a user with neither TOTP nor a passkey is downgraded to `needs_totp_setup` (rotated: new token, new
 * cookie), so the SPA shows its forced TOTP setup step. Returns true when it downgraded.
 */
async function enforce2fa(c, session, user) {
  if (session?.stage !== 'full' || !user || user.totpEnabled) return false
  const rows = await getUserRoleRows(db, user.id)
  if (!requires2fa(rows) || (await countPasskeys(db, user.id)) > 0) return false
  const out = await db.transaction((tx) => rotateSession(tx, session, { stage: 'needs_totp_setup', amr: session.amr }))
  setSessionCookie(c, out.token, 'needs_totp_setup')
  c.set('session', out.session)
  return true
}

async function auditDenied(c, user, clientId, app, uid) {
  if (await hasDeniedAudit(db, user.id, uid)) return
  await writeAudit(db, { actor: user, action: 'oidc.denied', targetType: 'app', targetId: clientId, appId: app?.id ?? null, ip: clientIp(c), detail: { client_id: clientId, interaction: uid } })
}

// Browser navigation from the provider → the SPA's sign-in page (any stage, API §1).
// Forced 2FA is applied here, before the SPA loads: its /auth/me and /details run in parallel, so a downgrade inside
// /details would leave /auth/me reporting a stale `full` stage. Only for a valid interaction; always a 303.
router.get('/:uid', async (c) => {
  try {
    await loadInteraction(c)
    await enforce2fa(c, c.get('session'), c.get('user'))
  } catch {}
  return c.redirect(`${config.origin}/log-masuk?uid=${encodeURIComponent(c.req.param('uid'))}`, 303)
})

router.get('/:uid/details', async (c) => {
  const { details } = await loadInteraction(c)
  const clientId = String(details.params.client_id ?? '')
  const app = await findAppByClientId(db, clientId)
  await enforce2fa(c, c.get('session'), c.get('user'))
  const session = c.get('session')
  const user = c.get('user')
  const full = session?.stage === 'full'
  const hasRole = full && !app?.isDirectory && (await rolesIn(user, clientId)).length > 0
  if (full && !hasRole) await auditDenied(c, user, clientId, app, details.uid)
  return c.json({
    uid: details.uid,
    client: { clientId, name: app?.name ?? clientId },
    session: full ? 'full' : session ? 'partial' : 'none',
    canFinish: hasRole,
    noAccess: full && !hasRole,
    user: full ? { name: user.name, username: user.username } : null,
  })
})

router.post('/:uid/finish', async (c) => {
  const session = c.get('session')
  const user = c.get('user')
  if (session?.stage !== 'full' || !user || user.status !== 'active') fail(401, 'not_authenticated') // never a partial session
  if (await enforce2fa(c, session, user)) fail(403, 'wrong_stage') // forced 2FA setup first
  const { details, incoming, outgoing } = await loadInteraction(c)
  const clientId = String(details.params.client_id ?? '')
  const app = await findAppByClientId(db, clientId)
  const ip = clientIp(c)
  if (!app || !app.active || app.isDirectory || !(await rolesIn(user, clientId)).length) {
    await auditDenied(c, user, clientId, app, details.uid)
    fail(403, 'no_access')
  }

  const p = provider()
  let grant = details.grantId ? await p.Grant.find(details.grantId) : undefined
  if (!grant || grant.accountId !== user.sub || grant.clientId !== clientId) grant = new p.Grant({ accountId: user.sub, clientId })
  const requested = String(details.params.scope ?? '').split(' ').filter((s) => OIDC_SCOPES.includes(s))
  if (requested.length) grant.addOIDCScope(requested.join(' '))
  const grantId = await grant.save()

  const redirectTo = await p.interactionResult(
    incoming,
    outgoing,
    {
      // ts = when the teacher actually authenticated (max_age); amr from the directory session (API §7)
      login: { accountId: user.sub, amr: session.amr, ts: epoch(session.createdAt), remember: false },
      consent: { grantId },
    },
    { mergeWithLastSubmission: false },
  )
  await writeAudit(db, { actor: user, action: 'oidc.signin', targetType: 'app', targetId: clientId, appId: app.id, ip, detail: { client_id: clientId } })
  return c.json({ redirectTo })
})

router.post('/:uid/abort', async (c) => {
  const { incoming, outgoing } = await loadInteraction(c)
  const redirectTo = await provider().interactionResult(
    incoming,
    outgoing,
    { error: 'access_denied', error_description: 'Log masuk dibatalkan atau tiada akses.' },
    { mergeWithLastSubmission: false },
  )
  return c.json({ redirectTo })
})

export default router
