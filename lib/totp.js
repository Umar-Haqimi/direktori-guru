// lib/totp.js — TOTP via otplib 13 (functional API). Port of Kawalan Kelas lib/totp.js.
// INTERFACE FROZEN. Clock injectable via `now` (ms).
import { generate, generateSecret, generateURI, verify } from 'otplib'
import QRCode from 'qrcode'

const ISSUER = 'Direktori Guru'

/** New base32 secret (20 bytes). */
export const newSecret = () => generateSecret()

/** otpauth:// URI with issuer "Direktori Guru" and label = username. */
export const otpauthUri = ({ label, secret }) => generateURI({ issuer: ISSUER, label, secret })

/** PNG data URL of the URI (qrcode). */
export const qrDataUrl = (uri) => QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 240 })

/** Test helper. */
export const generateCode = (secret, nowMs = Date.now()) => generate({ secret, epoch: Math.floor(nowMs / 1000) })

/** ±1 step, 6 digits; rejects steps <= lastStep (replay). Never throws. @returns {Promise<{valid:boolean,timeStep?:number}>} */
export async function verifyCode({ code, secret, lastStep = null, now = Date.now() }) {
  try {
    const token = String(code ?? '').replace(/\s+/g, '')
    if (!/^\d{6}$/.test(token)) return { valid: false }
    const result = await verify({
      secret,
      token,
      epoch: Math.floor(now / 1000),
      epochTolerance: 30, // seconds → the previous and next 30 s step
      ...(lastStep === null || lastStep === undefined ? {} : { afterTimeStep: Number(lastStep) }),
    })
    return result.valid ? { valid: true, timeStep: result.timeStep } : { valid: false }
  } catch {
    return { valid: false }
  }
}
