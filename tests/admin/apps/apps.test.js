import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../../../config.js'
import { admin, api, appRow, audits, db, mkUser, roleQ, sessionFor, sha256Hex, validApp } from './helpers.js'

const kelas = () => db.get("SELECT * FROM apps WHERE client_id = 'kawalan-kelas'")

describe('auth', () => {
  test('401 without a session, 403 for a plain teacher on every route', async () => {
    assert.equal((await api('GET', '/api/admin/apps')).status, 401)
    const { token } = await sessionFor([])
    const k = await kelas()
    for (const [m, p, body] of [
      ['GET', '/api/admin/apps'],
      ['POST', '/api/admin/apps', validApp()],
      ['PATCH', `/api/admin/apps/${k.id}`, { name: 'x' }],
      ['POST', `/api/admin/apps/${k.id}/secret`],
      ['POST', `/api/admin/apps/${k.id}/activate`],
      ['POST', `/api/admin/apps/${k.id}/deactivate`],
      ['POST', `/api/admin/apps/${k.id}/roles`, { key: 'abc', label: 'A', rank: 1, requires2fa: false, managesApp: false }],
      ['PATCH', `/api/admin/apps/${k.id}/roles/1`, { label: 'x' }],
      ['DELETE', `/api/admin/apps/${k.id}/roles/1`],
    ]) {
      const r = await api(m, p, { cookie: token, body })
      assert.equal(r.status, 403, `${m} ${p}`)
      assert.equal(r.body.code, 'forbidden')
    }
  })

  test('an app manager lists only their apps and cannot mutate', async () => {
    const { token } = await sessionFor([['kawalan-kelas', 'ketua']])
    const r = await api('GET', '/api/admin/apps', { cookie: token })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.items.map((a) => a.clientId), ['kawalan-kelas'])
    const k = await kelas()
    assert.equal((await api('PATCH', `/api/admin/apps/${k.id}`, { cookie: token, body: { name: 'x' } })).status, 403)
    assert.equal((await api('POST', `/api/admin/apps/${k.id}/secret`, { cookie: token })).status, 403)
  })
})

describe('list', () => {
  test('admin sees all seeded apps with the App shape and no hash', async () => {
    const { token } = await admin()
    const r = await api('GET', '/api/admin/apps', { cookie: token })
    assert.equal(r.status, 200)
    const ids = r.body.items.map((a) => a.clientId)
    assert.deepEqual(ids.slice(0, 1), ['direktori'])
    assert.ok(ids.includes('kawalan-kelas') && ids.includes('laporan'))
    const a = r.body.items.find((x) => x.clientId === 'kawalan-kelas')
    for (const k of ['id', 'clientId', 'name', 'homeUrl', 'redirectUris', 'postLogoutRedirectUris', 'icon', 'dev', 'active', 'isDirectory', 'hasSecret', 'userCount', 'roles']) assert.ok(k in a, k)
    assert.equal(a.hasSecret, false)
    assert.equal(a.roles.find((x) => x.key === 'pemilik').protected, true)
    assert.ok(!JSON.stringify(r.body).includes('secretHash'))
    assert.equal(r.body.items[0].isDirectory, true)
  })

  test('userCount counts direct and group holders once', async () => {
    const { token } = await admin()
    const u = await mkUser({ roles: [['laporan', 'normal']] })
    const role = await roleQ.findAppRole(db, 'laporan', 'admin')
    const g = await db.run("INSERT INTO teacher_groups (name, description, created_at) VALUES ('G-count','', '2026-01-01')")
    await db.run('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', [g.lastInsertId, u.id])
    await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, role.id])
    const before = (await api('GET', '/api/admin/apps', { cookie: token })).body.items.find((a) => a.clientId === 'laporan')
    assert.equal(before.userCount, 1)
  })
})

