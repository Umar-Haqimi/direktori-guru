// lib/webauthn.js — @simplewebauthn/server 14 wrappers. Port of Kawalan Kelas lib/webauthn.js.
// RP ID / origin come from config, never the Host header (trap 3).
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { config } from '../config.js'

const TIMEOUT_MS = 120_000

/**
 * One mutable object so tests can stub the ceremonies (as Kawalan Kelas does).
 * - registrationOptions({ user: { username, name, userHandle }, existing: [{ credentialId, transports }] }) => Promise<options>
 * - authenticationOptions() => Promise<options>   (discoverable: no allowCredentials; UV required)
 * - verifyRegistration({ response, expectedChallenge }) => Promise<{ credentialId, publicKey: Uint8Array, counter, transports }>
 * - verifyAuthentication({ response, expectedChallenge, credential }) => Promise<{ newCounter }>
 * All verify functions throw on failure.
 */
export const webauthn = {
  registrationOptions({ user, existing = [] }) {
    return generateRegistrationOptions({
      rpName: config.rpName,
      rpID: config.rpId,
      userName: user.username,
      userDisplayName: user.name,
      userID: new Uint8Array(Buffer.from(user.userHandle, 'base64url')),
      attestationType: 'none',
      timeout: TIMEOUT_MS,
      excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
  },

  authenticationOptions() {
    return generateAuthenticationOptions({
      rpID: config.rpId,
      userVerification: 'required',
      timeout: TIMEOUT_MS,
    })
  },

  async verifyRegistration({ response, expectedChallenge }) {
    const v = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: [...config.allowedOrigins],
      expectedRPID: config.rpId,
      requireUserVerification: true,
    })
    if (!v.verified || !v.registrationInfo) throw new Error('Registration not verified')
    const { credential } = v.registrationInfo
    return {
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? response?.response?.transports ?? [],
    }
  },

  async verifyAuthentication({ response, expectedChallenge, credential }) {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: [...config.allowedOrigins],
      expectedRPID: config.rpId,
      credential: {
        id: credential.credentialId,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
      },
      requireUserVerification: true,
    })
    if (!v.verified) throw new Error('Authentication not verified')
    return { newCounter: v.authenticationInfo.newCounter }
  },
}

/** Read the challenge (base64url) out of response.response.clientDataJSON. Null if unreadable. */
export function challengeFromResponse(response) {
  try {
    const json = JSON.parse(Buffer.from(response?.response?.clientDataJSON ?? '', 'base64url').toString('utf8'))
    return typeof json?.challenge === 'string' ? json.challenge : null
  } catch {
    return null
  }
}

/** Malay device label from a user agent, e.g. "Chrome di Android", "Safari di iPhone". */
export function deviceNameFromUA(ua) {
  const s = typeof ua === 'string' ? ua : ''
  let os = null
  if (/iPhone/i.test(s)) os = 'iPhone'
  else if (/iPad/i.test(s)) os = 'iPad'
  else if (/Android/i.test(s)) os = 'Android'
  else if (/Windows/i.test(s)) os = 'Windows'
  else if (/Macintosh|Mac OS X/i.test(s)) os = 'Mac'
  else if (/CrOS/i.test(s)) os = 'ChromeOS'
  else if (/Linux/i.test(s)) os = 'Linux'
  let browser = null
  if (/Edg(e|A|iOS)?\//i.test(s)) browser = 'Edge'
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera'
  else if (/SamsungBrowser/i.test(s)) browser = 'Samsung Internet'
  else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox'
  else if (/Chrome\/|CriOS/i.test(s)) browser = 'Chrome'
  else if (/Safari\//i.test(s)) browser = 'Safari'
  if (browser && os) return `${browser} di ${os}`
  if (os) return os
  if (browser) return browser
  return 'Peranti tidak dikenali'
}
