import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LogoutPage } from './LogoutPage'
import { mockApi, renderApp } from './test-helpers'

describe('LogoutPage', () => {
  it('signs out of the directory and offers to sign in again', async () => {
    const { calls } = mockApi({ 'POST /auth/logout': { ok: true } })
    renderApp(<LogoutPage />)
    expect(await screen.findByRole('heading', { name: 'Anda telah log keluar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log masuk semula' })).toHaveAttribute('href', '/log-masuk')
    expect(calls.filter((c) => c.path === '/auth/logout')).toHaveLength(1)
  })
})