describe('create', () => {
  test('201, active, secret shown once and only its sha256 stored', async () => {
    const { token, user } = await admin()
    const body = validApp({ icon: 'school' })
    const r = await api('POST', '/api/admin/apps', { cookie: token, body })
    assert.equal(r.status, 201)
    assert.equal(r.body.app.active, true)
    assert.equal(r.body.app.hasSecret, true)
    assert.equal(r.body.app.icon, 'school')
    assert.equal(r.body.app.dev, false)
    assert.deepEqual(r.body.app.roles, [])
    const secret = r.body.clientSecret
    assert.equal(Buffer.from(secret, 'base64url').length, 32)
    const row = await appRow(r.body.app.id)
    assert.equal(row.secret_hash, sha256Hex(secret))
    assert.notEqual(row.secret_hash, secret)
    // never in a later read
    const list = await api('GET', '/api/admin/apps', { cookie: token })
    assert.ok(!JSON.stringify(list.body).includes(secret))
    // never in the audit row
    const a = (await audits('app.created')).find((x) => x.target_id === String(r.body.app.id))
    assert.ok(a)
    assert.equal(a.actor_id, user.id)
    assert.equal(a.app_id, r.body.app.id)
    assert.ok(!a.detail.includes(secret) && !a.detail.includes(row.secret_hash))
  })

  test('two registrations get different secrets', async () => {
    const { token } = await admin()
    const a = await api('POST', '/api/admin/apps', { cookie: token, body: validApp() })
    const b = await api('POST', '/api/admin/apps', { cookie: token, body: validApp() })
    assert.notEqual(a.body.clientSecret, b.body.clientSecret)
  })

  test('409 client_id_taken (including direktori), case of ids validated', async () => {
    const { token } = await admin()
    const body = validApp()
    assert.equal((await api('POST', '/api/admin/apps', { cookie: token, body })).status, 201)
    const dup = await api('POST', '/api/admin/apps', { cookie: token, body })
    assert.equal(dup.status, 409)
    assert.equal(dup.body.code, 'client_id_taken')
    const dir = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ clientId: 'direktori' }) })
    assert.equal(dir.status, 409)
  })

  test('422 for bad client ids, missing fields and empty redirect list', async () => {
    const { token } = await admin()
    for (const clientId of ['ab', 'UPPER', 'has space', 'a_b_c', 'x'.repeat(41)]) {
      const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ clientId }) })
      assert.equal(r.status, 422, clientId)
      assert.ok(Array.isArray(r.body.detail))
    }
    assert.equal((await api('POST', '/api/admin/apps', { cookie: token, body: { clientId: 'okay-id' } })).status, 422)
    assert.equal((await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ redirectUris: [] }) })).status, 422)
    assert.equal((await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ icon: 'Not Kebab' }) })).status, 422)
  })
})

