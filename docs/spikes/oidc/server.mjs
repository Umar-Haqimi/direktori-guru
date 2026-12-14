// Spike: oidc-provider 9.16.1 + Hono behind one Node http dispatcher (Direktori Guru M0).
import http from 'node:http';
import crypto from 'node:crypto';
import Provider, { interactionPolicy } from 'oidc-provider';
import { Hono } from 'hono';
import { getRequestListener } from '@hono/node-server';

export const ISSUER = process.env.ISSUER ?? 'https://auth.example.test';
const issuer = new URL(ISSUER);
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('base64url');

// ---- stand-ins for our DB -------------------------------------------------
export const USERS = { u_7Hq2: { username: 'ahmad.zaki', name: 'Ahmad Zaki', status: 'active',
  roles: { 'kawalan-kelas': ['pkhem', 'guru'], laporan: ['normal'] }, legacy: { 'kawalan-kelas': 42 } } };
export const CLIENT_SECRET = crypto.randomBytes(32).toString('base64url');
const APPS = { 'kawalan-kelas': { client_id: 'kawalan-kelas', client_secret: sha256(CLIENT_SECRET), // stored hashed
  redirect_uris: ['https://kelas.example.test/api/auth/oidc/callback', 'http://localhost:5173/api/auth/oidc/callback'],
  post_logout_redirect_uris: ['https://kelas.example.test/'], token_endpoint_auth_method: 'client_secret_basic' } };
export const rows = new Map(); export const seen = new Map(); export const stats = { interactions: 0, endedDirSessions: 0 };

class Adapter { // oidc_store(model, id, payload, grant_id, uid, user_code, expires_at, consumed_at)
  constructor(model) { this.model = model; }
  k(id) { return `${this.model}:${id}`; }
  async upsert(id, payload, expiresIn) {
    seen.set(this.model, { expiresIn, grantId: !!payload.grantId, uid: !!payload.uid, accountId: !!payload.accountId });
    rows.set(this.k(id), { model: this.model, id, payload, grantId: payload.grantId, uid: payload.uid,
      userCode: payload.userCode, expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null, consumedAt: null });
  }
  async find(id) {
    if (this.model === 'Client') return APPS[id]; // clients come from the `apps` table at request time
    const r = rows.get(this.k(id));
    if (!r || (r.expiresAt && r.expiresAt < Date.now())) return undefined;
    return r.consumedAt ? { ...r.payload, consumed: r.consumedAt } : r.payload;
  }
  async findByUid(uid) { for (const r of rows.values()) if (r.model === this.model && r.uid === uid) return this.find(r.id); }
  async findByUserCode(c) { for (const r of rows.values()) if (r.model === this.model && r.userCode === c) return this.find(r.id); }
  async consume(id) { const r = rows.get(this.k(id)); if (r) r.consumedAt = Math.floor(Date.now() / 1000); }
  async destroy(id) { rows.delete(this.k(id)); }
  async revokeByGrantId(grantId) { for (const [k, r] of rows) if (r.model === this.model && r.grantId === grantId) rows.delete(k); }
}

// per-client account lookup: the ONLY place role/roles/legacy_id are computed
function rolesFor(sub, clientId) { const u = USERS[sub]; return u?.status === 'active' ? (u.roles[clientId] ?? []) : []; }
async function findAccount(ctx, sub, token) {
  const clientId = ctx.oidc.client?.clientId ?? token?.clientId;
  const roles = rolesFor(sub, clientId);
  if (!roles.length) return undefined; // -> invalid_grant at /token, invalid_token at /me
  const u = USERS[sub];
  return { accountId: sub, async claims(use) {
    return { sub, name: u.name, preferred_username: u.username, role: roles[0], roles, legacy_id: u.legacy[clientId],
      ...(use === 'userinfo' && token?.extra?.amr ? { amr: token.extra.amr } : {}) };
  } };
}

// prompt policy: login ALWAYS required unless this request is the resume right after our interactionResult
const policy = interactionPolicy.base();
policy.get('login').checks.clear();
policy.get('login').checks.add(new interactionPolicy.Check('directory_session', 'directory decides every time',
  (ctx) => !ctx.oidc.result?.login || !ctx.oidc.account));

