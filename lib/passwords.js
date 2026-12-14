// lib/passwords.js — argon2id PHC hashing (node:crypto). Port of Kawalan Kelas lib/passwords.js.
// INTERFACE FROZEN (names + signatures); body owned by the lib-crypto task. SPEC §2.1, trap 10.
import { todo } from './_stub.js'

/** Directory defaults for new hashes: { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 } (D-SEC-1). */
export const DEFAULT_PARAMS = Object.freeze({ memory: 65536, passes: 3, parallelism: 1, tagLength: 32 })
/** @returns {Promise<string>} `$argon2id$v=19$m=…,t=…,p=…$<b64 salt>$<b64 hash>` (standard base64, unpadded) */
export const hashPassword = todo('hashPassword') // (password, params = DEFAULT_PARAMS)
/** Parse a PHC string (standard or url-safe base64, padded or not). @returns {{memory,passes,parallelism,nonce:Buffer,hash:Buffer,tagLength}|null} */
export const parsePhc = todo('parsePhc') // (phc)
/** Verify with the PHC's OWN parameters; never throws. @returns {Promise<boolean>} */
export const verifyPassword = todo('verifyPassword') // (password, phc)
/** True when the PHC parameters differ from DEFAULT_PARAMS (rehash after a successful sign-in). */
export const needsRehash = todo('needsRehash') // (phc) => boolean
/** Burn the same time as a real verify (unknown usernames, F1 equal timing). @returns {Promise<false>} */
export const dummyVerify = todo('dummyVerify') // (password)
/** 12 characters from the unambiguous alphabet (SPEC §10.3). */
export const generateTempPassword = todo('generateTempPassword') // () => string
/** @returns {'weak_password'|'same_password'|null} */
export const checkNewPassword = todo('checkNewPassword') // (newPassword, currentPassword?)
