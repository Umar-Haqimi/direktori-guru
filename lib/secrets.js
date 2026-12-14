// lib/secrets.js — small crypto helpers (node:crypto only). Port of Kawalan Kelas lib/secrets.js.
// INTERFACE FROZEN; body owned by the lib-crypto task.
import { todo } from './_stub.js'

/** AES-256-GCM. @returns {string} `v1.<iv>.<tag>.<ct>` base64url (12-byte IV, 16-byte tag, no AAD) */
export const encrypt = todo('encrypt') // (plaintext: string, key: Buffer)
/** Inverse of encrypt; throws on a bad version, format or tag. */
export const decrypt = todo('decrypt') // (payload: string, key: Buffer) => string
/** Random token, base64url. */
export const newToken = todo('newToken') // (bytes = 32) => string
export const sha256Hex = todo('sha256Hex') // (string|Buffer) => string
export const hmacHex = todo('hmacHex') // (key: Buffer, value: string) => string
/** Constant-time compare of two hex strings (false on length mismatch). */
export const safeEqualHex = todo('safeEqualHex') // (a, b) => boolean
/** Unbiased random string from the unambiguous alphabet `abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789`. */
export const randomString = todo('randomString') // (length) => string
/** Backup code `xxxx-xxxx` from `abcdefghjkmnpqrstuvwxyz23456789`. */
export const newBackupCode = todo('newBackupCode') // () => string
/** Lower-case, strip spaces/dashes, re-insert the dash → canonical form for hashing. */
export const normaliseBackupCode = todo('normaliseBackupCode') // (input) => string
/** `'u_' + base64url(12 random bytes)` (SPEC §2.1). */
export const newSub = todo('newSub') // () => string
/** 32 random bytes, base64url (users.webauthn_user_handle). */
export const newUserHandle = todo('newUserHandle') // () => string
/** Client secret = base64url(HMAC-SHA256(config.keys.clientSecrets, `${clientId}:${salt}`)) (D-OIDC-6). */
export const deriveClientSecret = todo('deriveClientSecret') // (clientId, salt) => string
