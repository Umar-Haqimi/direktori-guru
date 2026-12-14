// docs/API.md §6.1 CSV preview + import (F17).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api, audits, db, login, mkUser, pentadbir } from './helpers.js'

const U = '/api/admin/users/csv'
const csv = (lines, sep = ',') => ['nama,nama_pengguna,no_staf,telefon'.replaceAll(',', sep), ...lines.map((l) => l.replaceAll('|', sep))].join('\n')

test('preview: per-row Malay errors, duplicates in file, existing usernames; nothing is created', async () => {
  const a = await pentadbir()
  await mkUser({ username: 'csv.exists' })
  const text = csv([
    'Ali bin Abu|csv.ali|S1|011',
    '|csv.noname||',
    'Siti|BAD NAME||',
    'Ahmad|csv.ali||', // duplicate of line 2
    'Aminah|csv.exists||',
    'Zaki|csv.zaki||',
  ])
  const before = (await db.get('SELECT COUNT(*) AS n FROM users')).n
  const r = await api('POST', `${U}/preview`, { cookie: a.token, body: { csv: text } })
  assert.equal(r.status, 200)
  assert.equal(r.body.valid, 2)
  assert.equal(r.body.invalid, 4)
  const [r1, r2, r3, r4, r5, r6] = r.body.rows
  assert.deepEqual([r1.line, r2.line, r3.line, r4.line, r5.line, r6.line], [2, 3, 4, 5, 6, 7])
  assert.deepEqual(r1, { line: 2, name: 'Ali bin Abu', username: 'csv.ali', staffNo: 'S1', phone: '011', errors: [] })
  assert.deepEqual(r2.errors, ['Nama diperlukan.'])
  assert.match(r3.errors[0], /Nama pengguna mesti 3–32/)
  assert.deepEqual(r4.errors, ['Nama pengguna berulang dalam fail ini.'])
  assert.deepEqual(r5.errors, ['Nama pengguna ini sudah digunakan.'])
  assert.deepEqual(r6.errors, [])
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, before)
})

test('semicolon delimiter, BOM, CRLF and quoted commas', async () => {
  const a = await pentadbir()
  const text = '﻿' + csv(['"Ali bin Abu, Cikgu"|csv.semi||'], ';').replaceAll('\n', '\r\n')
  const r = await api('POST', `${U}/preview`, { cookie: a.token, body: { csv: text } })
  assert.equal(r.status, 200)
  assert.equal(r.body.rows[0].name, 'Ali bin Abu, Cikgu')
  assert.equal(r.body.rows[0].username, 'csv.semi')
  assert.equal(r.body.valid, 1)
})

test('unreadable files → 422 csv_invalid', async () => {
  const a = await pentadbir()
  for (const text of ['', '   \n', 'nama,nama_pengguna\n', 'foo,bar\nx,y', 'nama,nama_pengguna\n"unterminated,x']) {
    for (const path of ['preview', 'import']) {
      const r = await api('POST', `${U}/${path}`, { cookie: a.token, body: { csv: text } })
      assert.equal(r.status, 422, `${path}: ${JSON.stringify(text)}`)
      assert.equal(r.body.code, 'csv_invalid')
    }
  }
  assert.equal((await api('POST', `${U}/preview`, { cookie: a.token, body: {} })).status, 422)
})

test('import: only valid rows are created, slips returned, hashes stored, audit', async () => {
  const a = await pentadbir()
  await mkUser({ username: 'imp.exists' })
  const text = csv(['Guru Satu|imp.one|T1|010', 'Guru Dua|imp.two||', 'Salah|x||', 'Ada|imp.exists||', 'Berulang|imp.one||'])
  const r = await api('POST', `${U}/import`, { cookie: a.token, body: { csv: text } })
  assert.equal(r.status, 201)
  assert.deepEqual(r.body.created.map((s) => s.username), ['imp.one', 'imp.two'])
  assert.deepEqual(r.body.skipped.map((s) => s.line), [4, 5, 6])
  assert.ok(r.body.skipped.every((s) => s.errors.length))
  for (const slip of r.body.created) {
    assert.deepEqual(Object.keys(slip).sort(), ['address', 'expiresAt', 'name', 'tempPassword', 'username'])
    const row = await db.get('SELECT * FROM users WHERE username = ?', [slip.username])
    assert.ok(row.password_hash.startsWith('$argon2id$'))
    assert.ok(!JSON.stringify(row).includes(slip.tempPassword), 'the slip is not stored in plaintext')
    assert.equal(row.must_change_password, 1)
    assert.equal(row.temp_password_expires_at, slip.expiresAt)
    assert.equal((await login(slip.username, slip.tempPassword)).body.stage, 'needs_password_change')
  }
  assert.equal((await db.get("SELECT staff_no, phone FROM users WHERE username = 'imp.one'")).staff_no, 'T1')
  const [imp] = await audits('csv.imported')
  assert.deepEqual(JSON.parse(imp.detail), { created: 2, skipped: 3 })
  assert.equal((await audits('user.created')).filter((x) => /imp\./.test(x.detail)).length, 2)
  assert.ok(!JSON.stringify(await db.all('SELECT * FROM audit_log')).includes(r.body.created[0].tempPassword))
})

test('import is atomic: a failure midway creates nothing', async () => {
  const a = await pentadbir()
  const imported = (await audits('csv.imported')).length
  // make the 2nd insert fail by pre-seeding a trigger-free conflict: a staff_no longer than the column is impossible
  // in SQLite, so force an error with a temporary trigger instead
  await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON users WHEN NEW.username = 'atom.two' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
  try {
    const r = await api('POST', `${U}/import`, { cookie: a.token, body: { csv: csv(['A|atom.one||', 'B|atom.two||']) } })
    assert.equal(r.status, 500)
  } finally {
    await db.exec('DROP TRIGGER boom')
  }
  assert.equal(await db.get("SELECT id FROM users WHERE username LIKE 'atom.%'"), null)
  assert.equal((await audits('csv.imported')).length, imported)
})
