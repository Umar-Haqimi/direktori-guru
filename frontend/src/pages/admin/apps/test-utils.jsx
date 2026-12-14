import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { vi } from 'vitest'

export const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: () => Promise.resolve(body) })

/** routes: (method, url, body) => [status, body] | undefined. Records every call in `calls`. */
export function mockFetch(routes) {
  const calls = []
  const fn = vi.fn((url, init = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })
    const hit = routes(method, url, body)
    return json(...(hit ?? [404, { detail: 'Tidak dijumpai.' }]))
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

export function renderAt(path, pattern, element) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={pattern} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...utils, client }
}
