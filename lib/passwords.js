// lib/passwords.js — argon2id PHC hashing (node:crypto). Port of Kawalan Kelas lib/passwords.js.
// INTERFACE FROZEN (names + signatures). SPEC §2.1, trap 10.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'
import { randomString } from './secrets.js'

/** Directory defaults for new hashes: { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 } (D-SEC-1). */
export const DEFAULT_PARAMS = Object.freeze({ memory: 65536, passes: 3, parallelism: 1, tagLength: 32 })

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 200

const argon2Async = (params) =>
  new Promise((resolve, reject) => argon2('argon2id', params, (err, key) => (err ? reject(err) : resolve(key))))

const b64 = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '')

/** @returns {Promise<string>} `$argon2id$v=19$m=…,t=…,p=…$<b64 salt>$<b64 hash>` (standard base64, unpadded) */
export async function hashPassword(password, params = DEFAULT_PARAMS) {
  const nonce = randomBytes(16)
  const { memory, passes, parallelism, tagLength } = { ...DEFAULT_PARAMS, ...params }
  const key = await argon2Async({ message: String(password), nonce, memory, passes, parallelism, tagLength })
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(nonce)}$${b64(key)}`
}

/** Parse a PHC string (standard or url-safe base64, padded or not). @returns {{memory,passes,parallelism,nonce:Buffer,hash:Buffer,tagLength}|null} */
export function parsePhc(phc) {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/_-]+={0,2})\$([A-Za-z0-9+/_-]+={0,2})$/.exec(String(phc))
  if (!m) return null
  const nonce = Buffer.from(m[4], 'base64url') // base64url decoding also accepts '+', '/' and padding
  const hash = Buffer.from(m[5], 'base64url')
  const memory = Number(m[1])
  const passes = Number(m[2])
  const parallelism = Number(m[3])
  if (!nonce.length || !hash.length || !memory || !passes || !parallelism) return null
  return { memory, passes, parallelism, nonce, hash, tagLength: hash.length }
}

/** Verify with the PHC's OWN parameters; never throws. @returns {Promise<boolean>} */
export async function verifyPassword(password, phc) {
  try {
    const p = parsePhc(phc)
    if (!p) return false
    const key = await argon2Async({
      message: String(password),
      nonce: p.nonce,
      memory: p.memory,
      passes: p.passes,
      parallelism: p.parallelism,
      tagLength: p.tagLength,
    })
    return key.length === p.hash.length && timingSafeEqual(key, p.hash)
  } catch {
    return false
  }
}

/** True when the PHC parameters differ from DEFAULT_PARAMS (rehash after a successful sign-in). */
export function needsRehash(phc) {
  const p = parsePhc(phc)
  return (
    !p ||
    p.memory !== DEFAULT_PARAMS.memory ||
    p.passes !== DEFAULT_PARAMS.passes ||
    p.parallelism !== DEFAULT_PARAMS.parallelism ||
    p.tagLength !== DEFAULT_PARAMS.tagLength
  )
}

// Verified against for unknown usernames so failed sign-ins take the same time (F1 equal timing).
let dummyHash
/** Burn the same time as a real verify. @returns {Promise<false>} */
export async function dummyVerify(password) {
  dummyHash ??= hashPassword('direktori-guru-dummy-password')
  await verifyPassword(password, await dummyHash)
  return false
}

/** 12 characters from the unambiguous alphabet (SPEC §10.3). */
export const generateTempPassword = () => randomString(12)

/** @returns {'weak_password'|'same_password'|null} */
export function checkNewPassword(newPassword, currentPassword) {
  if (typeof newPassword !== 'string' || newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) {
    return 'weak_password'
  }
  if (currentPassword !== undefined && currentPassword !== null && newPassword === currentPassword) return 'same_password'
  return null
}