describe('redirect URIs (trap 12)', () => {
  const bad = [
    'http://example.my/cb', // http
    'https://*.example.my/cb', // wildcard host
    'https://example.my/*', // wildcard path
    'https://example.my/cb#frag', // fragment
    'https://example.my/cb#', // empty fragment
    'ftp://example.my/cb',
    'javascript:alert(1)',
    '//example.my/cb',
    '/cb',
    'example.my/cb',
    'https://',
    'https://user:pw@example.my/cb',
    'https://example.my/cb with space',
    'https://example.my\\@evil.my/cb',
    'http://localhost:5173/cb', // dev off
    'http://127.0.0.1:5173/cb', // dev off
    'HTTPS://example.my/cb',
    'data:text/html,<script>1</script>',
    'https://:@good.example.my/cb',
    'https://@good.example.my/cb',
    'https:///evil.my/cb',
    'https://example.my/cb\u0000x',
    'https://example.my/cb\u0007',
    'https://example.my\\evil.my/cb',
    `${config.issuer}/cb`,
  ]
  for (const uri of bad) {
    test(`rejects redirect ${JSON.stringify(uri)} on a non-dev app`, async () => {
      const { token } = await admin()
      const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ redirectUris: ['https://ok.example.my/cb', uri] }) })
      assert.equal(r.status, 422)
      assert.equal(r.body.code, 'bad_redirect_uri')
      assert.equal(typeof r.body.detail, 'string')
    })
  }

  test('isValidRedirectUri rejects a trailing space and the other malformed forms directly', async () => {
    const { isValidRedirectUri } = await import('../../../routes/admin/apps.js')
    for (const u of ['https://example.my/cb ', ' https://example.my/cb', 'https://example.my/cb\u0000', 'HTTPS://example.my/cb', 'data:text/html,x', 'https://:@good.my/cb', 'https:///evil.my/cb', `${config.issuer}/cb`]) {
      assert.equal(isValidRedirectUri(u, false), false, JSON.stringify(u))
    }
    assert.equal(isValidRedirectUri('https://ok.example.my/cb', false), true)
  })

  test('post_logout URIs follow the same rules', async () => {
    const { token } = await admin()
    for (const uri of [`${config.issuer}/`, 'https:///evil.my/', 'http://example.my/', 'https://example.my/*', 'https://example.my/#x', 'http://localhost:5173/']) {
      const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ postLogoutRedirectUris: [uri] }) })
      assert.equal(r.status, 422, uri)
      assert.equal(r.body.code, 'bad_redirect_uri')
    }
  })

  test('homeUrl must also be a valid URL', async () => {
    const { token } = await admin()
    const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ homeUrl: 'http://example.my/' }) })
    assert.equal(r.status, 422)
  })

  test('dev apps may use http://localhost and http://127.0.0.1, with or without port, and also https', async () => {
    const { token } = await admin()
    const uris = ['http://localhost:5173/cb', 'http://127.0.0.1:8080/cb', 'http://localhost/cb', 'https://ok.example.my/cb']
    const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ dev: true, redirectUris: uris, postLogoutRedirectUris: ['http://localhost:5173/'] }) })
    assert.equal(r.status, 201)
    assert.equal(r.body.app.dev, true)
    assert.deepEqual(r.body.app.redirectUris, uris) // stored exactly as given
  })

  test('dev apps still refuse look-alike and non-local http hosts', async () => {
    const { token } = await admin()
    for (const uri of ['http://localhost.evil.my/cb', 'http://evil.my/cb', 'http://localhost@evil.my/cb', 'http://0.0.0.0:1/cb', 'http://[::1]:1/cb', 'http://localhostx/cb']) {
      const r = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ dev: true, redirectUris: [uri] }) })
      assert.equal(r.status, 422, uri)
    }
  })

  test('PATCH validates the merged result: turning dev off with localhost URIs left is refused', async () => {
    const { token } = await admin()
    const c = await api('POST', '/api/admin/apps', { cookie: token, body: validApp({ dev: true, redirectUris: ['http://localhost:5173/cb'] }) })
    const id = c.body.app.id
    const r = await api('PATCH', `/api/admin/apps/${id}`, { cookie: token, body: { dev: false } })
    assert.equal(r.status, 422)
    assert.equal(r.body.code, 'bad_redirect_uri')
    const ok = await api('PATCH', `/api/admin/apps/${id}`, { cookie: token, body: { dev: false, redirectUris: ['https://ok.example.my/cb'] } })
    assert.equal(ok.status, 200)
    assert.equal((await api('PATCH', `/api/admin/apps/${id}`, { cookie: token, body: { redirectUris: ['https://x.my/*'] } })).status, 422)
  })
})

