// Shared setup for tests/oidc/*: the REAL server.js createServer() on a real port, openid-client as the app, and a
// cookie-jar "browser" that plays the SPA's part of the interaction. Import this FIRST (it sets the environment
// before config.js is loaded). With ./https-env.js imported first, ISSUER is https and requests are routed to the
// local port the way Traefik would (the dispatcher pins x-forwarded-* from ISSUER).
import net from 'node:net'
import assert from 'node:assert/strict'

const https = process.env.OIDC_TEST_HTTPS === '1'
const port = await new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port
    s.close(() => ok(p))
  })
})
process.env.PORT = String(port)
process.env.ISSUER = https ? 'https://auth.example.test' : `http://127.0.0.1:${port}`
process.env.ORIGIN = process.env.ISSUER

const auth = await import('../auth/helpers.js')
export const { db, config, mkUser, login, api, audits, sessionRows, limits, PASSWORD, codeAt } = auth
export const oc = await import('openid-client')
const { createServer } = await import('../../server.js')
const { sha256Hex, newToken } = await import('../../lib/secrets.js')
export { sha256Hex }
export const { revokeUser, revokeClient } = await import('../../oidc/revoke.js')

export const ISSUER = config.issuer
export const BASE = `http://127.0.0.1:${port}`
export const REDIRECTS = {
  'kawalan-kelas': 'https://kelas.umarh.my/api/auth/oidc/callback',
  laporan: 'https://laporan.umarh.my/api/auth/oidc/callback',
}
export const SECRETS = { 'kawalan-kelas': newToken(), laporan: newToken() }

export async function activateApps() {
  for (const [clientId, secret] of Object.entries(SECRETS)) {
    await db.run('UPDATE apps SET active = 1, secret_hash = ? WHERE client_id = ?', [sha256Hex(secret), clientId])
  }
}
await activateApps()

export const { server, provider } = await createServer()
await new Promise((ok) => server.listen(port, '127.0.0.1', ok))
export const stop = () => {
  server.closeAllConnections()
  server.close()
}

/** Link a user to an app's legacy id. */
export async function linkLegacy(userId, clientId, legacyId) {
  const app = await db.get('SELECT id FROM apps WHERE client_id = ?', [clientId])
  await db.run('INSERT INTO user_app_links (user_id, app_id, legacy_user_id, linked_at) VALUES (?, ?, ?, ?)', [userId, app.id, legacyId, new Date().toISOString()])
}

/** A network function: sends anything addressed to the issuer to the local server (as Traefik would). */
export const netFetch = (url, opts = {}) => {
  const u = new URL(url)
  return fetch(BASE + u.pathname + u.search, { ...opts, redirect: 'manual' })
}

// ---------------------------------------------------------------- the app (openid-client)
const cfgCache = new Map()
export async function appConfig(clientId, { secret = SECRETS[clientId], method = 'basic' } = {}) {
  const key = `${clientId}|${secret}|${method}`
  if (!cfgCache.has(key)) {
    const authMethod = method === 'post' ? oc.ClientSecretPost(secret) : oc.ClientSecretBasic(secret)
    const cfg = await oc.discovery(new URL(ISSUER), clientId, undefined, authMethod, {
      execute: https ? [] : [oc.allowInsecureRequests],
      [oc.customFetch]: netFetch,
    })
    cfg[oc.customFetch] = netFetch
    cfgCache.set(key, cfg)
  }
  return cfgCache.get(key)
}

