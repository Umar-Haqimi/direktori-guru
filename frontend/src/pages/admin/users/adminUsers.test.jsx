import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from '@/pages/admin/AdminLayout'
import { UserDetailPage } from '@/pages/admin/users/UserDetailPage'
import { UsersPage } from '@/pages/admin/users/UsersPage'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const json = (status, body) => ({
  ok: status < 400,
  status,
  headers: { get: () => 'application/json' },
  json: async () => body,
})

const dirMe = { stage: 'full', admin: { directory: true, apps: [] } }
const mgrMe = { stage: 'full', admin: { directory: false, apps: ['kawalan'] } }

const userRow = (over = {}) => ({
  id: 7, sub: 's', username: 'cikgu.aminah', name: 'Aminah binti Ali', staffNo: 'G001', phone: '',
  status: 'active', totpEnabled: true, passkeyCount: 0, mustChangePassword: false,
  lastLoginAt: null, createdAt: '2026-01-01T00:00:00Z', disabledAt: null,
  roles: [{ clientId: 'kawalan', appName: 'Kawalan Kelas', roleKey: 'guru', label: 'Guru', source: 'direct' }],
  ...over,
})

const slip = { name: 'Zainal Abidin', username: 'zainal', tempPassword: 'Xk7-pQ2m-Rt9', expiresAt: '2026-12-21T08:00:00Z', address: 'https://direktori.sekolah.edu.my' }

const rolesApp = {
  clientId: 'kawalan', name: 'Kawalan Kelas', canEdit: true, direct: null, effective: null,
  options: [
    { key: 'guru', label: 'Guru', rank: 1, protected: false, requires2fa: false },
    { key: 'pemilik', label: 'Pemilik', rank: 9, protected: true, requires2fa: true },
  ],
  inherited: [{ key: 'guru', label: 'Guru', group: { id: 3, name: 'Guru Matematik' } }],
}

let calls
function mockFetch(handlers) {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET'
    const path = url.replace('/api', '').split('?')[0]
    calls.push({ method, path, url, body: init.body ? JSON.parse(init.body) : undefined })
    const h = handlers[`${method} ${path}`]
    if (!h) return json(404, { detail: 'Tidak dijumpai.' })
    return typeof h === 'function' ? h(init) : h
  }))
}

function renderAt(path, element, routePath) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/pentadbiran" element={<AdminLayout />}>
            <Route path={routePath} element={element} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const base = (me) => ({
  'GET /auth/me': json(200, me),
  'GET /admin/apps': json(200, { items: [{ clientId: 'kawalan', name: 'Kawalan Kelas', roles: [] }] }),
  'GET /admin/groups': json(200, { items: [] }),
})

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('Pengguna', () => {
  it('directory admin adds a teacher and sees the slip with the temp password', async () => {
    mockFetch({
      ...base(dirMe),
      'GET /admin/users': json(200, { items: [userRow()], total: 1, page: 1, pageSize: 50 }),
      'POST /admin/users': json(201, { user: userRow({ id: 9 }), slip }),
    })
    const user = userEvent.setup()
    renderAt('/pentadbiran/pengguna', <UsersPage />, 'pengguna')
    await user.click(await screen.findByRole('button', { name: 'Tambah guru' }))
    await user.type(screen.getByLabelText('Nama penuh'), 'Zainal Abidin')
    await user.type(screen.getByLabelText('Nama pengguna'), 'zainal')
    await user.click(screen.getByRole('button', { name: 'Cipta akaun' }))
    const dialog = await screen.findByRole('dialog', { name: /Slip log masuk/ })
    expect(within(dialog).getByTestId('temp-password')).toHaveTextContent('Xk7-pQ2m-Rt9')
    expect(within(dialog).getByText('https://direktori.sekolah.edu.my')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/admin/users', body: { name: 'Zainal Abidin', username: 'zainal' } })
  })

  it('app manager sees neither "Tambah guru" nor the Kumpulan tab', async () => {
    mockFetch({
      ...base(mgrMe),
      'GET /admin/users': json(200, { items: [userRow()], total: 1, page: 1, pageSize: 50 }),
    })
    renderAt('/pentadbiran/pengguna', <UsersPage />, 'pengguna')
    expect(await screen.findByText('Aminah binti Ali')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tambah guru' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import CSV' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Kumpulan' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Pengguna' })).toBeInTheDocument()
  })

  it('directory admin sees every tab', async () => {
    mockFetch({ ...base(dirMe), 'GET /admin/users': json(200, { items: [], total: 0, page: 1, pageSize: 50 }) })
    renderAt('/pentadbiran/pengguna', <UsersPage />, 'pengguna')
    for (const n of ['Pengguna', 'Kumpulan', 'Aplikasi', 'Import', 'Log audit']) {
      expect(await screen.findByRole('link', { name: n })).toBeInTheDocument()
    }
  })

  it('CSV preview shows per-row errors', async () => {
    mockFetch({
      ...base(dirMe),
      'GET /admin/users': json(200, { items: [], total: 0, page: 1, pageSize: 50 }),
      'POST /admin/users/csv/preview': json(200, {
        valid: 1,
        invalid: 1,
        rows: [
          { line: 2, name: 'Aini', username: 'aini', staffNo: '', phone: '', errors: [] },
          { line: 3, name: 'Budi', username: 'aini', staffNo: '', phone: '', errors: ['Nama pengguna ini sudah digunakan.'] },
        ],
      }),
    })
    const user = userEvent.setup()
    renderAt('/pentadbiran/pengguna', <UsersPage />, 'pengguna')
    await user.click(await screen.findByRole('button', { name: 'Import CSV' }))
    await user.click(screen.getByLabelText('Tampal kandungan CSV'))
    await user.paste('nama,nama_pengguna\nAini,aini\nBudi,aini')
    await user.click(screen.getByRole('button', { name: 'Semak dahulu' }))
    expect(await screen.findByText('Nama pengguna ini sudah digunakan.')).toBeInTheDocument()
    expect(screen.getByText(/1 baris sah, 1 baris bermasalah/)).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Telefon' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import 1 akaun' })).toBeEnabled()
  })
})

