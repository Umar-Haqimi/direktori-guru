import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import * as R from '../../../lib/roles.js'

const row = (clientId, key, rank, o = {}) => ({
  appId: 1, clientId, appActive: true, roleId: 1, key, label: key, rank,
  requires2fa: false, managesApp: false, protected: false, source: 'direct', ...o,
})
const pengguna = row('direktori', 'pengguna', 10)
const dirAdmin = row('direktori', 'pentadbir', 50, { requires2fa: true, managesApp: true })
const owner = row('direktori', 'pemilik', 100, { requires2fa: true, managesApp: true, protected: true })
const kkPk = row('kawalan-kelas', 'pkhem', 50, { requires2fa: true, managesApp: true })
const kkGuru = row('kawalan-kelas', 'guru', 10)

test('implicit pengguna for active users; none for disabled', () => {
  assert.equal(R.highestRole([], 'direktori').key, 'pengguna')
  assert.deepEqual(R.clientsWithRoles([]), ['direktori'])
  assert.deepEqual(R.effectiveRoles([kkGuru], 'direktori', { userActive: false }), [])
  assert.deepEqual(R.clientsWithRoles([kkGuru], { userActive: false }), [])
  assert.equal(R.highestRole([kkGuru], 'kawalan-kelas', { userActive: false }), null)
})

test('group + direct dedupe, sources and rank order', () => {
  const rows = [
    kkGuru,
    row('kawalan-kelas', 'guru', 10, { source: 'group', groupName: 'Guru Tahun 1' }),
    row('kawalan-kelas', 'guru', 10, { source: 'group', groupName: 'Guru Tahun 2' }),
    kkPk,
  ]
  const eff = R.effectiveRoles(rows, 'kawalan-kelas')
  assert.deepEqual(eff.map((r) => r.key), ['pkhem', 'guru'])
  assert.deepEqual(eff[1].sources, ['direct', 'Guru Tahun 1', 'Guru Tahun 2'])
})

test('inactive app ignored, incl. 2FA and management', () => {
  const rows = [{ ...kkPk, appActive: false }]
  assert.deepEqual(R.effectiveRoles(rows, 'kawalan-kelas'), [])
  assert.equal(R.requires2fa(rows), false)
  assert.deepEqual(R.managedClientIds(rows), [])
  assert.deepEqual(R.clientsWithRoles(rows), ['direktori'])
})

test('requires2fa, admin/owner/manager detection', () => {
  assert.equal(R.requires2fa([kkGuru]), false)
  assert.equal(R.requires2fa([kkPk]), true)
  assert.equal(R.isDirectoryAdmin([dirAdmin]), true)
  assert.equal(R.isDirectoryAdmin([owner]), true)
  assert.equal(R.isDirectoryAdmin([kkPk]), false)
  assert.equal(R.isOwner([dirAdmin]), false)
  assert.equal(R.isOwner([owner]), true)
  assert.deepEqual(R.managedClientIds([dirAdmin, kkPk]), ['kawalan-kelas'])
  assert.equal(R.canUseAdminArea([kkPk]), true)
  assert.equal(R.canUseAdminArea([dirAdmin]), true)
  assert.equal(R.canUseAdminArea([kkGuru]), false)
})

const normal = { key: 'guru', protected: false }
const prot = { key: 'pemilik', protected: true }

test('canSetRole matrix', () => {
  assert.deepEqual(R.canSetRole([dirAdmin], 'laporan', normal), { ok: true })
  assert.deepEqual(R.canSetRole([dirAdmin], 'direktori', { key: 'pentadbir', protected: false }), { ok: true })
  assert.deepEqual(R.canSetRole([dirAdmin], 'kawalan-kelas', prot), { ok: false, code: 'protected_role' })
  assert.deepEqual(R.canSetRole([owner], 'kawalan-kelas', prot), { ok: true })
  assert.deepEqual(R.canSetRole([kkPk], 'kawalan-kelas', normal), { ok: true })
  assert.deepEqual(R.canSetRole([kkPk], 'laporan', normal), { ok: false, code: 'forbidden' })
  assert.deepEqual(R.canSetRole([kkPk], 'kawalan-kelas', prot), { ok: false, code: 'protected_role' })
  assert.deepEqual(R.canSetRole([kkGuru], 'kawalan-kelas', normal), { ok: false, code: 'forbidden' })
  // clearing
  assert.deepEqual(R.canSetRole([dirAdmin], 'kawalan-kelas', null), { ok: true })
  assert.deepEqual(R.canSetRole([dirAdmin], 'kawalan-kelas', null, prot), { ok: false, code: 'protected_role' })
  assert.deepEqual(R.canSetRole([owner], 'kawalan-kelas', null, prot), { ok: true })
})
