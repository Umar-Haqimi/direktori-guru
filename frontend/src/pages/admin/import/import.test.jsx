import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { ImportPage } from './ImportPage'
import { LeftoversPage } from './LeftoversPage'

function json(status, body) {
  return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body }
}

// routes: { 'METHOD /path': body | (init) => response }
function mockFetch(routes) {
  const calls = []
  const fn = vi.fn(async (url, init = {}) => {
    const key = `${init.method ?? 'GET'} ${String(url).replace(/^\/api/, '')}`
    calls.push({ key, body: init.body ? JSON.parse(init.body) : undefined })
    const hit = Object.entries(routes).find(([k]) => key === k || key.startsWith(`${k}?`))
    if (!hit) return json(404, { detail: `no mock: ${key}` })
    const v = typeof hit[1] === 'function' ? hit[1](init) : hit[1]
    return v?.ok !== undefined ? v : json(200, v)
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

function wrap(ui) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const apps = { items: [{ id: 1, clientId: 'kawalan-kelas', name: 'Kawalan Kelas', isDirectory: false }, { id: 2, clientId: 'direktori', name: 'Direktori', isDirectory: true }, { id: 3, clientId: 'laporan', name: 'Laporan Bulanan', isDirectory: false }] }
const previewBody = {
  clientId: 'kawalan-kelas',
  exportedAt: '2026-12-20T02:15:00.000Z',
  counts: { new: 2, linked: 1, merged: 1, leftover: 1 },
  rows: [
    { legacyId: 1, username: 'ahmad', name: 'Ahmad', role: 'pkhem', disabled: false, outcome: 'new', reason: null, user: null },
    { legacyId: 2, username: 'siti', name: 'Siti', role: 'guru', disabled: false, outcome: 'linked', reason: null, user: { id: 5, username: 'siti', name: 'Siti' } },
    { legacyId: 3, username: 'ali', name: 'Ali', role: 'guru', disabled: false, outcome: 'merged', reason: null, user: { id: 6, username: 'ali', name: 'Ali' } },
    { legacyId: 4, username: 'Bad Name', name: 'Bad', role: 'guru', disabled: false, outcome: 'leftover', reason: 'invalid_username', user: null },
    { legacyId: 5, username: 'new2', name: 'New Two', role: 'guru', disabled: false, outcome: 'new', reason: null, user: null },
  ],
}

async function reachPreview(user, routes, appId = 'kawalan-kelas', appLabel = 'Kawalan Kelas') {
  const calls = mockFetch({ 'GET /admin/apps': apps, 'GET /admin/imports': { items: [] }, ...routes })
  wrap(<ImportPage />)
  await screen.findByRole('option', { name: appLabel })
  await user.selectOptions(screen.getByLabelText('Aplikasi'), appId)
  await user.click(screen.getByRole('button', { name: /Kod import baharu/ }))
  await screen.findByTestId('import-code')
  return calls
}

const codeRoute = { 'POST /admin/imports/codes': () => json(201, { code: 'CODE123', expiresAt: new Date(Date.now() + 3600_000).toISOString() }) }

describe('ImportPage', () => {
  it('creates a code and shows it with countdown and the export command; lists only non-directory apps', async () => {
    const user = userEvent.setup()
    const calls = await reachPreview(user, codeRoute)
    expect(screen.getByTestId('import-code')).toHaveTextContent('CODE123')
    expect(screen.getByTestId('countdown')).toHaveTextContent(/^(60:00|59:5\d)$/)
    expect(screen.getByTestId('export-command')).toHaveTextContent(
      'IMPORT_CODE=CODE123 node scripts/export-kawalan-kelas.js --out /tmp/kawalan-kelas.bundle',
    )
    expect(screen.getByText(/padam fail \.bundle/)).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Direktori' })).toBeNull()
    expect(calls.find((c) => c.key === 'POST /admin/imports/codes').body).toEqual({ clientId: 'kawalan-kelas' })
  })


  it('shows the Laporan export command with its own script', async () => {
    const user = userEvent.setup()
    await reachPreview(user, codeRoute, 'laporan', 'Laporan Bulanan')
    expect(screen.getByTestId('export-command')).toHaveTextContent(
      'IMPORT_CODE=CODE123 node scripts/export-laporan.js --out /tmp/laporan.bundle',
    )
  })

  it('shows a neutral instruction, not an invented command, for an app without a known script', async () => {
    const user = userEvent.setup()
    const extra = { items: [...apps.items, { id: 4, clientId: 'baru', name: 'Aplikasi Baru', isDirectory: false }] }
    await reachPreview(user, { ...codeRoute, 'GET /admin/apps': extra }, 'baru', 'Aplikasi Baru')
    expect(screen.queryByTestId('export-command')).toBeNull()
    expect(screen.getByTestId('export-unknown')).toHaveTextContent(/IMPORT_CODE ditetapkan kepada kod di atas/)
    expect(document.body.textContent).not.toMatch(/node scripts\//)
    expect(document.body.textContent).not.toContain('export-baru.js')
    expect(screen.getByTestId('import-code')).toHaveTextContent('CODE123')
  })
  it('uploads a bundle and shows preview counts and outcome labels', async () => {
    const user = userEvent.setup()
    const calls = await reachPreview(user, { ...codeRoute, 'POST /admin/imports/preview': previewBody })
    const file = new File(['{"v":1}'], 'kawalan-kelas.bundle', { type: 'application/octet-stream' })
    await user.upload(screen.getByLabelText('Fail .bundle'), file)
    await user.click(screen.getByRole('button', { name: 'Semak fail' }))
    const counts = await screen.findByTestId('preview-counts')
    expect(within(counts).getByText('Baharu').nextSibling).toHaveTextContent('2')
    for (const l of ['Baharu', 'Dipautkan', 'Digabungkan', 'Perlu semakan']) expect(within(counts).getByText(l)).toBeInTheDocument()
    expect(screen.getByText('Nama pengguna tidak sah')).toBeInTheDocument()
    expect(calls.find((c) => c.key === 'POST /admin/imports/preview').body).toEqual({ clientId: 'kawalan-kelas', code: 'CODE123', bundle: '{"v":1}' })
    await user.click(screen.getByRole('tab', { name: /Dipautkan/ }))
    expect(screen.queryByText('ahmad')).toBeNull()
    expect(screen.getByText('siti')).toBeInTheDocument()
  })

  it('confirm shows the summary with users whose 2FA app changed', async () => {
    const user = userEvent.setup()
    const calls = await reachPreview(user, {
      ...codeRoute,
      'POST /admin/imports/preview': previewBody,
      'POST /admin/imports/confirm': () =>
        json(201, {
          importId: 9,
          summary: {
            new: 2, linked: 1, merged: 1, leftover: 1,
            totpSourceChanged: [{ userId: 6, username: 'ali', name: 'Ali Hassan', keptFrom: 'laporan' }],
            passwordKeptFrom: [{ userId: 6, username: 'ali', keptFrom: 'laporan' }],
          },
        }),
    })
    await user.type(screen.getByLabelText('Atau tampal kandungan fail'), '{{"v":1}')
    await user.click(screen.getByRole('button', { name: 'Semak fail' }))
    await user.click(await screen.findByRole('button', { name: 'Sahkan import' }))
    const list = await screen.findByTestId('totp-changed')
    expect(within(list).getByText('Ali Hassan')).toBeInTheDocument()
    expect(within(list).getByText(/daripada Laporan Bulanan/)).toBeInTheDocument()
    expect(list).not.toHaveTextContent('daripada laporan')
    expect(screen.getByTestId('password-kept')).toHaveTextContent('daripada Laporan Bulanan')
    expect(screen.getByRole('link', { name: 'Selesaikan baki' })).toHaveAttribute('href', '/pentadbiran/import/baki')
    expect(calls.some((c) => c.key === 'POST /admin/imports/confirm')).toBe(true)
  })

  it('shows the server detail for bundle_wrong_app', async () => {
    const user = userEvent.setup()
    await reachPreview(user, {
      ...codeRoute,
      'POST /admin/imports/preview': () => json(400, { detail: 'Fail ini untuk aplikasi lain.', code: 'bundle_wrong_app' }),
    })
    await user.type(screen.getByLabelText('Atau tampal kandungan fail'), 'abc')
    await user.click(screen.getByRole('button', { name: 'Semak fail' }))
    expect(await screen.findByText('Fail ini untuk aplikasi lain.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sahkan import' })).toBeNull()
  })
})

describe('LeftoversPage', () => {
  const leftover = {
    id: 3, importId: 1, clientId: 'laporan', legacyUserId: 7, legacyUsername: 'ahmad', legacyName: 'Ahmad Z',
    legacyRole: 'guru', reason: 'name_mismatch', resolvedAt: null, resolvedBy: null, resolution: null,
  }

  it('Selesai tab shows app name, resolution, resolver and resolved user', async () => {
    const user = userEvent.setup()
    mockFetch({
      'GET /admin/import-leftovers': {
        items: [{
          ...leftover, appName: 'Laporan Bulanan', resolvedAt: '2026-12-21T03:00:00.000Z',
          resolvedBy: { id: 1, name: 'Admin Satu' }, resolution: 'created',
          resolvedUser: { id: 42, username: 'ahmad.z', name: 'Ahmad Zaki' },
        }],
      },
    })
    wrap(<LeftoversPage />)
    await user.click(await screen.findByRole('tab', { name: /Selesai/ }))
    const row = (await screen.findByText('ahmad')).closest('tr')
    expect(within(row).getByText('Laporan Bulanan')).toBeInTheDocument()
    expect(within(row).queryByText('laporan')).toBeNull()
    expect(within(row).getByText('Akaun dicipta')).toBeInTheDocument()
    expect(row).toHaveTextContent('Admin Satu')
    expect(row).toHaveTextContent('Ahmad Zaki (ahmad.z)')
  })

  it('Pautkan ke… searches users and posts { userId }', async () => {
    const user = userEvent.setup()
    const calls = mockFetch({
      'GET /admin/import-leftovers': { items: [leftover] },
      'GET /admin/users': { items: [{ id: 42, username: 'ahmad', name: 'Ahmad Zaki' }], total: 1 },
      'POST /admin/import-leftovers/3/link': { leftover: { ...leftover, resolvedAt: 'x' } },
    })
    wrap(<LeftoversPage />)
    expect(await screen.findByText('Nama berbeza')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pautkan ke…' }))
    await user.type(await screen.findByLabelText('Cari pengguna'), 'ahm')
    await user.click(await screen.findByRole('radio'))
    await user.click(screen.getByRole('button', { name: 'Pautkan' }))
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /admin/import-leftovers/3/link')).toBe(true))
    expect(calls.find((c) => c.key === 'POST /admin/import-leftovers/3/link').body).toEqual({ userId: 42 })
    expect(calls.some((c) => c.key.startsWith('GET /admin/users?q=ahm'))).toBe(true)
  })

  it('create requires a new username when the legacy one is invalid', async () => {
    const user = userEvent.setup()
    const calls = mockFetch({
      'GET /admin/import-leftovers': { items: [{ ...leftover, legacyUsername: 'Bad Name', reason: 'invalid_username' }] },
      'POST /admin/import-leftovers/3/create': { leftover, user: { id: 1 } },
    })
    wrap(<LeftoversPage />)
    await user.click(await screen.findByRole('button', { name: 'Cipta akaun baharu' }))
    const submit = await screen.findByRole('button', { name: 'Cipta akaun' })
    expect(submit).toBeDisabled()
    const input = screen.getByLabelText('Nama pengguna')
    await user.clear(input)
    await user.type(input, 'ahmad.z')
    await user.click(submit)
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /admin/import-leftovers/3/create')).toBe(true))
    expect(calls.find((c) => c.key === 'POST /admin/import-leftovers/3/create').body).toEqual({ username: 'ahmad.z' })
  })

  it('shows a 409 detail inline when ignoring a resolved leftover', async () => {
    const user = userEvent.setup()
    mockFetch({
      'GET /admin/import-leftovers': { items: [leftover] },
      'POST /admin/import-leftovers/3/ignore': () => json(409, { detail: 'Baki ini sudah diselesaikan.', code: 'leftover_resolved' }),
    })
    wrap(<LeftoversPage />)
    await user.click(await screen.findByRole('button', { name: 'Abaikan' }))
    const dlg = await screen.findByRole('alertdialog')
    await user.click(within(dlg).getByRole('button', { name: 'Abaikan' }))
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Baki ini sudah diselesaikan.')
  })
})