export async function authUrl(clientId, { scope = 'openid profile offline_access roles', pkce = true, extra = {}, redirectUri = REDIRECTS[clientId], cfg } = {}) {
  cfg ??= await appConfig(clientId)
  const verifier = oc.randomPKCECodeVerifier()
  const state = oc.randomState()
  const nonce = oc.randomNonce()
  const params = { redirect_uri: redirectUri, scope, state, nonce, ...extra }
  if (pkce) Object.assign(params, { code_challenge: await oc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' })
  return { url: oc.buildAuthorizationUrl(cfg, params), verifier, state, nonce, cfg }
}

// ---------------------------------------------------------------- the browser
export class Browser {
  jar = new Map() // name -> { value, path }
  log = []
  async fetch(url, opts = {}) {
    const u = new URL(url)
    const h = new Headers(opts.headers)
    h.set('origin', config.origin)
    const cookie = [...this.jar].filter(([, c]) => u.pathname === c.path || u.pathname.startsWith(c.path.replace(/\/?$/, '/'))).map(([n, c]) => `${n}=${c.value}`)
    if (cookie.length) h.set('cookie', cookie.join('; '))
    const res = await fetch(BASE + u.pathname + u.search, { ...opts, headers: h, redirect: 'manual' })
    for (const sc of res.headers.getSetCookie()) {
      const [nv, ...attrs] = sc.split(';')
      const i = nv.indexOf('=')
      const name = nv.slice(0, i)
      const value = nv.slice(i + 1)
      const path = attrs.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith('path='))?.slice(5) ?? '/'
      if (/expires=Thu, 01 Jan 1970/i.test(sc) || /max-age=0/i.test(sc) || value === '') this.jar.delete(name)
      else this.jar.set(name, { value, path })
    }
    this.log.push(`${opts.method ?? 'GET'} ${u.pathname} ${res.status}`)
    return res
  }
  json(method, path, body) {
    return this.fetch(ISSUER + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  get token() {
    return this.jar.get('dg_session')?.value
  }
  /** password, then the TOTP code when the account has one. @returns {{ status, body }} of the last step */
  async signIn(username, password = PASSWORD, secret = null) {
    limits.clearLoginLimits()
    const r = await this.json('POST', '/api/auth/password', { username, password })
    let out = { status: r.status, body: await r.json() }
    if (out.body.stage === 'password_ok' && secret) {
      const t = await this.json('POST', '/api/auth/totp', { code: await codeAt(secret) })
      out = { status: t.status, body: await t.json() }
    }
    return out
  }
  /** Play the SPA's /log-masuk page for an interaction: sign in if there is no session, then finish. */
  async interact(uid, { user, abort = false } = {}) {
    const d = await (await this.json('GET', `/api/interaction/${uid}/details`)).json()
    if (abort) return { details: d, ...(await this.#post(uid, 'abort')) }
    let signedIn = false
    if (d.session === 'none' && user) {
      const s = await this.signIn(user.username, user.password, user.secret)
      assert.equal(s.body.stage, 'full', `sign-in: ${JSON.stringify(s.body)}`)
      signedIn = true
    }
    return { details: d, signedIn, ...(await this.#post(uid, 'finish')) }
  }
  async #post(uid, what) {
    const r = await this.json('POST', `/api/interaction/${uid}/${what}`)
    const body = await r.json()
    return { status: r.status, body, redirectTo: body.redirectTo }
  }
  /** Follow redirects from an authorization URL until the app's redirect_uri (or a dead end). */
  async navigate(url, opts = {}) {
    const trace = []
    for (let i = 0; i < 25; i++) {
      const u = new URL(url)
      if (Object.values(REDIRECTS).some((r) => url.startsWith(r))) return { callback: u, trace }
      if (u.pathname === '/log-masuk') {
        const r = await this.interact(u.searchParams.get('uid'), opts)
        trace.push(r)
        if (!r.redirectTo) return { failed: r, trace }
        url = r.redirectTo
        continue
      }
      const res = await this.fetch(url)
      if (res.status >= 300 && res.status < 400) {
        url = new URL(res.headers.get('location'), url).href
        continue
      }
      return { res, trace }
    }
    throw new Error('too many redirects')
  }
  /** The whole app-side login: authorize → interactions → callback → code exchange. */
  async appLogin(clientId, { user, ...o } = {}) {
    const a = await authUrl(clientId, o)
    const nav = await this.navigate(a.url.href, { user })
    if (!nav.callback) return { ...nav, a }
    const tokens = await oc.authorizationCodeGrant(a.cfg, nav.callback, { pkceCodeVerifier: a.verifier, expectedState: a.state, expectedNonce: a.nonce })
    return { ...nav, a, tokens, claims: tokens.claims(), cfg: a.cfg }
  }
}

export const userinfo = (accessToken) => fetch(`${BASE}/oidc/me`, { headers: { authorization: `Bearer ${accessToken}` } })

/** The error code of a rejected openid-client call. */
export async function oidcError(promise) {
  try {
    await promise
  } catch (e) {
    return e.error ?? e.cause?.[0]?.parameters?.error ?? e.code ?? e.name
  }
  return null
}
