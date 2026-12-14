// lib/names.js — name normalisation for username linking (SPEC trap 8). Pure. Body owned by the lib-domain task.
import { todo } from './_stub.js'

/** Lower-case, collapse whitespace, fold bin/binti/b./bt./bte → canonical tokens. Word order is kept. */
export const normaliseName = todo('normaliseName') // (name) => string
/** normaliseName(a) === normaliseName(b) and both non-empty (tests/vectors/names.json). */
export const namesMatch = todo('namesMatch') // (a, b) => boolean