const jwk = { ...crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
const r = (p) => `/oidc${p}`;
export const provider = new Provider(ISSUER, {
  adapter: Adapter, findAccount, jwks: { keys: [jwk] },
  claims: { openid: ['sub', 'amr'], profile: ['name', 'preferred_username'], roles: ['role', 'roles', 'legacy_id'] },
  conformIdTokenClaims: false, // put scope claims (role…) into the id_token too
  extraTokenClaims: async (ctx) => { const s = ctx.oidc.entities.RefreshToken ?? ctx.oidc.entities.AuthorizationCode; return s?.amr ? { amr: s.amr } : undefined; },
  responseTypes: ['code'], pkce: { required: () => true },
  clientAuthMethods: ['client_secret_basic', 'client_secret_post'],
  clientDefaults: { grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'client_secret_basic', id_token_signed_response_alg: 'RS256' },
  clientBasedCORS: () => false, rotateRefreshToken: true,
  // checkScope drops offline_access unless prompt=consent (scopes.js:33-41); issue RTs from the grant type alone,
  // and never bind them to the provider's (untrusted, transient) session
  issueRefreshToken: async (ctx, client) => client.grantTypeAllowed('refresh_token'), expiresWithSession: async () => false,
  ttl: { AuthorizationCode: 60, IdToken: 600, AccessToken: 600, RefreshToken: 14 * 86400, Grant: 365 * 86400, Session: 14 * 86400, Interaction: 3600 },
  cookies: { keys: [crypto.randomBytes(32).toString('base64url')] },
  interactions: { policy, url: (ctx, i) => `/api/interaction/${i.uid}` },
  features: { devInteractions: { enabled: false }, revocation: { enabled: true, allowedPolicy: async (ctx, client, token) => token.clientId === client.clientId }, userinfo: { enabled: true },
    pushedAuthorizationRequests: { enabled: false }, dPoP: { enabled: false },
    rpInitiatedLogout: { enabled: true, logoutSource: async (ctx, form) => {
      ctx.body = `<!doctype html><meta charset=utf-8><title>Log keluar</title>${form.replace('</form>', '<input type="hidden" name="logout" value="yes"/><noscript><button>Log keluar</button></noscript></form>')}<script>document.forms[0].submit()</script>`;
    } } },
  routes: { authorization: r('/auth'), token: r('/token'), userinfo: r('/me'), jwks: r('/jwks'), end_session: r('/session/end'),
    revocation: r('/token/revocation'), introspection: r('/token/introspection'), registration: r('/reg'), pushed_authorization_request: r('/request') },
  renderError: async (ctx, out) => { ctx.type = 'html'; ctx.body = `<h1>Ralat</h1><pre>${out.error}</pre>`; },
});
provider.proxy = true;
// client secrets are stored as sha256; compare hash-to-hash (client_auth.js awaits this)
provider.Client.prototype.compareClientSecret = function (actual) {
  const a = Buffer.from(this.clientSecret), b = Buffer.from(sha256(actual));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
// RP-initiated logout (/oidc/session/end, route 'end_session') also ends OUR directory session
provider.use(async (ctx, next) => {
  await next();
  if (ctx.oidc?.route === 'end_session' && ctx.status === 200) {
    if (ctx.cookies.get('dg_session', { signed: false })) stats.endedDirSessions++; // real: DELETE FROM sessions WHERE id=sha256(token)
    ctx.cookies.set('dg_session', null, { signed: false, path: '/' });
  }
});

// revoke everything for a user (disable)
export async function revokeAllForUser(sub) {
  const grantIds = [...rows.values()].filter((x) => x.model === 'Grant' && x.payload.accountId === sub).map((x) => x.id);
  for (const id of grantIds) {
    for (const M of [provider.AccessToken, provider.RefreshToken, provider.AuthorizationCode]) await M.adapter.revokeByGrantId(id);
    await provider.Grant.adapter.destroy(id);
  }
  for (const [k, x] of rows) if (x.model === 'Session' && x.payload.accountId === sub) rows.delete(k);
  return grantIds.length;
}

// ---- Hono (reads every body; never sees /oidc/*) --------------------------
const app = new Hono();
app.use('*', async (c, next) => { if (c.req.method !== 'GET') await c.req.text(); await next(); });
app.get('/api/interaction/:uid', (c) => c.redirect(`/log-masuk?uid=${encodeURIComponent(c.req.param('uid'))}`, 303));
app.get('/log-masuk', (c) => c.html('<div id="root"></div>'));
app.post('/api/interaction/:uid/finish', async (c) => {
  const { incoming: req, outgoing: res } = c.env;
  const details = await provider.interactionDetails(req, res); // reads _interaction cookie (path /api/interaction/<uid>)
  if (details.uid !== c.req.param('uid')) return c.json({ detail: 'interaction_mismatch' }, 400);
  stats.interactions++;
  const accountId = 'u_7Hq2'; // real: from our sessions table (stage 'full')
  const clientId = details.params.client_id;
  let result;
  if (!rolesFor(accountId, clientId).length) {
    result = { error: 'access_denied', error_description: 'Anda tiada akses ke aplikasi ini' };
  } else {
    let grant = details.grantId && await provider.Grant.find(details.grantId);
    if (!grant || grant.accountId !== accountId) grant = new provider.Grant({ accountId, clientId });
    const allowed = new Set(['openid', 'profile', 'offline_access', 'roles']);
    grant.addOIDCScope(String(details.params.scope).split(' ').filter((s) => allowed.has(s)).join(' '));
    const grantId = await grant.save();
    const ts = Math.floor(Date.now() / 1000); // real: epoch of sessions.created_at (when the teacher actually authenticated)
    result = { login: { accountId, amr: ['pwd', 'otp'], ts, remember: false }, consent: { grantId } };
  }
  const redirect = await provider.interactionResult(req, res, result, { mergeWithLastSubmission: false });
  return c.json({ redirect });
});

// ---- dispatcher ------------------------------------------------------------
const oidc = provider.callback();
const hono = getRequestListener(app.fetch);
export const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path.startsWith('/oidc/') || path === '/.well-known/openid-configuration') {
    req.headers['x-forwarded-host'] = issuer.host; // pin host; trust only X-Forwarded-Proto from Traefik
    return oidc(req, res);
  }
  return hono(req, res);
});
