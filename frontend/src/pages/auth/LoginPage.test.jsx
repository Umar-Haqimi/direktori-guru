import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hardNavigate } from '@/api/auth'
import { LoginPage } from './LoginPage'
import { NoAccessPage } from './NoAccessPage'
import { json, mockApi, notAuthed, renderApp } from './test-helpers'

vi.mock('@/api/auth', async (orig) => ({ ...(await orig()), hardNavigate: vi.fn() }))
const webauthn = vi.hoisted(() => ({ supported: true, start: vi.fn() }))
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => webauthn.supported,
  startAuthentication: (...a) => webauthn.start(...a),
  startRegistration: vi.fn(),
}))

const details = (over = {}) => ({
  uid: 'abc',
  client: { clientId: 'kawalan-kelas', name: 'Kawalan Kelas' },
  session: 'none',
  canFinish: false,
  noAccess: false,
  user: null,
  ...over,
})

function page(route) {
  return renderApp(
    <Routes>
      <Route path="/log-masuk" element={<LoginPage />} />
      <Route path="/tiada-akses" element={<NoAccessPage />} />
      <Route path="/" element={<p>Laman utama sementara</p>} />
      <Route path="/keselamatan" element={<p>Halaman keselamatan</p>} />
    </Routes>,
    { route },
  )
}

async function fillPassword(user) {
  await user.type(await screen.findByLabelText('Nama pengguna'), 'ahmad.zaki')
  await user.type(screen.getByLabelText('Kata laluan'), 'rahsia-123')
  await user.click(screen.getByRole('button', { name: 'Log masuk' }))
}

beforeEach(() => {
  webauthn.supported = true
  webauthn.start.mockReset()
  hardNavigate.mockReset()
})

