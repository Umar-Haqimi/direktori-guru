// Test helpers: a URL-routed fetch mock and a render wrapper (not shipped; only tests import it).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'

// input-otp probes the pointer position on a timer; jsdom has no elementFromPoint.
document.elementFromPoint ??= () => null

export const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** routes: { 'METHOD /path': body | (req) => Response|body }. Records calls in `calls`. */
export function mockApi(routes) {
  const calls = []
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET'
    const path = String(url).replace(/^\/api/, '')
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ method, path, body })
    const handler = routes[`${method} ${path}`]
    if (handler === undefined) return json(404, { detail: `no mock for ${method} ${path}` })
    const out = typeof handler === 'function' ? handler({ body, calls }) : handler
    return out instanceof Response ? out : json(200, out)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

export function renderApp(ui, { route = '/' } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

export const ME_FULL = {
  stage: 'full',
  amr: ['pwd'],
  user: { id: 7, sub: 'u_1', username: 'ahmad.zaki', name: 'Ahmad Zaki bin Ali', mustChangePassword: false, totpEnabled: true, hasPasskey: false, requires2fa: false, showPasskeyNudge: false },
  admin: { directory: false, owner: false, apps: [] },
}
export const notAuthed = () => json(401, { detail: 'Sesi anda telah tamat. Sila log masuk semula.', code: 'not_authenticated' })
