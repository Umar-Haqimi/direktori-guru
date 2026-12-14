// lib/bundle.js — import bundle encrypt/decrypt + schema (docs/IMPORT_FORMAT.md). Pure (node:crypto + zod).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { z } from 'zod'

export const BUNDLE_FORMAT = 'direktori-import/1'
/** Thrown with .code 'bundle_corrupt' | 'bundle_wrong_app'. */
export class BundleError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'BundleError'
    this.code = code
  }
}

const BundleUser = z.object({
  legacy_id: z.number().int().positive(),
  username: z.string(),
  name: z.string(),
  role: z.string(),
  disabled: z.boolean(),
  password_hash: z.string(),
  password_changed_at: z.string(),
  must_change_password: z.boolean(),
  totp_secret: z.string().regex(/^[A-Z2-7]+=*$/i).nullable(),
  totp_last_step: z.number().int().nullable(),
})

/** Zod schema of the plaintext (docs/IMPORT_FORMAT.md §2). */
export const BundlePlaintext = z.object({
  format: z.literal(BUNDLE_FORMAT),
  app: z.string().min(1),
  exported_at: z.string(),
  users: z.array(BundleUser),
})

const INFO = Buffer.from(BUNDLE_FORMAT, 'utf8')
const B64URL = /^[A-Za-z0-9_-]*$/

const b64 = (buf) => Buffer.from(buf).toString('base64url')

function deriveKey(code, salt) {
  if (typeof code !== 'string' || !B64URL.test(code)) throw new BundleError('bundle_corrupt')
  const ikm = Buffer.from(code, 'base64url')
  return Buffer.from(hkdfSync('sha256', ikm, salt, INFO, 32))
}

/** @returns {string} file text `{ v:1, salt, iv, tag, data }`. `opts.salt`/`opts.iv` (Buffers) only for tests. */
export function encryptBundle(plaintext, code, opts = {}) {
  const salt = opts.salt ?? randomBytes(16)
  const iv = opts.iv ?? randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deriveKey(code, salt), iv)
  const ct = Buffer.concat([cipher.update(JSON.stringify(plaintext), 'utf8'), cipher.final()])
  return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(ct) })
}

function parseFile(fileText) {
  let o
  try {
    o = JSON.parse(fileText)
  } catch {
    throw new BundleError('bundle_corrupt')
  }
  if (!o || typeof o !== 'object' || o.v !== 1) throw new BundleError('bundle_corrupt')
  const field = (name, len) => {
    const s = o[name]
    if (typeof s !== 'string' || !B64URL.test(s) || s.length % 4 === 1) throw new BundleError('bundle_corrupt')
    const buf = Buffer.from(s, 'base64url')
    if ((len != null && buf.length !== len) || (len == null && buf.length === 0)) throw new BundleError('bundle_corrupt')
    return buf
  }
  return { salt: field('salt', 16), iv: field('iv', 12), tag: field('tag', 16), data: field('data') }
}

/** Steps 1, 3, 4, 5 of IMPORT_FORMAT §4 (code validity/rate limit are the route's job). Throws BundleError. */
export function decryptBundle(fileText, code, { expectedApp } = {}) {
  const { salt, iv, tag, data } = parseFile(fileText)
  let plain
  try {
    const d = createDecipheriv('aes-256-gcm', deriveKey(code, salt), iv)
    d.setAuthTag(tag)
    plain = Buffer.concat([d.update(data), d.final()]).toString('utf8')
  } catch {
    throw new BundleError('bundle_corrupt')
  }
  let parsed
  try {
    parsed = BundlePlaintext.safeParse(JSON.parse(plain))
  } catch {
    throw new BundleError('bundle_corrupt')
  }
  if (!parsed.success) throw new BundleError('bundle_corrupt')
  if (parsed.data.app !== expectedApp) throw new BundleError('bundle_wrong_app')
  return parsed.data
}
