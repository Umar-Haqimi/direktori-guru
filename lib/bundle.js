// lib/bundle.js — import bundle encrypt/decrypt + schema (docs/IMPORT_FORMAT.md). Pure (node:crypto + zod).
// Body owned by the lib-domain task.
import { todo } from './_stub.js'

export const BUNDLE_FORMAT = 'direktori-import/1'
/** Thrown with .code 'bundle_corrupt' | 'bundle_wrong_app'. */
export class BundleError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'BundleError'
    this.code = code
  }
}
/** Zod schema of the plaintext (docs/IMPORT_FORMAT.md §2). */
export const BundlePlaintext = null // replaced by the owning task with a z.object(...)
/** @returns {string} file text `{ v:1, salt, iv, tag, data }`. `opts.salt`/`opts.iv` (Buffers) only for tests. */
export const encryptBundle = todo('encryptBundle') // (plaintext: object, code: string, opts?)
/** Steps 1, 3, 4, 5 of IMPORT_FORMAT §4 (code validity/rate limit are the route's job). Throws BundleError. */
export const decryptBundle = todo('decryptBundle') // (fileText: string, code: string, { expectedApp }) => object
