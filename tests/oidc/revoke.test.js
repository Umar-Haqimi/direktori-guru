// oidc/revoke.js (F20, trap 5): refresh → invalid_grant and access tokens rejected after revokeUser / revokeClient.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, db, mkUser, oc, oidcError, revokeClient, revokeUser, sessionRows, stop, userinfo } from './helpers.js'

after(stop)

const asUser = (u) => ({ username: u.username, password: u.password, secret: u.secret })
const count = async (where, args = []) => Number((await db.get(`SELECT COUNT(*) AS n FROM oidc_store WHERE ${where}`, args)).n)

async function twoApps(u) {
  const b = new Browser()
  const kk = await b.appLogin('kawalan-kelas', { user: asUser(u) })
  const lp = await b.appLogin('laporan', { user: asUser(u) })
  assert.ok(kk.tokens && lp.tokens)
  return { b, kk, lp }
}

test('revokeUser: refresh → invalid_grant on every client, access tokens rejected, directory sessions gone', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru'], ['laporan', 'normal']] })
  const other = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const { kk, lp } = await twoApps(u)
  const keep = await new Browser().appLogin('kawalan-kelas', { user: asUser(other) })
  assert.equal((await userinfo(kk.tokens.access_token)).status, 200)
  assert.equal((await sessionRows(u.id)).length, 1)

  await revokeUser(u.id)

  assert.equal(await oidcError(oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)), 'invalid_grant')
  assert.equal(await oidcError(oc.refreshTokenGrant(lp.cfg, lp.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await userinfo(kk.tokens.access_token)).status, 401)
  assert.equal((await userinfo(lp.tokens.access_token)).status, 401)
  assert.equal((await sessionRows(u.id)).length, 0)
  assert.equal(await count('account_id = ?', [u.sub]), 0)
  // someone else is untouched
  assert.ok((await oc.refreshTokenGrant(keep.cfg, keep.tokens.refresh_token)).access_token)
  assert.equal((await sessionRows(other.id)).length, 1)
})

test('revokeUser inside the caller\'s transaction: undone on rollback, applied on commit', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const kk = await new Browser().appLogin('kawalan-kelas', { user: asUser(u) })
  await assert.rejects(
    db.transaction(async (tx) => {
      await revokeUser(u.id, { tx })
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.equal((await sessionRows(u.id)).length, 1, 'rolled back')
  const t = await oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)
  assert.ok(t.refresh_token, 'rolled back: still valid')
  await db.transaction((tx) => revokeUser(u.id, { tx }))
  assert.equal(await oidcError(oc.refreshTokenGrant(kk.cfg, t.refresh_token)), 'invalid_grant')
})

test('revokeUser in a transaction (disable flow)', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const kk = await new Browser().appLogin('kawalan-kelas', { user: asUser(u) })
  await db.transaction(async (tx) => {
    await tx.run("UPDATE users SET status = 'disabled' WHERE id = ?", [u.id])
    await revokeUser(u.id, { tx })
  })
  assert.equal(await oidcError(oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await userinfo(kk.tokens.access_token)).status, 401)
  assert.equal((await sessionRows(u.id)).length, 0)
})

test('revokeClient: only that client\'s grants and tokens die', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru'], ['laporan', 'normal']] })
  const { kk, lp } = await twoApps(u)
  await revokeClient('laporan')
  assert.equal(await oidcError(oc.refreshTokenGrant(lp.cfg, lp.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await userinfo(lp.tokens.access_token)).status, 401)
  assert.equal((await userinfo(kk.tokens.access_token)).status, 200)
  assert.ok((await oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)).access_token)
  assert.equal((await sessionRows(u.id)).length, 1, 'revokeClient leaves directory sessions alone')
  // the teacher can sign in to the client again afterwards (rotated secret → new grant)
  const again = await new Browser().appLogin('laporan', { user: asUser(u) })
  assert.ok(again.tokens)
})

test('revokeClient inside a transaction', async () => {
  const u = await mkUser({ roles: [['laporan', 'normal']] })
  const lp = await new Browser().appLogin('laporan', { user: asUser(u) })
  await db.transaction((tx) => revokeClient('laporan', { tx }))
  assert.equal(await oidcError(oc.refreshTokenGrant(lp.cfg, lp.tokens.refresh_token)), 'invalid_grant')
})

test('safe when nothing exists', async () => {
  const u = await mkUser()
  await revokeUser(u.id)
  await revokeUser(999999)
  await revokeUser(u.sub)
  await revokeUser(null)
  await revokeClient('no-such-client')
  await revokeClient("we'ird_%client")
  await revokeClient('')
  await db.transaction(async (tx) => {
    await revokeUser(999999, { tx })
    await revokeClient('nope', { tx })
  })
})

test('revokeUser accepts a sub as well as users.id', async () => {
  const u = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  const kk = await new Browser().appLogin('kawalan-kelas', { user: asUser(u) })
  await revokeUser(u.sub)
  assert.equal(await oidcError(oc.refreshTokenGrant(kk.cfg, kk.tokens.refresh_token)), 'invalid_grant')
  assert.equal((await sessionRows(u.id)).length, 0)
})
