// api(): JSON in/out, same-origin cookies, { detail, code } errors (docs/API.md §0). FROZEN CONTRACT.
// A 401 not_authenticated anywhere (except the /auth/me probe) hands control to the handler App registers.
import { app as copy } from '@/copy/common'

export class ApiError extends Error {
  constructor(status, message, data = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = data?.code ?? null
    this.data = data
  }
}

let onSessionExpired = null
export function setSessionExpiredHandler(fn) {
  onSessionExpired = fn
}

function messageFrom(status, body) {
  const detail = body?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length) return detail[0]?.message ?? copy.genericError
  if (status === 403) return copy.forbidden
  return copy.genericError
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const init = { method, credentials: 'same-origin', signal, headers: { Accept: 'application/json' } }
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(`/api${path}`, init)
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError(0, copy.network)
  }
  const isJson = res.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await res.json().catch(() => null) : null
  if (!res.ok) {
    const error = new ApiError(res.status, messageFrom(res.status, data), data)
    if (res.status === 401 && error.code === 'not_authenticated' && path !== '/auth/me') onSessionExpired?.()
    throw error
  }
  return data
}

export function qs(params) {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

/** Only same-origin relative paths starting with a single "/" (SPEC trap 13). */
export function safeNext(next, fallback = '/') {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback
  return next
}
