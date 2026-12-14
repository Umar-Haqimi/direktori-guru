// lib/totp.js — TOTP via otplib 13 (functional API). Port of Kawalan Kelas lib/totp.js.
// INTERFACE FROZEN; body owned by the lib-crypto task.
import { todo } from './_stub.js'

/** New base32 secret (20 bytes). */
export const newSecret = todo('newSecret') // () => string
/** otpauth:// URI with issuer "Direktori Guru" and label = username. */
export const otpauthUri = todo('otpauthUri') // ({ label, secret }) => string
/** PNG data URL of the URI (qrcode). */
export const qrDataUrl = todo('qrDataUrl') // (uri) => Promise<string>
/** ±1 step, 6 digits; rejects steps <= lastStep (replay). Never throws. @returns {Promise<{valid:boolean,timeStep?:number}>} */
export const verifyCode = todo('verifyCode') // ({ code, secret, lastStep = null, now = Date.now() })
/** Test helper. */
export const generateCode = todo('generateCode') // (secret, nowMs = Date.now()) => Promise<string>