describe('patch', () => {
  test('updates only the given fields and audits app.updated', async () => {
    const { token } = await admin()
    const c = await api('POST', '/api/admin/apps', { cookie: token, body: validApp() })
    const id = c.body.app.id
    const r = await api('PATCH', `/api/admin/apps/${id}`, { cookie: token, body: { name: 'Nama Baharu', icon: null } })
    assert.equal(r.status, 200)
    assert.equal(r.body.app.name, 'Nama Baharu')
    assert.equal(r.body.app.homeUrl, 'https://ujian.example.my/')
    assert.deepEqual(r.body.app.redirectUris, ['https://ujian.example.my/cb'])
    const a = (await audits('app.updated')).find((x) => x.target_id === String(id))
    assert.deepEqual(JSON.parse(a.detail).fields, ['name', 'icon'])
  })

  test('clientId is immutable (422), unknown app is 404, bad id is 404', async () => {
    const { token } = await admin()
    const k = await kelas()
    assert.equal((await api('PATCH', `/api/admin/apps/${k.id}`, { cookie: token, body: { clientId: 'other-id' } })).status, 422)
    assert.equal((await api('PATCH', '/api/admin/apps/999999', { cookie: token, body: { name: 'x' } })).status, 404)
    assert.equal((await api('PATCH', '/api/admin/apps/abc', { cookie: token, body: { name: 'x' } })).status, 404)
    assert.equal((await api('PATCH', `/api/admin/apps/${k.id}`, { cookie: token, body: { name: '' } })).status, 422)
  })
})

describe('secret, activate, deactivate', () => {
  test('seeded app: activate without a secret is 409 app_no_secret', async () => {
    const { token } = await admin()
    const k = await db.get("SELECT * FROM apps WHERE client_id = 'laporan'")
    assert.equal(k.secret_hash, null)
    const r = await api('POST', `/api/admin/apps/${k.id}/activate`, { cookie: token })
    assert.equal(r.status, 409)
    assert.equal(r.body.code, 'app_no_secret')
    assert.equal((await appRow(k.id)).active, 0)
  })

  test('generate a secret, activate, rotate (old hash replaced), deactivate', async () => {
    const { token } = await admin()
    const c = await api('POST', '/api/admin/apps', { cookie: token, body: validApp() })
    const id = c.body.app.id
    const first = c.body.clientSecret

    const off = await api('POST', `/api/admin/apps/${id}/deactivate`, { cookie: token })
    assert.equal(off.status, 200)
    assert.equal(off.body.app.active, false)
    assert.equal((await audits('app.deactivated')).filter((x) => x.target_id === String(id)).length, 1)

    const on = await api('POST', `/api/admin/apps/${id}/activate`, { cookie: token })
    assert.equal(on.status, 200)
    assert.equal(on.body.app.active, true)
    assert.equal((await audits('app.activated')).filter((x) => x.target_id === String(id)).length, 1)

    const rot = await api('POST', `/api/admin/apps/${id}/secret`, { cookie: token })
    assert.equal(rot.status, 200)
    assert.deepEqual(Object.keys(rot.body), ['clientSecret'])
    assert.notEqual(rot.body.clientSecret, first)
    const row = await appRow(id)
    assert.equal(row.secret_hash, sha256Hex(rot.body.clientSecret))
    assert.notEqual(row.secret_hash, sha256Hex(first))
    const a = (await audits('app.secret_rotated')).find((x) => x.target_id === String(id))
    assert.ok(a && a.app_id === id)
    assert.ok(!a.detail.includes(rot.body.clientSecret) && !a.detail.includes(row.secret_hash))
    assert.equal(JSON.parse(a.detail).first, false) // the key survives the audit scrub
  })

  test('first secret on a seeded app lets it activate', async () => {
    const { token } = await admin()
    const k = await db.get("SELECT * FROM apps WHERE client_id = 'laporan'")
    const s = await api('POST', `/api/admin/apps/${k.id}/secret`, { cookie: token })
    assert.equal(s.status, 200)
    assert.equal(JSON.parse((await audits('app.secret_rotated')).filter((x) => x.target_id === String(k.id)).at(-1).detail).first, true)
    assert.equal((await appRow(k.id)).active, 0) // generating does not activate
    const on = await api('POST', `/api/admin/apps/${k.id}/activate`, { cookie: token })
    assert.equal(on.status, 200)
    assert.equal(on.body.app.hasSecret, true)
    await api('POST', `/api/admin/apps/${k.id}/deactivate`, { cookie: token })
  })
})

