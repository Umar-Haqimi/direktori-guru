// client-kit/lib/directory-client.js against a stubbed directory (no server): error classification and plumbing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDirectoryClient, DirectoryConfigError } from '../../client-kit/lib/directory-client.js'

const I = 'https://auth.test'
const disc = { issuer: I, authorization_endpoint: I + '/a', token_endpoint: I + '/t', revocation_endpoint: I + '/r', end_session_endpoint: I + '/e', jwks_uri: I + '/j', response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] }
const stub = (tok) => async (u, o) => (String(u).includes('well-known') ? Response.json(disc) : tok(String(u), o))
const mk = (tok, o = {}) => createDirectoryClient({ issuer: I, clientId: 'a', clientSecret: 's', redirectUri: I + '/cb', fetch: stub(tok), ...o })

test('recheck: HTTP status decides first: 429 / 503 with an OAuth JSON body are unreachable', async () => {
  assert.deepEqual(await mk(() => Response.json({ error: 'temporarily_unavailable' }, { status: 429 })).recheck('t1'), { status: 'unreachable' })
  assert.deepEqual(await mk(() => Response.json({ error: 'server_error' }, { status: 503 })).recheck('t2'), { status: 'unreachable' })
  assert.deepEqual(await mk(() => Response.json({ error: 'invalid_grant' }, { status: 400 })).recheck('t3'), { status: 'signed_out' })
})

test('recheck: invalid_client and other 4xx throw (not hidden)', async () => {
  await assert.rejects(mk(() => Response.json({ error: 'invalid_client' }, { status: 401 })).recheck('t1'), (e) => e.error === 'invalid_client')
  await assert.rejects(mk(() => Response.json({ error: 'invalid_request' }, { status: 400 })).recheck('t2'))
})

test('recheck: the in-flight entry is cleaned up after a failed request, and unreachable is not remembered', async () => {
  let n = 0
  const kit = mk(() => { n++; return Response.json({ error: 'invalid_client' }, { status: 401 }) })
  await assert.rejects(kit.recheck('z'))
  await assert.rejects(kit.recheck('z'))
  assert.equal(n, 2, 'second call made a new request')
  let m = 0
  const flaky = mk(() => { m++; return new Response('x', { status: 500 }) })
  assert.equal((await flaky.recheck('q')).status, 'unreachable')
  assert.equal((await flaky.recheck('q')).status, 'unreachable')
  assert.equal(m, 2, 'unreachable is retried, never tombstoned')
})

test('an http issuer is accepted only with allowInsecure', () => {
  const base = { clientId: 'a', clientSecret: 's', redirectUri: 'https://x/cb' }
  assert.throws(() => createDirectoryClient({ ...base, issuer: 'http://auth.test' }), DirectoryConfigError)
  assert.throws(() => createDirectoryClient({ ...base, issuer: 'http://auth.test', allowInsecure: false }), DirectoryConfigError)
  assert.throws(() => createDirectoryClient({ ...base, issuer: 'ftp://auth.test', allowInsecure: true }), DirectoryConfigError)
  assert.doesNotThrow(() => createDirectoryClient({ ...base, issuer: 'http://auth.test', allowInsecure: true }))
})

test('logout: discovery failure on a cold cache falls back to issuer + /oidc/session/end with the same params', async () => {
  const kit = createDirectoryClient({ issuer: I, clientId: 'a', clientSecret: 's', redirectUri: I + '/cb', postLogoutRedirectUri: 'https://app/', fetch: async () => new Response('x', { status: 502 }) })
  const out = await kit.logout({ refreshToken: 'r', idToken: 'i' }, { state: 'st' })
  assert.equal(out.revoked, false)
  const u = new URL(out.url)
  assert.equal(u.origin + u.pathname, I + '/oidc/session/end')
  assert.deepEqual([...u.searchParams], [['id_token_hint', 'i'], ['post_logout_redirect_uri', 'https://app/'], ['state', 'st']])
})
