import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ME_FULL, mockApi, renderApp } from '@/pages/auth/test-helpers'
import { HomePage } from './HomePage'

const tile = (o) => ({ clientId: 'kawalan-kelas', name: 'Kawalan Kelas', homeUrl: 'https://kk.example/', icon: 'calendar-check', role: { key: 'guru', label: 'Guru' }, ...o })

describe('HomePage', () => {
  it('renders the greeting and app tiles linking to homeUrl', async () => {
    mockApi({
      'GET /auth/me': ME_FULL,
      'GET /launcher': { apps: [tile(), tile({ clientId: 'laporan', name: 'Laporan', homeUrl: 'https://lp.example/', icon: 'nope-unknown', role: { key: 'p', label: 'Pentadbir' } })], showPasskeyNudge: false },
    })
    renderApp(<HomePage />)
    expect(await screen.findByRole('heading', { name: 'Selamat datang, Ahmad Zaki bin Ali' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Buka Kawalan Kelas' })).toHaveAttribute('href', 'https://kk.example/')
    expect(screen.getByRole('link', { name: 'Buka Laporan' })).toHaveAttribute('href', 'https://lp.example/')
    expect(screen.getByText('Pentadbir')).toBeInTheDocument()
    expect(screen.queryByText(/Kunci laluan lama/)).not.toBeInTheDocument()
  })

  it('shows the empty state', async () => {
    mockApi({ 'GET /auth/me': ME_FULL, 'GET /launcher': { apps: [], showPasskeyNudge: false } })
    renderApp(<HomePage />)
    expect(await screen.findByText('Belum ada aplikasi untuk anda')).toBeInTheDocument()
  })

  it('shows the passkey nudge and dismisses it', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /auth/me': ME_FULL,
      'GET /launcher': { apps: [tile()], showPasskeyNudge: true },
      'POST /me/passkey-nudge/dismiss': { ok: true },
    })
    renderApp(<HomePage />)
    expect(await screen.findByText(/Kunci laluan lama untuk Laporan dan Kawalan Kelas tidak lagi digunakan/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tambah kunci laluan' })).toHaveAttribute('href', '/keselamatan')
    await user.click(screen.getByRole('button', { name: 'Tutup pemberitahuan' }))
    await waitFor(() => expect(screen.queryByText(/Kunci laluan lama/)).not.toBeInTheDocument())
    expect(calls.some((c) => c.method === 'POST' && c.path === '/me/passkey-nudge/dismiss')).toBe(true)
  })
})
