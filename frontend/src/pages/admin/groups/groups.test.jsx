import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch, renderAt } from '../apps/test-utils'
import { GroupDetailPage } from './GroupDetailPage'
import { GroupsPage } from './GroupsPage'

const group = { id: 5, name: 'Guru Kelas', description: 'Semua guru kelas', memberCount: 1, roles: [{ appRoleId: 1, clientId: 'kawalan', appName: 'Kawalan Kelas', roleKey: 'guru', label: 'Guru' }] }
const apps = {
  items: [
    { id: 2, clientId: 'kawalan', name: 'Kawalan Kelas', roles: [
      { id: 1, key: 'guru', label: 'Guru', protected: false },
      { id: 2, key: 'pengetua', label: 'Pengetua', protected: false },
    ] },
    { id: 1, clientId: 'direktori', name: 'Direktori', roles: [{ id: 9, key: 'pemilik', label: 'Pemilik', protected: true }] },
  ],
}

describe('groups', () => {
  it('lists groups with mapped role chips', async () => {
    mockFetch((m, url) => (url === '/api/admin/groups' ? [200, { items: [group] }] : undefined))
    renderAt('/', '/', <GroupsPage />)
    expect(await screen.findByText('Guru Kelas')).toBeInTheDocument()
    expect(screen.getByText('Kawalan Kelas: Guru')).toBeInTheDocument()
    expect(screen.getByText('1 ahli')).toBeInTheDocument()
  })

  it('role mapping sends PUT with appRoleIds and protected roles are disabled', async () => {
    const user = userEvent.setup()
    const calls = mockFetch((method, url) => {
      if (method === 'GET' && url === '/api/admin/groups/5') return [200, { group, members: [{ id: 3, name: 'Aminah', username: 'aminah', status: 'active' }] }]
      if (method === 'GET' && url === '/api/admin/apps') return [200, apps]
      if (method === 'PUT' && url === '/api/admin/groups/5/roles') return [200, { group }]
    })
    renderAt('/pentadbiran/kumpulan/5', '/pentadbiran/kumpulan/:id', <GroupDetailPage />)
    const pengetua = await screen.findByRole('checkbox', { name: /Pengetua/ })
    expect(screen.getByRole('checkbox', { name: /Pemilik/ })).toBeDisabled()
    expect(screen.getByText(/tidak boleh dipetakan ke kumpulan/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Guru \(guru\)/ })).toBeChecked()

    await user.click(pengetua)
    await user.click(screen.getByRole('button', { name: 'Simpan peranan' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const put = calls.find((c) => c.method === 'PUT')
    expect(put.body).toEqual({ appRoleIds: [1, 2] })
  })

  it('adds a member found by search', async () => {
    const user = userEvent.setup()
    const calls = mockFetch((method, url) => {
      if (method === 'GET' && url === '/api/admin/groups/5') return [200, { group, members: [] }]
      if (method === 'GET' && url === '/api/admin/apps') return [200, apps]
      if (method === 'GET' && url.startsWith('/api/admin/users?')) return [200, { items: [{ id: 7, name: 'Zainab', username: 'zainab' }], total: 1 }]
      if (method === 'POST' && url === '/api/admin/groups/5/members') return [200, { group }]
    })
    renderAt('/pentadbiran/kumpulan/5', '/pentadbiran/kumpulan/:id', <GroupDetailPage />)
    await user.click(await screen.findByRole('button', { name: 'Tambah ahli' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('searchbox'), 'zain')
    await user.click(await within(dialog).findByRole('button', { name: /Zainab/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Tambah 1 ahli' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ userIds: [7] }))
    expect(calls.some((c) => c.url.includes('q=zain'))).toBe(true)
  })
})
