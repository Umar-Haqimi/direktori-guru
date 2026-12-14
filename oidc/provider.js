// oidc/provider.js — builds the oidc-provider instance (config, routes, TTLs, keys, policy).
// INTERFACE FROZEN: `createProvider()` → Promise<Provider>. Config follows docs/DECISIONS.md D-OIDC-1..14.
import { randomBytes } from 'node:crypto'
import Provider, { interactionPolicy } from 'oidc-provider'
import { SESSION_COOKIE, TOKEN_TTL, DIRECTORY_CLIENT_ID, config } from '../config.js'
import { db } from '../db.js'
import { effectiveRoles } from '../lib/roles.js'
import { safeEqualHex, sha256Hex } from '../lib/secrets.js'
import { writeAudit } from '../queries/audit.js'
import { findSessionOwner, findUserBySub, getLegacyId, purgeExpiredStore } from '../queries/oidc.js'
import { getUserRoleRows } from '../queries/roles.js'
import { deleteSession } from '../queries/sessions.js'
import { DbAdapter } from './adapter.js'
import { loadJwks } from './keys.js'

const DAY = 24 * 60 * 60
export const OIDC_SCOPES = Object.freeze(['openid', 'profile', 'offline_access', 'roles'])

let current = null
/** The provider built by the last createProvider() call (routes/interaction.js uses it), or null. */
export const getProvider = () => current

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const page = (title, body, { script = '', nonce = '' } = {}) =>
  `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<title>${esc(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#222}</style></head>` +
  `<body>${body}${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`

/**
 * Per-client account (trap 1, P0). The requesting client is the ONLY thing that decides role/roles/legacy_id.
 * Returns undefined (→ invalid_grant at /token, invalid_token at /me) for a missing/disabled user or a user with no
 * role in that client, so a stale token or a refresh can never outlive the user's access.
 */
async function findAccount(ctx, sub, token) {
  const clientId = ctx?.oidc?.client?.clientId ?? token?.clientId
  if (!clientId || clientId === DIRECTORY_CLIENT_ID) return undefined
  const user = await findUserBySub(db, sub)
  if (!user || user.status !== 'active') return undefined
  const roles = effectiveRoles(await getUserRoleRows(db, user.id), clientId)
  if (!roles.length) return undefined
  const legacyId = await getLegacyId(db, user.id, clientId)
  return {
    accountId: sub,
    async claims(use) {
      return {
        sub,
        name: user.name,
        preferred_username: user.username,
        role: roles[0].key,
        roles: roles.map((r) => r.key),
        ...(legacyId !== undefined ? { legacy_id: legacyId } : {}),
        // for /oidc/me the amr comes from the access token (extraTokenClaims below); the id_token gets it from the code
        ...(use === 'userinfo' && token?.extra?.amr ? { amr: token.extra.amr } : {}),
      }
    },
  }
}

/** Login is requested on EVERY /oidc/auth unless this is the resume right after our interactionResult (D-OIDC-2). */
function buildPolicy() {
  const policy = interactionPolicy.base()
  const login = policy.get('login')
  login.checks.clear()
  login.checks.add(
    new interactionPolicy.Check('directory_session', 'the directory decides every time', (ctx) => !ctx.oidc.result?.login || !ctx.oidc.account),
  )
  return policy
}