describe('directory app is read-only', () => {
  test('no edit, secret, activate, deactivate or role changes', async () => {
    const { token } = await admin()
    const d = await db.get("SELECT * FROM apps WHERE client_id = 'direktori'")
    const role = await roleQ.findAppRole(db, 'direktori', 'pengguna')
    for (const [m, p, body] of [
      ['PATCH', `/api/admin/apps/${d.id}`, { name: 'x' }],
      ['POST', `/api/admin/apps/${d.id}/secret`],
      ['POST', `/api/admin/apps/${d.id}/activate`],
      ['POST', `/api/admin/apps/${d.id}/deactivate`],
      ['POST', `/api/admin/apps/${d.id}/roles`, { key: 'tetamu', label: 'Tetamu', rank: 5, requires2fa: false, managesApp: false }],
      ['PATCH', `/api/admin/apps/${d.id}/roles/${role.id}`, { label: 'x' }],
      ['DELETE', `/api/admin/apps/${d.id}/roles/${role.id}`],
    ]) {
      const r = await api(m, p, { cookie: token, body })
      assert.equal(r.status, 403, `${m} ${p}`)
      assert.equal(r.body.code, 'directory_app_readonly')
    }
    const after = await db.get('SELECT * FROM apps WHERE id = ?', [d.id])
    assert.equal(after.name, 'Direktori Guru')
    assert.equal(after.secret_hash, null)
    assert.equal(after.active, 1)
    assert.equal(await db.get('SELECT COUNT(*) AS n FROM app_roles WHERE app_id = ?', [d.id]).then((r) => r.n), 3)
  })
})

