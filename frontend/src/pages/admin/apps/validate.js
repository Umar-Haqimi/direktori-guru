// Client-side mirror of SPEC trap 12 / docs/API.md §6.3. Helpful early feedback only: the server decides.
import { apps as copy } from '@/copy/adminRest'

export const CLIENT_ID_RE = /^[a-z0-9-]{3,40}$/
const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?(\/|$)/

export function splitLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** Returns an error sentence for one redirect-style URI, or null when it is acceptable. */
export function uriError(uri, dev) {
  if (uri.includes('*')) return copy.errors.uriWildcard(uri)
  if (uri.includes('#')) return copy.errors.uriFragment(uri)
  if (uri.startsWith('https://') && uri.length > 'https://'.length && !/\s/.test(uri)) return null
  if (LOCAL_RE.test(uri) && !/\s/.test(uri)) return dev ? null : copy.errors.uriLocal(uri)
  return copy.errors.uriHttps(uri)
}

/** values: { name, clientId, homeUrl, redirectUris (text), postLogoutRedirectUris (text), icon, dev }. */
export function validateApp(values, { requireClientId }) {
  const errors = {}
  if (!values.name.trim()) errors.name = copy.errors.name
  if (requireClientId && !CLIENT_ID_RE.test(values.clientId)) errors.clientId = copy.errors.clientId
  const home = values.homeUrl.trim()
  if (!home || uriError(home, values.dev)) errors.homeUrl = copy.errors.homeUrl
  const redirects = splitLines(values.redirectUris)
  if (redirects.length === 0) errors.redirectUris = copy.errors.redirectEmpty
  else {
    const bad = redirects.map((u) => uriError(u, values.dev)).find(Boolean)
    if (bad) errors.redirectUris = bad
  }
  const bad = splitLines(values.postLogoutRedirectUris).map((u) => uriError(u, values.dev)).find(Boolean)
  if (bad) errors.postLogoutRedirectUris = bad
  return errors
}
