// Malay formatting helpers shared by every page. Times are stored as UTC ISO strings and shown in
// Asia/Kuala_Lumpur with the ms-MY locale (SPEC §2.2 trap 17).
const TZ = 'Asia/Kuala_Lumpur'

export function initials(name = '') {
  const skip = new Set(['bin', 'binti', 'a/l', 'a/p', 'bt', 'b', 'al', 'ap'])
  const words = name.trim().split(/\s+/).filter((w) => w && !skip.has(w.toLowerCase().replace(/\.$/, '')))
  if (words.length === 0) return '?'
  const first = words[0][0] ?? ''
  const second = words.length > 1 ? words[1][0] : ''
  return (first + second).toUpperCase()
}

const dtf = (opts) => new Intl.DateTimeFormat('ms-MY', { timeZone: TZ, ...opts })

/** "14 Dis 2026, 3:05 PTG" style date-time. Null/empty → "—". */
export function formatDateTime(iso) {
  if (!iso) return '—'
  return dtf({ day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

/** "14 Dis 2026". */
export function formatDate(iso) {
  if (!iso) return '—'
  return dtf({ day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
}

/** "5 minit lalu" / "2 jam lalu" / "3 hari lalu"; falls back to formatDate after 30 days. */
export function formatAgo(iso, now = Date.now()) {
  if (!iso) return '—'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'baru sahaja'
  if (s < 3600) return `${Math.floor(s / 60)} minit lalu`
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} hari lalu`
  return formatDate(iso)
}