describe('roles', () => {
  const role = (o = {}) => ({ key: 'tugas', label: 'Tugas', rank: 20, requires2fa: false, managesApp: false, ...o })
  async function fresh(token) {
    return (await api('POST', '/api/admin/apps', { cookie: token, body: validApp() })).body.app.id
  }

  test('create 201, duplicate key 409, audit', async () => {
    const { token } = await admin()
    const id = await fresh(token)
    const r = await api('POST', `/api/admin/apps/${id}/roles`, { cookie: token, body: role() })
    assert.equal(r.status, 201)
    assert.deepEqual({ ...r.body.role, id: undefined }, { id: undefined, key: 'tugas', label: 'Tugas', rank: 20, requires2fa: false, managesApp: false, protected: false })
    const dup = await api('POST', `/api/admin/apps/${id}/roles`, { cookie: token, body: role() })
    assert.equal(dup.status, 409)
    assert.equal((await audits('app.role_created')).filter((x) => x.app_id === id).length, 1)
    // same key in another app is fine
    const id2 = await fresh(token)
    assert.equal((await api('POST', `/api/admin/apps/${id2}/roles`, { cookie: token, body: role() })).status, 201)
    const list = (await api('GET', '/api/admin/apps', { cookie: token })).body.items.find((a) => a.id === id)
    assert.equal(list.roles.length, 1)
  })

  test('validates key, label and rank', async () => {
    const { token } = await admin()
    const id = await fresh(token)
    for (const o of [{ key: 'A' }, { key: 'a' }, { key: 'has space' }, { key: 'x'.repeat(41) }, { label: '' }, { rank: -1 }, { rank: 101 }, { rank: 1.5 }, { rank: '10' }, { requires2fa: 'yes' }]) {
      const r = await api('POST', `/api/admin/apps/${id}/roles`, { cookie: token, body: role(o) })
      assert.equal(r.status, 422, JSON.stringify(o))
    }
    assert.equal((await api('POST', '/api/admin/apps/999999/roles', { cookie: token, body: role() })).status, 404)
  })

  test('patch updates fields; empty and unknown fields are 422; protected is 409', async () => {
    const { token } = await admin()
    const id = await fresh(token)
    const rid = (await api('POST', `/api/admin/apps/${id}/roles`, { cookie: token, body: role() })).body.role.id
    const r = await api('PATCH', `/api/admin/apps/${id}/roles/${rid}`, { cookie: token, body: { label: 'Baru', rank: 30, requires2fa: true, managesApp: true } })
    assert.equal(r.status, 200)
    assert.deepEqual({ ...r.body.role }, { id: rid, key: 'tugas', label: 'Baru', rank: 30, requires2fa: true, managesApp: true, protected: false })
    assert.equal((await api('PATCH', `/api/admin/apps/${id}/roles/${rid}`, { cookie: token, body: {} })).status, 422)
    assert.equal((await api('PATCH', `/api/admin/apps/${id}/roles/${rid}`, { cookie: token, body: { key: 'lain' } })).status, 422)
    assert.equal((await api('PATCH', `/api/admin/apps/${id}/roles/${rid}`, { cookie: token, body: { protected: true } })).status, 422)
    assert.equal((await api('PATCH', `/api/admin/apps/${id}/roles/999999`, { cookie: token, body: { label: 'x' } })).status, 404)
    assert.equal((await audits('app.role_updated')).filter((x) => x.app_id === id).length, 1)

    const k = await kelas()
    const pem = await roleQ.findAppRole(db, 'kawalan-kelas', 'pemilik')
    const p = await api('PATCH', `/api/admin/apps/${k.id}/roles/${pem.id}`, { cookie: token, body: { rank: 5 } })
    assert.equal(p.status, 409)
    assert.equal(p.body.code, 'protected_role')
    assert.equal((await roleQ.findAppRole(db, 'kawalan-kelas', 'pemilik')).rank, 100)
  })

  test('a role of another app is 404 under this app', async () => {
    const { token } = await admin()
    const id = await fresh(token)
    const pem = await roleQ.findAppRole(db, 'kawalan-kelas', 'guru')
    assert.equal((await api('PATCH', `/api/admin/apps/${id}/roles/${pem.id}`, { cookie: token, body: { label: 'x' } })).status, 404)
    assert.equal((await api('DELETE', `/api/admin/apps/${id}/roles/${pem.id}`, { cookie: token })).status, 404)
  })

  test('delete: ok when unused; 409 when held by a user, mapped to a group, or protected', async () => {
    const { token } = await admin()
    const id = await fresh(token)
    const mk = async (key) => (await api('POST', `/api/admin/apps/${id}/roles`, { cookie: token, body: role({ key }) })).body.role.id
    const free = await mk('bebas')
    const held = await mk('dipegang')
    const mapped = await mk('dipetakan')
    const u = await mkUser()
    await roleQ.setDirectRole(db, { userId: u.id, appId: id, roleId: held })
    const g = await db.run("INSERT INTO teacher_groups (name, description, created_at) VALUES ('G-del','', '2026-01-01')")
    await db.run('INSERT INTO group_roles (group_id, app_role_id) VALUES (?, ?)', [g.lastInsertId, mapped])

    const ok = await api('DELETE', `/api/admin/apps/${id}/roles/${free}`, { cookie: token })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body, { ok: true })
    assert.equal(await roleQ.findAppRole(db, (await appRow(id)).client_id, 'bebas'), null)
    assert.equal((await audits('app.role_deleted')).filter((x) => x.app_id === id).length, 1)

    for (const rid of [held, mapped]) {
      const r = await api('DELETE', `/api/admin/apps/${id}/roles/${rid}`, { cookie: token })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'role_in_use')
    }
    const k = await kelas()
    const pem = await roleQ.findAppRole(db, 'kawalan-kelas', 'pemilik')
    const p = await api('DELETE', `/api/admin/apps/${k.id}/roles/${pem.id}`, { cookie: token })
    assert.equal(p.status, 409)
    assert.equal(p.body.code, 'protected_role')
  })
})
