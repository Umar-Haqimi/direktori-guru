// lib/secrets.js — small crypto helpers (node:crypto only). Port of Kawalan Kelas lib/secrets.js.
// INTERFACE FROZEN.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** AES-256-GCM. @returns {string} `v1.<iv>.<tag>.<ct>` base64url (12-byte IV, 16-byte tag, no AAD) */
export function encrypt(plaintext, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}

/** Inverse of encrypt; throws on a bad version, format or tag. */
export function decrypt(payload, key) {
  const [v, iv, tag, ct, extra] = String(payload).split('.')
  if (v !== 'v1' || !iv || !tag || ct === undefined || extra !== undefined) throw new Error('Unrecognised ciphertext')
  const ivBuf = Buffer.from(iv, 'base64url')
  const tagBuf = Buffer.from(tag, 'base64url')
  if (ivBuf.length !== 12 || tagBuf.length !== 16) throw new Error('Unrecognised ciphertext')
  const decipher = createDecipheriv('aes-256-gcm', key, ivBuf)
  decipher.setAuthTag(tagBuf)
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8')
}

/** Random token, base64url. */
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

export const sha256Hex = (s) => createHash('sha256').update(s).digest('hex')

export const hmacHex = (key, s) => createHmac('sha256', key).update(s).digest('hex')

/** Constant-time compare of two hex strings (false on length mismatch). */
export function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'hex')
  const y = Buffer.from(String(b), 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

// Unambiguous alphabet: no 0/O, 1/l/I.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/** Unbiased random string (rejection sampling) from the unambiguous alphabet. */
export function randomString(length, alphabet = ALPHABET) {
  const limit = 256 - (256 % alphabet.length)
  let out = ''
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length]
    }
  }
  return out
}

/** Backup code `xxxx-xxxx` from `abcdefghjkmnpqrstuvwxyz23456789`. */
export const newBackupCode = () => `${randomString(4, CODE_ALPHABET)}-${randomString(4, CODE_ALPHABET)}`

/** Lower-case, strip spaces/dashes, re-insert the dash → canonical form for hashing. */
export function normaliseBackupCode(input) {
  const raw = String(input).toLowerCase().replace(/[^a-z0-9]/g, '')
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw
}

/** `'u_' + base64url(12 random bytes)` (SPEC §2.1). */
export const newSub = () => `u_${randomBytes(12).toString('base64url')}`

/** 32 random bytes, base64url (users.webauthn_user_handle). */
export const newUserHandle = () => randomBytes(32).toString('base64url')
