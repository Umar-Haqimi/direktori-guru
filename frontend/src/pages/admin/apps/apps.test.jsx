import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppDetailPage } from './AppDetailPage'
import { AppsPage } from './AppsPage'
import { mockFetch, renderAt } from './test-utils'
import { validateApp } from './validate'

const role = { id: 1, key: 'guru', label: 'Guru', rank: 10, requires2fa: false, managesApp: false, protected: false }
const seeded = {
  id: 2, clientId: 'laporan', name: 'Laporan', homeUrl: 'https://laporan.example.my', redirectUris: ['https://laporan.example.my/cb'],
  postLogoutRedirectUris: [], icon: null, dev: false, active: false, isDirectory: false, hasSecret: false, userCount: 0, roles: [role],
}

describe('apps', () => {
  it('shows the secret once after registering and it is gone after closing', async () => {
    const user = userEvent.setup()
    const created = { ...seeded, id: 9, clientId: 'kelas-baru', name: 'Kelas Baru', active: true, hasSecret: true }
    const calls = mockFetch((method, url) => {
      if (method === 'GET' && url === '/api/admin/apps') return [200, { items: [seeded] }]
      if (method === 'POST' && url === '/api/admin/apps') return [201, { app: created, clientSecret: 'S3CRET-VALUE-123' }]
    })
    const { client } = renderAt('/', '/', <AppsPage />)
    expect(await screen.findByText('Belum diaktifkan')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Daftar aplikasi/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Nama aplikasi'), 'Kelas Baru')
    await user.type(within(dialog).getByLabelText('ID klien'), 'kelas-baru')
    await user.type(within(dialog).getByLabelText('URL laman utama'), 'https://kelas.example.my')
    await user.type(within(dialog).getByLabelText('URI ubah hala'), 'https://kelas.example.my/cb')
    await user.click(within(dialog).getByRole('button', { name: 'Daftar aplikasi' }))

    expect(await screen.findByTestId('client-secret')).toHaveTextContent('S3CRET-VALUE-123')
    expect(screen.getByText(/tidak akan ditunjukkan lagi/)).toBeInTheDocument()
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toMatchObject({ clientId: 'kelas-baru', redirectUris: ['https://kelas.example.my/cb'], dev: false })

    // Not kept in any cache.
    expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state.data))).not.toContain('S3CRET')

    await user.click(screen.getByRole('button', { name: /Saya sudah menyimpannya/ }))
    await waitFor(() => expect(screen.queryByText('S3CRET-VALUE-123')).not.toBeInTheDocument())
    expect(document.body.textContent).not.toContain('S3CRET-VALUE-123')
  })

  it('blocks a wildcard redirect URI before calling the server', async () => {
    const user = userEvent.setup()
    const calls = mockFetch((m, url) => (url === '/api/admin/apps' && m === 'GET' ? [200, { items: [] }] : undefined))
    renderAt('/', '/', <AppsPage />)
    await user.click(await screen.findByRole('button', { name: /Daftar aplikasi/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Nama aplikasi'), 'X')
    await user.type(within(dialog).getByLabelText('ID klien'), 'abc')
    await user.type(within(dialog).getByLabelText('URL laman utama'), 'https://a.my')
    await user.type(within(dialog).getByLabelText('URI ubah hala'), 'https://a.my/*')
    await user.click(within(dialog).getByRole('button', { name: 'Daftar aplikasi' }))
    expect(await within(dialog).findByText(/Wildcard tidak dibenarkan/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows the server detail on 409 app_no_secret when activating', async () => {
    const user = userEvent.setup()
    mockFetch((method, url) => {
      if (method === 'GET' && url === '/api/admin/apps') return [200, { items: [seeded] }]
      if (method === 'POST' && url === '/api/admin/apps/2/activate')
        return [409, { code: 'app_no_secret', detail: 'Jana rahsia klien dahulu sebelum mengaktifkan aplikasi ini.' }]
    })
    renderAt('/pentadbiran/aplikasi/2', '/pentadbiran/aplikasi/:id', <AppDetailPage />)
    await user.click(await screen.findByRole('button', { name: /Aktifkan/ }))
    expect(await screen.findByText('Jana rahsia klien dahulu sebelum mengaktifkan aplikasi ini.')).toBeInTheDocument()
  })

  it('rotating asks for confirmation, then shows the new secret once', async () => {
    const user = userEvent.setup()
    mockFetch((method, url) => {
      if (method === 'GET' && url === '/api/admin/apps') return [200, { items: [{ ...seeded, active: true, hasSecret: true }] }]
      if (method === 'POST' && url === '/api/admin/apps/2/secret') return [200, { clientSecret: 'NEW-SECRET-XYZ' }]
    })
    renderAt('/pentadbiran/aplikasi/2', '/pentadbiran/aplikasi/:id', <AppDetailPage />)
    await user.click(await screen.findByRole('button', { name: /Jana rahsia/ }))
    expect(await screen.findByText(/Rahsia lama berhenti berfungsi/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Jana rahsia baharu' }))
    expect(await screen.findByTestId('client-secret')).toHaveTextContent('NEW-SECRET-XYZ')
  })

  it('shows the directory app read-only', async () => {
    mockFetch((method, url) => {
      if (url === '/api/admin/apps')
        return [200, { items: [{ ...seeded, id: 1, clientId: 'direktori', name: 'Direktori', isDirectory: true, active: true }] }]
    })
    renderAt('/pentadbiran/aplikasi/1', '/pentadbiran/aplikasi/:id', <AppDetailPage />)
    expect(await screen.findByText(/Tetapan klien tidak boleh diubah/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Jana rahsia/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tambah peranan/ })).not.toBeInTheDocument()
  })
})

describe('validateApp', () => {
  const base = { name: 'A', clientId: 'abc', homeUrl: 'https://a.my', redirectUris: 'https://a.my/cb', postLogoutRedirectUris: '', icon: '', dev: false }
  it('accepts exact https URIs', () => expect(validateApp(base, { requireClientId: true })).toEqual({}))
  it('rejects localhost unless dev', () => {
    const v = { ...base, redirectUris: 'http://localhost:5173/cb' }
    expect(validateApp(v, { requireClientId: true }).redirectUris).toBeTruthy()
    expect(validateApp({ ...v, dev: true }, { requireClientId: true })).toEqual({})
  })
  it('rejects http and bad client ids', () => {
    expect(validateApp({ ...base, redirectUris: 'http://a.my/cb' }, { requireClientId: true }).redirectUris).toBeTruthy()
    expect(validateApp({ ...base, clientId: 'AB' }, { requireClientId: true }).clientId).toBeTruthy()
  })
  it('mirrors the server: rejects @ in the authority, :///, control chars, whitespace and backslash', () => {
    const bad = [
      'https://a.my@evil.example/cb',
      'https://@a.my/cb',
      'https://user:pw@a.my/cb',
      'https:///a.my/cb',
      'https://a.my/c\u0000b',
      'https://a.my/c\u001fb',
      'https://a.my/c\u007fb',
      'https://a.my/c b',
      'https://a.my/c\tb',
      'https://a.my\\evil.example/cb',
      'https://a.my/cb\\x',
    ]
    for (const uri of bad) {
      expect(validateApp({ ...base, redirectUris: uri }, { requireClientId: true }).redirectUris, JSON.stringify(uri)).toBeTruthy()
      expect(validateApp({ ...base, postLogoutRedirectUris: uri }, { requireClientId: true }).postLogoutRedirectUris, JSON.stringify(uri)).toBeTruthy()
    }
    expect(validateApp({ ...base, redirectUris: 'https://a.my/cb?next=/x@y' }, { requireClientId: true })).toEqual({})
    expect(validateApp({ ...base, redirectUris: 'http://localhost@evil.example/cb', dev: true }, { requireClientId: true }).redirectUris).toBeTruthy()
  })
  it("rejects the directory's own origin (the page's origin), even for a dev app", () => {
    const own = `${window.location.origin}/cb`
    expect(validateApp({ ...base, redirectUris: own, dev: true }, { requireClientId: true }).redirectUris).toBeTruthy()
    expect(validateApp({ ...base, redirectUris: 'http://localhost:5999/cb', dev: true }, { requireClientId: true })).toEqual({})
  })
})