export async function createProvider() {
  const jwks = await loadJwks()
  const r = (p) => `/oidc${p}`
  const provider = new Provider(config.issuer, {
    adapter: DbAdapter,
    findAccount,
    jwks,
    claims: { openid: ['sub', 'amr'], profile: ['name', 'preferred_username'], roles: ['role', 'roles', 'legacy_id'] },
    conformIdTokenClaims: false, // else role claims never reach the id_token (D-OIDC-5)
    extraTokenClaims: async (ctx) => {
      const src = ctx.oidc.entities.RefreshToken ?? ctx.oidc.entities.AuthorizationCode
      return src?.amr ? { amr: src.amr } : undefined
    },
    responseTypes: ['code'],
    pkce: { required: () => true }, // S256 is the only method v9 supports
    allowOmittingSingleRegisteredRedirectUri: false, // exact redirect URIs, always sent
    clientAuthMethods: ['client_secret_basic', 'client_secret_post'],
    clientDefaults: {
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
      id_token_signed_response_alg: 'RS256',
    },
    clientBasedCORS: () => false,
    rotateRefreshToken: true,
    // checkScope drops offline_access unless prompt=consent: issue refresh tokens from the grant type alone and never
    // bind them to the provider's own session (D-OIDC-8)
    issueRefreshToken: async (ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: async () => false,
    ttl: {
      AuthorizationCode: TOKEN_TTL.authorizationCode,
      IdToken: TOKEN_TTL.idToken,
      AccessToken: TOKEN_TTL.accessToken,
      RefreshToken: TOKEN_TTL.refreshToken,
      Grant: 365 * DAY,
      Session: 14 * DAY,
      Interaction: 3600,
    },
    cookies: {
      keys: config.keys.oidcCookies,
      long: { sameSite: 'lax' },
      short: { sameSite: 'lax' },
    },
    interactions: { policy: buildPolicy(), url: (ctx, interaction) => `/api/interaction/${interaction.uid}` },
    features: {
      devInteractions: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      resourceIndicators: { enabled: false },
      dPoP: { enabled: false },
      userinfo: { enabled: true },
      revocation: { enabled: true, allowedPolicy: async (ctx, client, token) => token.clientId === client.clientId },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource: async (ctx, form) => {
          const nonce = randomBytes(16).toString('base64')
          ctx.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'`)
          const withYes = form.replace('</form>', '<input type="hidden" name="logout" value="yes"/><noscript><button type="submit">Log keluar</button></noscript></form>')
          ctx.type = 'html'
          ctx.body = page('Log keluar', `<h1>Log keluar</h1><p>Sedang log keluar…</p>${withYes}`, { script: 'document.forms[0].submit()', nonce })
        },
        postLogoutSuccessSource: async (ctx) => {
          ctx.type = 'html'
          ctx.body = page('Log keluar', '<h1>Anda telah log keluar</h1><p>Anda boleh menutup tetingkap ini.</p>')
        },
      },
    },
    routes: {
      authorization: r('/auth'),
      token: r('/token'),
      userinfo: r('/me'),
      jwks: r('/jwks'),
      end_session: r('/session/end'),
      revocation: r('/token/revocation'),
      introspection: r('/token/introspection'),
      registration: r('/reg'),
      pushed_authorization_request: r('/request'),
    },
    renderError: async (ctx, out) => {
      ctx.type = 'html'
      ctx.body = page('Ralat', `<h1>Ralat</h1><p>Permintaan tidak dapat diteruskan. Kembali ke aplikasi dan cuba lagi.</p><p><small>${esc(out.error)}${out.error_description ? `: ${esc(out.error_description)}` : ''}</small></p>`)
    },
  })
  provider.proxy = true // trust X-Forwarded-Host/Proto; server.js pins them to ISSUER (D-OIDC-9)

  // Client secrets are stored as sha256 hex; the provider compares plaintext by default, so compare hash-to-hash
  // (D-OIDC-6). Safe because HS256 / client_secret_jwt are off. Locked by tests/oidc.
  provider.Client.prototype.compareClientSecret = function compareClientSecret(actual) {
    return safeEqualHex(this.clientSecret, sha256Hex(String(actual ?? '')))
  }

  // RP-initiated logout also ends the directory session (D-OIDC-10). Done on the CONFIRM step (the POST the logout
  // page submits), not on GET /oidc/session/end. NOTE this is not full CSRF protection: when the provider has no
  // session, end_session.js auto-posts logout=yes itself, so a top-level cross-site GET can still end the directory
  // session. That is accepted (it only signs the user out). The provider's resume step (/oidc/auth/<uid>) also auto-posts
  // this form when the browser's provider session belongs to ANOTHER account; that is an account switch, not a logout,
  // so it must not touch the directory session of the user who just signed in.
  provider.use(async (ctx, next) => {
    await next()
    if (ctx.oidc?.route !== 'end_session_confirm' || ctx.status < 300 || ctx.status >= 400 || !ctx.oidc.params?.logout) return
    try {
      const loc = ctx.response.get('location')
      const u = loc && new URL(loc, config.issuer)
      if (u && u.origin === new URL(config.issuer).origin && /^\/oidc\/auth\/[\w-]+$/.test(u.pathname)) return
    } catch {}
    try {
      const token = ctx.cookies.get(SESSION_COOKIE, { signed: false })
      if (token) {
        const id = sha256Hex(token)
        const s = await findSessionOwner(db, id)
        if (s) {
          await deleteSession(db, id)
          await writeAudit(db, { actor: { id: s.user_id, name: s.name }, action: 'logout', targetType: 'session', detail: { via: 'oidc' } })
        }
        ctx.cookies.set(SESSION_COOKIE, null, { signed: false, path: '/', httpOnly: true, sameSite: 'lax', secure: ctx.secure && config.cookieSecure })
      }
    } catch (err) {
      console.error('[oidc] could not end the directory session on logout:', err?.message)
    }
  })

  provider.on('server_error', (ctx, err) => {
    console.error(`[oidc] server_error on ${ctx?.oidc?.route ?? 'unknown route'}: ${err?.name}: ${err?.message}`)
  })

  // expired adapter rows are skipped on read; drop them now and then
  purgeExpiredStore(db).catch(() => {})
  setInterval(() => purgeExpiredStore(db).catch(() => {}), 60 * 60 * 1000).unref()

  current = provider
  return provider
}
