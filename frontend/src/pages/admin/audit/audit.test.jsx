import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fireEvent } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { mockFetch, renderAt } from '../apps/test-utils'
import { AuditPage, detailText } from './AuditPage'

const row = { id: 1, at: '2026-12-14T07:05:00Z', actorId: 1, actorName: 'Admin', action: 'role.granted', targetType: 'user', targetId: 4, app: { clientId: 'kawalan', name: 'Kawalan Kelas' }, ip: '10.0.0.1', detail: { role: 'guru' } }

function setup(path = '/') {
  const calls = mockFetch((method, url) => {
    if (url === '/api/admin/apps') return [200, { items: [{ id: 2, clientId: 'kawalan', name: 'Kawalan Kelas', roles: [] }] }]
    if (url.startsWith('/api/admin/audit')) return [200, { items: [row], total: 120, page: 1, pageSize: 50 }]
  })
  renderAt(path, '/', <AuditPage />)
  return calls
}
const lastAudit = (calls) => new URL([...calls].reverse().find((c) => c.url.startsWith('/api/admin/audit')).url, 'http://x').searchParams

describe('audit', () => {
  it('renders rows with Malay action labels', async () => {
    setup()
    expect(await screen.findByText('10.0.0.1')).toBeInTheDocument()
    expect(screen.getAllByText('Peranan diberi').length).toBeGreaterThan(1)
    expect(screen.getByText('role: guru')).toBeInTheDocument()
    expect(screen.getByText('Halaman 1 daripada 3')).toBeInTheDocument()
  })

  it('filters update the request query string', async () => {
    const user = userEvent.setup()
    const calls = setup()
    await screen.findByText('10.0.0.1')
    await screen.findByRole('option', { name: 'Kawalan Kelas' })
    await user.selectOptions(screen.getByLabelText('Aplikasi'), 'kawalan')
    await waitFor(() => expect(lastAudit(calls).get('app')).toBe('kawalan'))
    await user.selectOptions(screen.getByLabelText('Tindakan'), 'login.failed')
    await waitFor(() => expect(lastAudit(calls).get('action')).toBe('login.failed'))
    fireEvent.change(screen.getByLabelText('Dari tarikh'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('Hingga tarikh'), { target: { value: '2026-12-14' } })
    await waitFor(() => {
      const p = lastAudit(calls)
      expect(p.get('from')).toBe('2026-12-01')
      expect(p.get('to')).toBe('2026-12-14')
      expect(p.get('app')).toBe('kawalan')
    })
  })

  it('reads filters from the URL and pages forward', async () => {
    const user = userEvent.setup()
    const calls = setup('/?user=4&un=Aminah&page=1')
    expect(await screen.findByText('10.0.0.1')).toBeInTheDocument()
    expect(screen.getByText('Aminah')).toBeInTheDocument()
    expect(lastAudit(calls).get('user')).toBe('4')
    await user.click(screen.getByRole('button', { name: 'Seterusnya' }))
    await waitFor(() => expect(lastAudit(calls).get('page')).toBe('2'))
  })

  it('detailText summarises objects', () => {
    expect(detailText({ a: 1, b: { c: 2 } })).toBe('a: 1, b: {"c":2}')
    expect(detailText(null)).toBe('')
  })
})
