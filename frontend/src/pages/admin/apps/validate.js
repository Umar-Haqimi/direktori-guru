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

// Same rejects as routes/admin/apps.js isValidRedirectUri: control characters, whitespace, backslash.
const BAD_CHARS_RE = /[\x00-\x1f\x7f\s\\]/

/** The directory's own origin: the SPA is served by the directory, so the page's origin is the issuer's (null when unknown). */
const directoryOrigin = () => (typeof window !== 'undefined' ? (window.location?.origin ?? null) : null)

/** Returns an error sentence for one redirect-style URI, or null when it is acceptable. */
export function uriError(uri, dev) {
  if (uri.length > 2000) return copy.errors.uriHttps(uri) // the server's cap
  if (uri.includes('*')) return copy.errors.uriWildcard(uri)
  if (uri.includes('#')) return copy.errors.uriFragment(uri)
  if (BAD_CHARS_RE.test(uri) || uri.includes(':///')) return copy.errors.uriHttps(uri)
  const authority = uri.replace(/^[^:]*:\/\//, '').split(/[/?]/, 1)[0]
  if (authority.includes('@')) return copy.errors.uriHttps(uri) // userinfo, even an empty one
  try {
    if (new URL(uri).origin === directoryOrigin()) return copy.errors.uriHttps(uri) // never the directory's own origin (in production the SPA origin equals the issuer)
  } catch {
    return copy.errors.uriHttps(uri)
  }
  if (uri.startsWith('https://') && uri.length > 'https://'.length) return null
  if (LOCAL_RE.test(uri)) return dev ? null : copy.errors.uriLocal(uri)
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
