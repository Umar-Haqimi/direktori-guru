// Drives server.mjs with openid-client v6 as the "Kawalan Kelas" app + a path-aware cookie-jar "browser".
import assert from 'node:assert/strict';
import * as client from 'openid-client';
import { server, ISSUER, CLIENT_SECRET, USERS, seen, stats, revokeAllForUser } from './server.mjs';

await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const REDIRECT = 'https://kelas.example.test/api/auth/oidc/callback';
// every https://auth.example.test URL is sent to the local server, as Traefik would, with X-Forwarded-Proto
const jar = new Map(); // name -> { value, path }
async function net(url, opts = {}, { proto = 'https', cookies = false } = {}) {
  const u = new URL(url); const h = new Headers(opts.headers);
  if (proto) h.set('x-forwarded-proto', proto);
  if (cookies) h.set('cookie', [...jar].filter(([, c]) => u.pathname === c.path || u.pathname.startsWith(c.path.replace(/\/?$/, '/'))).map(([n, c]) => `${n}=${c.value}`).join('; '));
  const res = await fetch(base + u.pathname + u.search, { ...opts, headers: h, redirect: 'manual' });
  if (cookies) for (const sc of res.headers.getSetCookie()) {
    const [nv, ...attrs] = sc.split(';'); const [n, ...v] = nv.split('=');
    const path = attrs.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith('path='))?.slice(5) ?? '/';
    if (/expires=Thu, 01 Jan 1970/i.test(sc)) jar.delete(n); else jar.set(n, { value: v.join('='), path });
  }
  return res;
}
const browser = (url, opts) => net(url, opts, { cookies: true });
async function navigate(url) { // follow redirects; act as the /log-masuk SPA
  for (let i = 0; i < 20; i++) {
    if (url.startsWith(REDIRECT)) return new URL(url);
    const res = await browser(url);
    console.log('  ', res.status, new URL(url).pathname);
    if (new URL(url).pathname === '/log-masuk') {
      const uid = new URL(url).searchParams.get('uid');
      const fin = await browser(`${ISSUER}/api/interaction/${uid}/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      url = (await fin.json()).redirect; continue;
    }
    if (res.status >= 300 && res.status < 400) { url = new URL(res.headers.get('location'), url).href; continue; }
    return res;
  }
}

// 1. discovery: https everywhere with X-Forwarded-Proto: https; http:// without it (proves proxy=true is what does it)
const disco = await (await net(`${ISSUER}/.well-known/openid-configuration`)).text();
const discoNoProto = await (await net(`${ISSUER}/.well-known/openid-configuration`, {}, { proto: null })).text();
console.log('discovery http:// count with XFP=https:', (disco.match(/http:\/\//g) ?? []).length, '| without XFP:', (discoNoProto.match(/http:\/\//g) ?? []).length);
const d = JSON.parse(disco);
console.log('endpoints:', d.authorization_endpoint, d.token_endpoint, d.userinfo_endpoint, d.jwks_uri, d.end_session_endpoint, d.revocation_endpoint);
console.log('auth methods:', d.token_endpoint_auth_methods_supported, '| pkce:', d.code_challenge_methods_supported, '| id_token algs:', d.id_token_signing_alg_values_supported, '| scopes:', d.scopes_supported, '| claims:', d.claims_supported);

const config = await client.discovery(new URL(ISSUER), 'kawalan-kelas', undefined, client.ClientSecretBasic(CLIENT_SECRET), { [client.customFetch]: net });
// 2. PKCE is mandatory
const noPkce = await browser(`${ISSUER}/oidc/auth?client_id=kawalan-kelas&response_type=code&scope=openid&redirect_uri=${encodeURIComponent(REDIRECT)}`);
console.log('no PKCE ->', new URL(noPkce.headers.get('location')).searchParams.get('error_description'));

jar.set('dg_session', { value: 'directory-session-token', path: '/' }); // pretend the teacher is signed in to the directory
async function login() {
  const verifier = client.randomPKCECodeVerifier(); const state = client.randomState(); const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(config, { redirect_uri: REDIRECT, scope: 'openid profile offline_access roles', state, nonce,
    code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' });
  const cb = await navigate(url.href);
  return client.authorizationCodeGrant(config, cb, { pkceCodeVerifier: verifier, expectedState: state, expectedNonce: nonce });
}
// 3. code flow
console.log('login #1:'); let tokens = await login();
const c = tokens.claims(); console.log('id_token claims:', c, '| exp-iat =', c.exp - c.iat, '| expires_in =', tokens.expires_in);
assert.equal(c.role, 'pkhem'); assert.deepEqual(c.roles, ['pkhem', 'guru']); assert.deepEqual(c.amr, ['pwd', 'otp']);
// 4. userinfo
console.log('/oidc/me:', await client.fetchUserInfo(config, tokens.access_token, c.sub));
// 5. refresh (rotates)
const rt1 = tokens.refresh_token; tokens = await client.refreshTokenGrant(config, rt1);
console.log('refresh ok, rotated:', tokens.refresh_token !== rt1, '| refreshed id_token role:', tokens.claims().role);
const expectInvalidGrant = async (label) => { try { await client.refreshTokenGrant(config, tokens.refresh_token); assert.fail('refresh should fail'); } catch (e) { console.log(label, '->', e.error, '|', e.error_description); assert.equal(e.error, 'invalid_grant'); } };
// 6. no role in this client anymore -> invalid_grant; restore -> works; disable+revoke -> invalid_grant
const saved = USERS.u_7Hq2.roles['kawalan-kelas']; delete USERS.u_7Hq2.roles['kawalan-kelas'];
await expectInvalidGrant('role removed');
USERS.u_7Hq2.roles['kawalan-kelas'] = saved; tokens = await client.refreshTokenGrant(config, tokens.refresh_token); console.log('role restored -> refresh ok');
console.log('revoked grants:', await revokeAllForUser('u_7Hq2')); await expectInvalidGrant('after revokeAllForUser');
// 7. SSO: provider session cookie exists, but the interaction still runs every time
console.log('login #2 (provider _session cookie present:', jar.has('_session'), '):'); tokens = await login();
console.log('interactions finished by our route:', stats.interactions);
// 7b. P0: no role in this client -> interaction finishes with access_denied, no code is ever issued
delete USERS.u_7Hq2.roles['kawalan-kelas'];
const denied = await navigate(client.buildAuthorizationUrl(config, { redirect_uri: REDIRECT, scope: 'openid roles', state: 's',
  code_challenge: await client.calculatePKCECodeChallenge(client.randomPKCECodeVerifier()), code_challenge_method: 'S256' }).href);
console.log('no role ->', Object.fromEntries(denied.searchParams)); assert.equal(denied.searchParams.get('error'), 'access_denied'); assert.ok(!denied.searchParams.has('code'));
USERS.u_7Hq2.roles['kawalan-kelas'] = saved;
// 8. RP-initiated logout also ends the directory session
const end = client.buildEndSessionUrl(config, { id_token_hint: tokens.id_token, post_logout_redirect_uri: 'https://kelas.example.test/' });
const page = await (await browser(end.href)).text();
const xsrf = page.match(/name="xsrf" value="([^"]+)"/)[1];
const conf = await browser(`${ISSUER}/oidc/session/end/confirm`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ xsrf, logout: 'yes' }) });
console.log('logout confirm ->', conf.status, conf.headers.get('location'), '| directory sessions ended:', stats.endedDirSessions, '| dg_session left in jar:', jar.has('dg_session'));
tokens = await client.refreshTokenGrant(config, tokens.refresh_token); // offline grant has persistsLogout=true
console.log('refresh after logout still ok (persistsLogout) -> app must revoke its RT on logout');
await client.tokenRevocation(config, tokens.refresh_token); await expectInvalidGrant('after /oidc/token/revocation');
// 9. which models hit the adapter, with expiresIn and indexed fields
console.log('adapter upserts:', Object.fromEntries(seen));
server.close(); console.log('ALL OK');
