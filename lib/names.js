// lib/names.js — name normalisation for username linking (SPEC trap 8). Pure.

const BIN = new Set(['b', 'bin', 'bn'])
const BINTI = new Set(['bt', 'bte', 'binti', 'bint'])

/** Lower-case, collapse whitespace, fold bin/binti/b./bt./bte → canonical tokens. Word order is kept. */
export function normaliseName(name) {
  if (typeof name !== 'string') return ''
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.,]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (BIN.has(t) ? 'bin' : BINTI.has(t) ? 'binti' : t))
    .join(' ')
}

/** normaliseName(a) === normaliseName(b) and both non-empty (tests/vectors/names.json). */
export function namesMatch(a, b) {
  const x = normaliseName(a)
  return x !== '' && x === normaliseName(b)
}