describe('Roles panel', () => {
  function detailHandlers(extra) {
    return {
      ...base(dirMe),
      'GET /admin/users/7': json(200, { user: userRow(), groups: [{ id: 3, name: 'Guru Matematik' }], links: [] }),
      'GET /admin/users/7/roles': json(200, { apps: [rolesApp] }),
      ...extra,
    }
  }
  const open = () => renderAt('/pentadbiran/pengguna/7', <UserDetailPage />, 'pengguna/:id')

  it('grants a role via the dropdown (PUT { roleKey }) and shows inherited chips', async () => {
    mockFetch(detailHandlers({ 'PUT /admin/users/7/roles/kawalan': json(200, { app: { ...rolesApp, direct: 'guru', effective: 'guru' } }) }))
    const user = userEvent.setup()
    open()
    const select = await screen.findByLabelText('Peranan dalam Kawalan Kelas')
    expect(screen.getByText(/dari kumpulan Guru Matematik/)).toBeInTheDocument()
    await user.selectOptions(select, 'guru')
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/admin/users/7/roles/kawalan', body: { roleKey: 'guru' } }))
  })

  it('shows the 403 protected_role detail inline', async () => {
    mockFetch(detailHandlers({ 'PUT /admin/users/7/roles/kawalan': json(403, { code: 'protected_role', detail: 'Hanya Pemilik direktori boleh memberi atau menarik peranan ini.' }) }))
    const user = userEvent.setup()
    open()
    await user.selectOptions(await screen.findByLabelText('Peranan dalam Kawalan Kelas'), 'pemilik')
    expect(await screen.findByRole('alert')).toHaveTextContent('Hanya Pemilik direktori boleh memberi atau menarik peranan ini.')
  })

  it('unsets a role with roleKey null', async () => {
    const withDirect = { ...rolesApp, direct: 'guru', effective: 'guru' }
    mockFetch(detailHandlers({
      'GET /admin/users/7/roles': json(200, { apps: [withDirect] }),
      'PUT /admin/users/7/roles/kawalan': json(200, { app: rolesApp }),
    }))
    const user = userEvent.setup()
    open()
    await user.selectOptions(await screen.findByLabelText('Peranan dalam Kawalan Kelas'), 'Tiada peranan')
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT').body).toEqual({ roleKey: null }))
  })

  it('disable shows the server 409 detail in the confirm dialog', async () => {
    mockFetch(detailHandlers({ 'POST /admin/users/7/disable': json(409, { code: 'self_lockout', detail: 'Anda tidak boleh melakukan ini pada akaun anda sendiri.' }) }))
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Nyahaktifkan akaun' }))
    const dlg = await screen.findByRole('alertdialog')
    await user.click(within(dlg).getByRole('button', { name: 'Nyahaktifkan akaun' }))
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Anda tidak boleh melakukan ini')
  })

  it('reset password shows a new slip', async () => {
    mockFetch(detailHandlers({ 'POST /admin/users/7/reset-password': json(200, { slip }) }))
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Set semula kata laluan' }))
    const dlg = await screen.findByRole('alertdialog')
    await user.click(within(dlg).getByRole('button', { name: 'Set semula kata laluan' }))
    expect((await screen.findAllByTestId('temp-password'))[0]).toHaveTextContent('Xk7-pQ2m-Rt9')
    await user.click(screen.getByRole('button', { name: 'Selesai' }))
    await waitFor(() => expect(screen.queryByTestId('temp-password')).not.toBeInTheDocument())
  })

  it('disables protected role options for non-directory managers', async () => {
    mockFetch(detailHandlers({ 'GET /auth/me': json(200, mgrMe), 'GET /admin/users/7/roles': json(200, { apps: [rolesApp] }) }))
    open()
    await screen.findByLabelText('Peranan dalam Kawalan Kelas')
    expect(screen.getByRole('option', { name: /Pemilik/ })).toBeDisabled()
  })
})
