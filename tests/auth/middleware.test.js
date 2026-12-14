// middleware/auth.js guards, mounted on a throwaway Hono app behind the real loadSession.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { SESSION_COOKIE, db, login, mkUser, app as realApp } from './helpers.js'
import { loadSession, requireAdminArea, requireDirectoryAdmin, requireFull, requireStage } from '../../middleware/auth.js'
import { ApiError } from '../../lib/errors.js'

const t = new Hono()
t.use('*', loadSession)
t.get('/full', requireFull, (c) => c.json({ user: c.get('user').username }))
t.get('/any', requireStage('password_ok', 'full'), (c) => c.json({ stage: c.get('session').stage }))
t.get('/dir', requireDirectoryAdmin, (c) => c.json({ n: c.get('roleRows').length }))
t.get('/area', requireAdminArea, (c) => c.json({ ok: true }))
t.onError((e, c) => (e instanceof ApiError ? c.json({ detail: e.message, code: e.code }, e.status) : c.json({ error: String(e) }, 500)))

const get = (path, token) => t.request(path, { headers: token ? { cookie: `${SESSION_COOKIE}=${token}` } : {} })

test('requireFull / requireStage: 401 without session, 403 wrong_stage, 200 when listed', async () => {
  const plain = await mkUser()
  const withTotp = await mkUser({ totpSecret: true })
  const full = (await login(plain.username)).token
  const partial = (await login(withTotp.username)).token

  assert.equal((await get('/full')).status, 401)
  assert.equal((await (await get('/full')).json()).code, 'not_authenticated')
  const wrong = await get('/full', partial)
  assert.equal(wrong.status, 403)
  assert.equal((await wrong.json()).code, 'wrong_stage')
  assert.equal((await get('/full', full)).status, 200)
  assert.equal((await get('/any', partial)).status, 200)
  assert.equal((await get('/any', full)).status, 200)
})

test('requireDirectoryAdmin: pengguna 403 forbidden, pentadbir ok with roleRows set', async () => {
  const teacher = await mkUser()
  const admin = await mkUser({ roles: [['direktori', 'pentadbir']], totpSecret: true })
  const tok = (await login(teacher.username)).token
  const r = await get('/dir', tok)
  assert.equal(r.status, 403)
  assert.equal((await r.json()).code, 'forbidden')
  // the admin must pass TOTP first: partial → wrong_stage
  const a = await login(admin.username)
  assert.equal((await get('/dir', a.token)).status, 403)
  assert.equal((await (await get('/dir', a.token)).json()).code, 'wrong_stage')
  await db.run("UPDATE sessions SET stage = 'full' WHERE user_id = ?", [admin.id])
  const ok = await get('/dir', a.token)
  assert.equal(ok.status, 200)
  assert.ok((await ok.json()).n >= 1)
})

test('requireAdminArea: app manager yes (active app), plain teacher no', async () => {
  const mgr = await mkUser({ roles: [['kawalan-kelas', 'ketua']] })
  const teacher = await mkUser({ roles: [['kawalan-kelas', 'guru']] })
  // ketua requires 2FA → forced setup first; promote the stage as the sign-in flow would after setup
  const m = await login(mgr.username)
  assert.equal((await get('/area', m.token)).status, 403)
  await db.run("UPDATE sessions SET stage = 'full' WHERE user_id = ?", [mgr.id])
  assert.equal((await get('/area', m.token)).status, 200)
  const tt = await login(teacher.username)
  assert.equal((await get('/area', tt.token)).status, 403)
})

test('a role held through an inactive app grants nothing', async () => {
  const u = await mkUser({ roles: [['laporan', 'admin']] }) // laporan is inactive
  const a = await login(u.username)
  assert.equal((await get('/area', a.token)).status, 403)
})

test('garbage and cookie tokens: anonymous, cookie cleared', async () => {
  const r = await get('/full', 'A'.repeat(43))
  assert.equal(r.status, 401)
  assert.match(r.headers.get('set-cookie') ?? '', /dg_session=;|Max-Age=0/)
  assert.ok(realApp)
})
