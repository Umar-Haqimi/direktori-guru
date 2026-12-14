import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ME_FULL, json, mockApi, renderApp } from '@/pages/auth/test-helpers'
import { SecurityPage } from './SecurityPage'

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
}))

const security = (over = {}) => ({
  passwordChangedAt: '2026-12-01T00:00:00Z',
  totpEnabled: true,
  backupCodesRemaining: 7,
  requires2fa: true,
  canDisableTotp: false,
  passkeys: [{ id: 3, deviceName: 'Telefon Ali', createdAt: '2026-11-01T00:00:00Z', lastUsedAt: null }],
  ...over,
})
const devices = {
  items: [
    { id: 'a', current: true, deviceName: 'Chrome di Windows', userAgent: '', ip: '1.2.3.4', createdAt: '2026-12-14T00:00:00Z', lastSeenAt: '2026-12-14T01:00:00Z' },
    { id: 'b', current: false, deviceName: 'Safari di iPhone', userAgent: '', ip: '5.6.7.8', createdAt: '2026-12-10T00:00:00Z', lastSeenAt: '2026-12-11T01:00:00Z' },
  ],
}

describe('SecurityPage', () => {
  it('shows the server detail when disabling TOTP is refused (409)', async () => {
    const user = userEvent.setup()
    const detail = 'Peranan anda memerlukan pengesahan dua langkah. Tambah kunci laluan dahulu sebelum mematikan pengesah.'
    mockApi({
      'GET /auth/me': ME_FULL,
      'GET /me/security': security(),
      'GET /me/sessions': devices,
      'POST /me/totp/disable': json(409, { detail, code: 'totp_required_by_role' }),
    })
    renderApp(<SecurityPage />)
    await user.click(await screen.findByRole('button', { name: 'Matikan pengesah' }))
    await user.type(screen.getByLabelText('Kata laluan', { selector: 'input' }), 'rahsia-123')
    await user.click(screen.getByRole('button', { name: 'Matikan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  it('lists passkeys and devices, marks the current device, ends another session', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': ME_FULL,
      'GET /me/security': security(),
      'GET /me/sessions': devices,
      'DELETE /me/sessions/b': { ok: true },
    })
    renderApp(<SecurityPage />)
    expect(await screen.findByText('Telefon Ali')).toBeInTheDocument()
    expect(await screen.findByText('Peranti ini')).toBeInTheDocument()
    expect(screen.getByText('7 kod sandaran berbaki')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tamatkan sesi: Safari di iPhone' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/me/sessions/b')).toBe(true))
  })

  it('shows the 409 detail when removing the last passkey is refused', async () => {
    const user = userEvent.setup()
    const detail = 'Peranan anda memerlukan pengesahan dua langkah. Tambah kunci laluan dahulu sebelum mematikan pengesah.'
    mockApi({
      'GET /auth/me': ME_FULL,
      'GET /me/security': security({ totpEnabled: false }),
      'GET /me/sessions': devices,
      'DELETE /me/passkeys/3': json(409, { detail, code: 'totp_required_by_role' }),
    })
    renderApp(<SecurityPage />)
    await user.click(await screen.findByRole('button', { name: 'Buang: Telefon Ali' }))
    await user.click(await screen.findByRole('button', { name: 'Buang' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  it('changes the password with client-side checks first', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': ME_FULL,
      'GET /me/security': security(),
      'GET /me/sessions': devices,
      'POST /me/password': { ok: true },
    })
    renderApp(<SecurityPage />)
    await user.click(await screen.findByRole('button', { name: 'Tukar kata laluan' }))
    await user.type(screen.getByLabelText('Kata laluan semasa'), 'lama-12345')
    await user.type(screen.getByLabelText('Kata laluan baharu'), 'pendek')
    await user.type(screen.getByLabelText('Sahkan kata laluan baharu'), 'pendek')
    await user.click(screen.getByRole('button', { name: 'Simpan kata laluan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('sekurang-kurangnya 8 aksara')
    expect(calls.some((c) => c.path === '/me/password')).toBe(false)
  })
})