describe('LoginPage', () => {
  it('password -> TOTP -> finish redirects to redirectTo for a ?uid flow', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': notAuthed,
      'GET /interaction/abc/details': details(),
      'POST /auth/password': { stage: 'password_ok' },
      'POST /auth/totp': { stage: 'full' },
      'POST /interaction/abc/finish': { redirectTo: 'https://dir.example/oidc/auth/abc' },
    })
    page('/log-masuk?uid=abc')
    expect(await screen.findByRole('heading', { name: 'Log masuk ke akaun sekolah' })).toBeInTheDocument()
    expect(screen.getByText('untuk Kawalan Kelas')).toBeInTheDocument()
    await fillPassword(user)
    expect(await screen.findByRole('heading', { name: 'Masukkan kod pengesah' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Kod pengesah'), '123456')
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith('https://dir.example/oidc/auth/abc'))
    expect(calls.find((c) => c.path === '/auth/password').body).toEqual({ username: 'ahmad.zaki', password: 'rahsia-123' })
    expect(calls.find((c) => c.path === '/auth/totp').body).toEqual({ code: '123456' })
  })

  it('SSO: a full session finishes immediately without showing the form', async () => {
    mockApi({
      'GET /auth/me': { stage: 'full', amr: ['pwd'], user: { name: 'A', username: 'a' }, admin: {} },
      'GET /interaction/abc/details': details({ session: 'full', canFinish: true }),
      'POST /interaction/abc/finish': { redirectTo: 'https://dir.example/oidc/auth/abc' },
    })
    page('/log-masuk?uid=abc')
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith('https://dir.example/oidc/auth/abc'))
    expect(screen.queryByLabelText('Nama pengguna')).not.toBeInTheDocument()
  })

  it('goes to Tiada akses when the user has no role in the app', async () => {
    mockApi({
      'GET /auth/me': { stage: 'full', amr: ['pwd'], user: { name: 'A', username: 'a' }, admin: {} },
      'GET /interaction/abc/details': details({ session: 'full', noAccess: true }),
    })
    page('/log-masuk?uid=abc')
    expect(await screen.findByText('Akaun anda belum diberi akses ke Kawalan Kelas. Minta pentadbir aplikasi itu.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Kembali ke laman utama' })).toHaveAttribute('href', '/')
    expect(hardNavigate).not.toHaveBeenCalled()
  })

  it('403 no_access on finish after sign-in goes to Tiada akses', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /auth/me': notAuthed,
      'GET /interaction/abc/details': details(),
      'POST /auth/password': { stage: 'full' },
      'POST /interaction/abc/finish': json(403, { detail: 'Anda tiada akses ke aplikasi ini.', code: 'no_access' }),
    })
    page('/log-masuk?uid=abc')
    await fillPassword(user)
    expect(await screen.findByText(/Akaun anda belum diberi akses ke Kawalan Kelas/)).toBeInTheDocument()
  })

  it('no_access on finish aborts the interaction once and offers the way back to the app', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': notAuthed,
      'GET /interaction/abc/details': details(),
      'POST /auth/password': { stage: 'full' },
      'POST /interaction/abc/finish': json(403, { detail: 'x', code: 'no_access' }),
      'POST /interaction/abc/abort': { redirectTo: 'https://kelas.example.my/cb?error=access_denied' },
    })
    page('/log-masuk?uid=abc')
    await fillPassword(user)
    const back = await screen.findByRole('link', { name: /Kembali ke Kawalan Kelas/ })
    expect(back).toHaveAttribute('href', 'https://kelas.example.my/cb?error=access_denied')
    expect(calls.filter((c) => c.path === '/interaction/abc/abort')).toHaveLength(1)
  })

  it('NoAccessPage without a uid does not call abort', async () => {
    const { calls } = mockApi({})
    page('/tiada-akses?app=Laporan')
    expect(await screen.findByText(/Laporan/)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('403 wrong_stage on finish refetches me and shows the step that is due', async () => {
    const user = userEvent.setup()
    let meCalls = 0
    mockApi({
      'GET /auth/me': () => (++meCalls === 1 ? notAuthed() : { stage: 'password_ok', amr: ['pwd'] }),
      'GET /interaction/abc/details': details(),
      'POST /auth/password': { stage: 'full' },
      'POST /interaction/abc/finish': json(403, { detail: 'Langkah belum selesai.', code: 'wrong_stage' }),
    })
    page('/log-masuk?uid=abc')
    await fillPassword(user)
    await waitFor(() => expect(meCalls).toBeGreaterThan(1))
    expect(await screen.findByText('Masukkan kod pengesah')).toBeInTheDocument()
    expect(screen.queryByText('Langkah belum selesai.')).not.toBeInTheDocument()
  })

  it('without uid, goes to the safe next path (and ignores an open redirect)', async () => {
    const user = userEvent.setup()
    mockApi({ 'GET /auth/me': notAuthed, 'POST /auth/password': { stage: 'full' } })
    page('/log-masuk?next=/keselamatan')
    await fillPassword(user)
    expect(await screen.findByText('Halaman keselamatan')).toBeInTheDocument()
  })

  it('rejects an unsafe next', async () => {
    const user = userEvent.setup()
    mockApi({ 'GET /auth/me': notAuthed, 'POST /auth/password': { stage: 'full' } })
    page('/log-masuk?next=//evil.example')
    await fillPassword(user)
    expect(await screen.findByText('Laman utama sementara')).toBeInTheDocument()
  })

  it('shows the server detail on wrong credentials', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /auth/me': notAuthed,
      'POST /auth/password': json(401, { detail: 'Nama pengguna atau kata laluan salah.', code: 'bad_credentials' }),
    })
    page('/log-masuk')
    await fillPassword(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Nama pengguna atau kata laluan salah.')
  })

  it('a cancelled passkey prompt shows the cancel message', async () => {
    const user = userEvent.setup()
    webauthn.start.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    mockApi({ 'GET /auth/me': notAuthed, 'POST /auth/options/passkey': { options: { challenge: 'c' } } })
    page('/log-masuk')
    await user.click(await screen.findByRole('button', { name: 'Log masuk dengan kunci laluan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Log masuk dengan kunci laluan dibatalkan.')
    expect(webauthn.start).toHaveBeenCalledWith({ optionsJSON: { challenge: 'c' } })
  })

  it('hides the passkey button where WebAuthn is unsupported', async () => {
    webauthn.supported = false
    mockApi({ 'GET /auth/me': notAuthed })
    page('/log-masuk')
    expect(await screen.findByText('Pelayar ini tidak menyokong kunci laluan. Log masuk dengan kata laluan.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Log masuk dengan kunci laluan' })).not.toBeInTheDocument()
  })

  it('a temporary password forces the change-password step, then continues', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': notAuthed,
      'POST /auth/password': { stage: 'needs_password_change' },
      'POST /auth/password-change': { stage: 'full' },
    })
    page('/log-masuk')
    await fillPassword(user)
    expect(await screen.findByRole('heading', { name: 'Pilih kata laluan anda sendiri' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Kata laluan baharu'), 'kata-baharu-1')
    await user.type(screen.getByLabelText('Sahkan kata laluan baharu'), 'kata-baharu-1')
    await user.click(screen.getByRole('button', { name: 'Simpan kata laluan' }))
    expect(await screen.findByText('Laman utama sementara')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/auth/password-change').body).toEqual({ newPassword: 'kata-baharu-1' })
  })

  it('forced TOTP setup shows the backup codes once, then "Teruskan" continues', async () => {
    const user = userEvent.setup()
    mockApi({
      'GET /auth/me': notAuthed,
      'POST /auth/password': { stage: 'needs_totp_setup' },
      'POST /auth/totp-setup/start': { secret: 'ABCD EFGH', uri: 'otpauth://x', qr: 'data:image/png;base64,AAAA' },
      'POST /auth/totp-setup/finish': { stage: 'full', backupCodes: ['aaaa-bbbb', 'cccc-dddd'] },
    })
    page('/log-masuk')
    await fillPassword(user)
    expect(await screen.findByAltText('Kod QR untuk aplikasi pengesah')).toBeInTheDocument()
    expect(screen.getByText('ABCD EFGH')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Masukkan kod 6 digit yang dipaparkan'), '654321')
    expect(await screen.findByText('aaaa-bbbb')).toBeInTheDocument()
    expect(screen.queryByText('Laman utama sementara')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Teruskan' }))
    expect(await screen.findByText('Laman utama sementara')).toBeInTheDocument()
  })

  it('accepts a backup code instead of a TOTP code', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': notAuthed,
      'POST /auth/password': { stage: 'password_ok' },
      'POST /auth/backup-code': { stage: 'full' },
    })
    page('/log-masuk')
    await fillPassword(user)
    await user.click(await screen.findByRole('button', { name: 'Guna kod sandaran' }))
    await user.type(screen.getByLabelText('Kod sandaran'), 'aaaa-bbbb')
    await user.click(screen.getByRole('button', { name: 'Sahkan' }))
    expect(await screen.findByText('Laman utama sementara')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/auth/backup-code').body).toEqual({ code: 'aaaa-bbbb' })
  })
})
