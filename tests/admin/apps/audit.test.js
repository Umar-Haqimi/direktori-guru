import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import { admin, api, db, sessionFor } from './helpers.js'
import { writeAudit } from '../../../queries/audit.js'

let token
let adminUser
let kelasId
let laporanId
let victim

const insert = (at, o) =>
  db.run(
    `INSERT INTO audit_log (at, actor_id, actor_name, action, target_type, target_id, app_id, ip, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [at, o.actor ?? null, o.name ?? 'Seseorang', o.action, o.targetType ?? null, o.targetId ?? null, o.appId ?? null, o.ip ?? '1.2.3.4', o.detail ?? '{}'],
  )

before(async () => {
  const a = await admin()
  token = a.token
  adminUser = a.user
  victim = (await sessionFor([])).user
  kelasId = (await db.get("SELECT id FROM apps WHERE client_id = 'kawalan-kelas'")).id
  laporanId = (await db.get("SELECT id FROM apps WHERE client_id = 'laporan'")).id
  await db.run('DELETE FROM audit_log')
  // KL midnight 2026-03-10 = 2026-03-09T16:00:00Z
  await insert('2026-03-09T15:59:59.999Z', { action: 'login.success', actor: victim.id, name: 'V' }) // 09 Mac KL (just before)
  await insert('2026-03-09T16:00:00.000Z', { action: 'login.success', actor: victim.id, name: 'V' }) // 10 Mac KL start
  await insert('2026-03-10T10:00:00.000Z', { action: 'oidc.signin', actor: victim.id, name: 'V', appId: kelasId })
  await insert('2026-03-10T15:59:59.999Z', { action: 'oidc.signin', actor: victim.id, name: 'V', appId: laporanId }) // 10 Mac KL end
  await insert('2026-03-10T16:00:00.000Z', { action: 'login.failed', name: 'tidak-dikenali' }) // 11 Mac KL
  await insert('2026-03-12T00:00:00.000Z', { action: 'user.updated', actor: adminUser.id, name: 'Admin', targetType: 'user', targetId: String(victim.id), detail: '{"fields":["name"],"password":"x","nested":{"totp_secret":"y","ok":1}}' })
  for (let i = 0; i < 7; i++) await insert(`2026-04-0${i + 1}T00:00:00.000Z`, { action: 'logout', actor: victim.id, name: 'V' })
})

const get = (qs = '', cookie = token) => api('GET', `/api/admin/audit${qs}`, { cookie: cookie || undefined })

describe('audit list', () => {
  test('admins only: 401 anonymous, 403 teacher and app manager', async () => {
    assert.equal((await get('', null)).status, 401)
    const t = await sessionFor([])
    const r = await get('', t.token)
    assert.equal(r.status, 403)
    assert.equal(r.body.code, 'forbidden')
    const m = await sessionFor([['kawalan-kelas', 'ketua']])
    assert.equal((await get('', m.token)).status, 403)
  })

  test('shape, defaults, newest first', async () => {
    const r = await get()
    assert.equal(r.status, 200)
    assert.equal(r.body.total, 13)
    assert.equal(r.body.page, 1)
    assert.equal(r.body.pageSize, 50)
    assert.equal(r.body.items.length, 13)
    const ats = r.body.items.map((x) => x.at)
    assert.deepEqual(ats, [...ats].sort().reverse())
    const row = r.body.items.find((x) => x.action === 'oidc.signin' && x.app.clientId === 'kawalan-kelas')
    assert.deepEqual(Object.keys(row).sort(), ['action', 'actorId', 'actorName', 'app', 'at', 'detail', 'id', 'ip', 'targetId', 'targetType'].sort())
    assert.deepEqual(row.app, { clientId: 'kawalan-kelas', name: 'Kawalan Kelas' })
    assert.equal(r.body.items.find((x) => x.action === 'login.failed').app, null)
    assert.equal(r.body.items.find((x) => x.action === 'login.failed').actorId, null)
  })

  test('filters: action, app, user (actor or target), combined', async () => {
    assert.equal((await get('?action=oidc.signin')).body.total, 2)
    assert.equal((await get('?app=kawalan-kelas')).body.total, 1)
    assert.equal((await get('?app=laporan&action=oidc.signin')).body.total, 1)
    assert.equal((await get('?app=nope')).body.total, 0)
    const u = await get(`?user=${victim.id}`)
    assert.equal(u.body.total, 12) // 11 as actor + 1 as target of user.updated
    assert.equal((await get(`?user=${adminUser.id}&action=user.updated`)).body.total, 1)
    assert.equal((await get('?user=&app=&action=&from=&to=')).body.total, 13) // empty = unset
  })

  test('SQL-ish values are only ever bound parameters', async () => {
    const r = await get(`?action=${encodeURIComponent("x' OR '1'='1")}&app=${encodeURIComponent("' OR 1=1 --")}`)
    assert.equal(r.status, 200)
    assert.equal(r.body.total, 0)
    assert.equal((await get('?user=1%20OR%201=1')).status, 422)
  })

  test('date range is Asia/Kuala_Lumpur days, inclusive of both ends', async () => {
    const day = await get('?from=2026-03-10&to=2026-03-10')
    assert.deepEqual(day.body.items.map((x) => x.at).sort(), ['2026-03-09T16:00:00.000Z', '2026-03-10T10:00:00.000Z', '2026-03-10T15:59:59.999Z'])
    assert.equal((await get('?from=2026-03-11&to=2026-03-11')).body.total, 1) // only the 11 Mac login.failed
  })

  test('open-ended ranges', async () => {
    assert.equal((await get('?from=2026-04-01')).body.total, 7)
    assert.equal((await get('?to=2026-03-09')).body.total, 1)
    assert.equal((await get('?from=2026-03-10&action=login.success')).body.total, 1)
  })

  test('422 for bad dates, reversed range, bad paging', async () => {
    for (const qs of ['?from=10-03-2026', '?from=2026-02-30', '?to=abc', '?from=2026-03-11&to=2026-03-10', '?page=0', '?page=x', '?pageSize=0', '?pageSize=1000', '?user=-1']) {
      const r = await get(qs)
      assert.equal(r.status, 422, qs)
      assert.ok(Array.isArray(r.body.detail))
    }
  })

  test('paging', async () => {
    const p1 = await get('?pageSize=5&page=1')
    const p2 = await get('?pageSize=5&page=2')
    const p3 = await get('?pageSize=5&page=3')
    assert.deepEqual([p1.body.items.length, p2.body.items.length, p3.body.items.length], [5, 5, 3])
    assert.equal(p2.body.page, 2)
    assert.equal(p2.body.pageSize, 5)
    assert.equal(p1.body.total, 13)
    const ids = [...p1.body.items, ...p2.body.items, ...p3.body.items].map((x) => x.id)
    assert.equal(new Set(ids).size, 13)
    assert.equal((await get('?pageSize=5&page=9')).body.items.length, 0)
  })

  test('detail never exposes secret-like keys, even in old rows', async () => {
    const r = await get('?action=user.updated')
    assert.deepEqual(r.body.items[0].detail, { fields: ['name'], nested: { ok: 1 } })
    assert.ok(!JSON.stringify(r.body).includes('"x"') && !JSON.stringify(r.body).includes('"y"'))
  })

  test('rows written by writeAudit round-trip', async () => {
    await writeAudit(db, { actor: adminUser && { id: adminUser.id, name: 'Admin' }, action: 'app.updated', targetType: 'app', targetId: kelasId, appId: kelasId, ip: '9.9.9.9', detail: { fields: ['name'], clientSecret: 'zzz' } })
    const r = await get('?action=app.updated')
    assert.equal(r.body.items[0].app.clientId, 'kawalan-kelas')
    assert.equal(r.body.items[0].ip, '9.9.9.9')
    assert.deepEqual(r.body.items[0].detail, { fields: ['name'] })
  })
})
