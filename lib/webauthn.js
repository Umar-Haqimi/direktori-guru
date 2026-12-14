// lib/webauthn.js — @simplewebauthn/server 14 wrappers. Port of Kawalan Kelas lib/webauthn.js.
// INTERFACE FROZEN; body owned by the lib-webauthn task. RP ID / origin come from config, never the Host header (trap 3).
import { todo } from './_stub.js'

/**
 * One mutable object so tests can stub the ceremonies (as Kawalan Kelas does).
 * - registrationOptions({ user: { username, name, userHandle }, existing: [{ credentialId, transports }] }) => Promise<options>
 *     userID = base64url-decoded users.webauthn_user_handle; residentKey 'required'; userVerification 'required'.
 * - authenticationOptions() => Promise<options>   (discoverable: no allowCredentials; UV required)
 * - verifyRegistration({ response, expectedChallenge }) => Promise<{ credentialId, publicKey: Uint8Array, counter, transports }>
 * - verifyAuthentication({ response, expectedChallenge, credential: { credentialId, publicKey, counter, transports } })
 *     => Promise<{ newCounter }>
 * All verify functions throw on failure.
 */
export const webauthn = {
  registrationOptions: todo('registrationOptions'),
  authenticationOptions: todo('authenticationOptions'),
  verifyRegistration: todo('verifyRegistration'),
  verifyAuthentication: todo('verifyAuthentication'),
}
/** Read the challenge (base64url) out of response.response.clientDataJSON. */
export const challengeFromResponse = todo('challengeFromResponse') // (response) => string|null
/** Malay device label from a user agent, e.g. "Chrome di Android", "Safari di iPhone". */
export const deviceNameFromUA = todo('deviceNameFromUA') // (ua) => string
