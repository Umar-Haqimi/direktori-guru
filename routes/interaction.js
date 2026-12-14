// routes/interaction.js — /api/interaction: the OIDC interaction (docs/API.md §3, D-OIDC-3/4).
// The provider's `_interaction` cookie is path-scoped to /api/interaction/<uid>, so everything that needs it lives
// here. `/finish` re-checks everything server-side (full session, role in THIS client): it never trusts the
// provider's own session (trap 5) and never finishes by uid alone (the cookie must match).
import { Hono } from 'hono'
import { config } from '../config.js'
import { db } from '../db.js'
import { fail } from '../lib/errors.js'
import { effectiveRoles } from '../lib/roles.js'
import { clientIp } from '../middleware/auth.js'
import { OIDC_SCOPES, getProvider } from '../oidc/provider.js'
import { writeAudit } from '../queries/audit.js'
import { findAppByClientId } from '../queries/oidc.js'
import { getUserRoleRows } from '../queries/roles.js'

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

// Browser navigation from the provider → the SPA's sign-in page (any stage, API §1).
router.get('/:uid', (c) => c.redirect(`${config.origin}/log-masuk?uid=${encodeURIComponent(c.req.param('uid'))}`, 303))

router.get('/:uid/details', async (c) => {
  const { details } = await loadInteraction(c)
  const clientId = String(details.params.client_id ?? '')
  const app = await findAppByClientId(db, clientId)
  const session = c.get('session')
  const user = c.get('user')
  const full = session?.stage === 'full'
  const hasRole = full && !app?.isDirectory && (await rolesIn(user, clientId)).length > 0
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
  const { details, incoming, outgoing } = await loadInteraction(c)
  const clientId = String(details.params.client_id ?? '')
  const app = await findAppByClientId(db, clientId)
  const ip = clientIp(c)
  if (!app || !app.active || app.isDirectory || !(await rolesIn(user, clientId)).length) {
    await writeAudit(db, { actor: user, action: 'oidc.denied', targetType: 'app', targetId: clientId, appId: app?.id ?? null, ip, detail: { client_id: clientId } })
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
