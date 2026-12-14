// routes/me.js — /api/me: Keselamatan akaun (docs/API.md §4, F11). Every route is requireFull.
import { Hono } from 'hono'
import { z } from 'zod'
import { config } from '../config.js'
import { db } from '../db.js'
import { fail } from '../lib/errors.js'
import { checkNewPassword, hashPassword, verifyPassword } from '../lib/passwords.js'
import { requires2fa } from '../lib/roles.js'
import { decrypt, encrypt } from '../lib/secrets.js'
import { newSecret, otpauthUri, qrDataUrl, verifyCode } from '../lib/totp.js'
import { validate } from '../lib/validate.js'
import { challengeFromResponse, deviceNameFromUA, webauthn } from '../lib/webauthn.js'
import { clientIp, clearSessionCookie, requireFull, setSessionCookie } from '../middleware/auth.js'
import { loginUserLimiter, withUserLock } from '../middleware/limits.js'
import { revokeUser } from '../oidc/revoke.js'
import { writeAudit } from '../queries/audit.js'
import {
  countBackupCodesLeft,
  deleteTotpSetupChallenges,
  findPasskeyByCredentialId,
  getTotpSetupChallenge,
  putChallenge,
  replaceBackupCodes,
  sweepChallenges,
  takeChallenge,
} from '../queries/credentials.js'
import { getUserRoleRows } from '../queries/roles.js'
import { createSession } from '../queries/sessions.js'
import {
  deleteBackupCodes,
  deleteOtherSessions,
  deleteOwnPasskey,
  deleteOwnSession,
  deleteRegistrationChallenges,
  disableTotp,
  dismissPasskeyNudge,
  getOwnPasskey,
  getOwnSession,
  getPasswordChangedAt,
  insertPasskey,
  listFullSessions,
  listPasskeyCredentials,
  listPasskeys,
  renameOwnPasskey,
} from '../queries/security.js'
import { countPasskeys, enableTotp, findUserById, setOwnPassword } from '../queries/users.js'

const router = new Hono()
router.use('*', requireFull)

const auditSelf = (tx, c, user, action, detail = {}) =>
  writeAudit(tx, { actor: { id: user.id, name: user.name }, action, targetType: 'user', targetId: user.id, ip: clientIp(c), detail })

const nameKey = (username) => String(username).trim().toLowerCase().slice(0, 64)
const intId = (v) => (/^\d{1,12}$/.test(v) ? Number(v) : null)

/**
 * Re-check the user's current password for a sensitive action. Wrong guesses count against the same per-username
 * bucket as sign-in (a stolen session must not be able to brute-force the password).
 */
async function confirmPassword(user, password) {
  const key = nameKey(user.username)
  if (loginUserLimiter.check(key).limited) fail(429, 'locked_out')
  const current = await findUserById(db, user.id)
  if (!(await verifyPassword(password, current.passwordHash))) {
    loginUserLimiter.hit(key)
    fail(400, 'bad_password')
  }
  return current
}

const guarded = (c, fn) => withUserLock(nameKey(c.get('user').username), fn)

const DeviceName = z.string().trim().min(1).max(100)

// ---------------------------------------------------------------- overview

router.get('/security', async (c) => {
  const user = c.get('user')
  const rows = await getUserRoleRows(db, user.id)
  const passkeys = await listPasskeys(db, user.id)
  const needs2fa = requires2fa(rows)
  return c.json({
    passwordChangedAt: await getPasswordChangedAt(db, user.id),
    totpEnabled: user.totpEnabled,
    backupCodesRemaining: user.totpEnabled ? await countBackupCodesLeft(db, user.id) : 0,
    requires2fa: needs2fa,
    canDisableTotp: !needs2fa || passkeys.length > 0,
    passkeys,
  })
})

// ---------------------------------------------------------------- password

const PasswordBody = z.object({ currentPassword: z.string().min(1).max(1000), newPassword: z.string().max(1000) })

router.post('/password', validate('json', PasswordBody), (c) =>
  guarded(c, async () => {
    const session = c.get('session')
    const { currentPassword, newPassword } = c.req.valid('json')
    const user = await confirmPassword(c.get('user'), currentPassword)
    const problem = checkNewPassword(newPassword, currentPassword)
    if (problem) fail(422, problem)
    const hash = await hashPassword(newPassword)
    const rotated = await db.transaction(async (tx) => {
      await setOwnPassword(tx, user.id, hash)
      await auditSelf(tx, c, user, 'password.changed', { via: 'me' })
      // ends every directory session (the current one too) and every app grant / refresh token (D-OIDC-15) ...
      await revokeUser(user.id, { tx })
      // ... then the current device gets a fresh full session, keeping its sign-in time
      return createSession(tx, {
        userId: user.id,
        stage: 'full',
        amr: session.amr,
        ip: session.ip,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
      })
    })
    setSessionCookie(c, rotated.token, 'full')
    return c.json({ ok: true })
  }),
)

// ---------------------------------------------------------------- passkeys

router.post('/passkeys/options', async (c) => {
  const user = c.get('user')
  const full = await findUserById(db, user.id)
  const options = await webauthn.registrationOptions({
    user: { username: full.username, name: full.name, userHandle: full.webauthnUserHandle },
    existing: await listPasskeyCredentials(db, user.id), // excludeCredentials
  })
  await db.transaction(async (tx) => {
    await deleteRegistrationChallenges(tx, user.id)
    await sweepChallenges(tx)
    await putChallenge(tx, { id: options.challenge, kind: 'webauthn_reg', userId: user.id, value: options.challenge })
  })
  return c.json({ options })
})

const RegisterBody = z.object({
  response: z
    .object({ id: z.string().min(1).max(1024), response: z.object({ clientDataJSON: z.string().max(8192) }).passthrough() })
    .passthrough(),
  deviceName: DeviceName.optional(),
})

router.post('/passkeys', validate('json', RegisterBody), async (c) => {
  const user = c.get('user')
  const { response, deviceName } = c.req.valid('json')
  const challenge = challengeFromResponse(response)
  // single use (pass or fail), bound to this user, 5-minute TTL (CHALLENGE_TTL_MS)
  const taken = challenge && (await takeChallenge(db, { id: challenge, kind: 'webauthn_reg', userId: user.id }))
  if (!taken) fail(400, 'passkey_failed')
  let verified
  try {
    verified = await webauthn.verifyRegistration({ response, expectedChallenge: taken.value })
  } catch {
    fail(400, 'passkey_failed')
  }
  if (await findPasskeyByCredentialId(db, verified.credentialId)) fail(400, 'passkey_failed') // already registered
  const name = deviceName ?? deviceNameFromUA(c.req.header('user-agent'))
  const passkey = await db.transaction(async (tx) => {
    const id = await insertPasskey(tx, { userId: user.id, ...verified, deviceName: name })
    await auditSelf(tx, c, user, 'passkey.added', { device: name })
    return getOwnPasskey(tx, user.id, id)
  })
  return c.json(passkey, 201)
})

router.patch('/passkeys/:id', validate('json', z.object({ deviceName: DeviceName })), async (c) => {
  const user = c.get('user')
  const id = intId(c.req.param('id'))
  const { deviceName } = c.req.valid('json')
  if (id === null || !(await renameOwnPasskey(db, user.id, id, deviceName))) fail(404, 'not_found')
  return c.json(await getOwnPasskey(db, user.id, id))
})

router.delete('/passkeys/:id', async (c) => {
  const user = c.get('user')
  const id = intId(c.req.param('id'))
  await db.transaction(async (tx) => {
    const passkey = id === null ? null : await getOwnPasskey(tx, user.id, id)
    if (!passkey) fail(404, 'not_found')
    const current = await findUserById(tx, user.id)
    if (!current.totpEnabled && (await countPasskeys(tx, user.id)) === 1 && requires2fa(await getUserRoleRows(tx, user.id))) {
      fail(409, 'totp_required_by_role') // would leave a 2FA-required account with no second factor
    }
    await deleteOwnPasskey(tx, user.id, id)
    await auditSelf(tx, c, user, 'passkey.removed', { device: passkey.deviceName })
  })
  return c.json({ ok: true })
})

// ---------------------------------------------------------------- TOTP

router.post('/totp/setup', async (c) => {
  const user = c.get('user')
  if (user.totpEnabled) fail(409, 'totp_already_on', 'Pengesah sudah diaktifkan. Matikan dahulu jika mahu menyediakannya semula.')
  const secret = newSecret()
  const uri = otpauthUri({ label: user.username, secret })
  await db.transaction(async (tx) => {
    await deleteTotpSetupChallenges(tx, user.id)
    await sweepChallenges(tx)
    await putChallenge(tx, { kind: 'totp_setup', userId: user.id, value: encrypt(secret, config.keys.totp) })
  })
  return c.json({ secret, uri, qr: await qrDataUrl(uri) })
})

router.post('/totp/enable', validate('json', z.object({ code: z.string().min(1).max(64) })), (c) =>
  guarded(c, async () => {
    const user = c.get('user')
    const { code } = c.req.valid('json')
    const key = nameKey(user.username)
    if (loginUserLimiter.check(key).limited) fail(429, 'locked_out') // same lock as sign-in's second factor
    const challenge = await getTotpSetupChallenge(db, user.id)
    let secret = null
    try {
      if (challenge) secret = decrypt(challenge.value, config.keys.totp)
    } catch {
      secret = null
    }
    const res = secret ? await verifyCode({ code, secret }) : { valid: false }
    if (!res.valid) {
      loginUserLimiter.hit(key)
      fail(400, 'bad_totp')
    }
    const backupCodes = await db.transaction(async (tx) => {
      if (!(await takeChallenge(tx, { id: challenge.id, kind: 'totp_setup', userId: user.id }))) return null
      await enableTotp(tx, user.id, encrypt(secret, config.keys.totp), res.timeStep)
      const codes = await replaceBackupCodes(tx, user.id)
      await auditSelf(tx, c, user, 'totp.enabled', { via: 'me' })
      return codes
    })
    if (!backupCodes) fail(400, 'bad_totp')
    return c.json({ backupCodes })
  }),
)

const PasswordOnly = z.object({ password: z.string().min(1).max(1000) })

router.post('/totp/disable', validate('json', PasswordOnly), (c) =>
  guarded(c, async () => {
    const authUser = c.get('user')
    const user = await confirmPassword(authUser, c.req.valid('json').password)
    await db.transaction(async (tx) => {
      const current = await findUserById(tx, user.id)
      if (!current.totpEnabled) return // already off: nothing to do
      if (requires2fa(await getUserRoleRows(tx, user.id)) && (await countPasskeys(tx, user.id)) === 0) {
        fail(409, 'totp_required_by_role')
      }
      await disableTotp(tx, user.id)
      await deleteBackupCodes(tx, user.id)
      await auditSelf(tx, c, user, 'totp.disabled', { via: 'me' })
    })
    return c.json({ ok: true })
  }),
)

router.post('/backup-codes', validate('json', PasswordOnly), (c) =>
  guarded(c, async () => {
    const user = await confirmPassword(c.get('user'), c.req.valid('json').password)
    if (!user.totpEnabled) fail(409, 'totp_off', 'Aktifkan pengesah dahulu sebelum menjana kod sandaran.')
    const backupCodes = await db.transaction(async (tx) => {
      const codes = await replaceBackupCodes(tx, user.id)
      await auditSelf(tx, c, user, 'backup_codes.regenerated')
      return codes
    })
    return c.json({ backupCodes })
  }),
)

// ---------------------------------------------------------------- devices (sessions)

router.get('/sessions', async (c) => {
  const user = c.get('user')
  const currentId = c.get('session').id
  const rows = await listFullSessions(db, user.id)
  return c.json({
    items: rows.map((s) => ({
      id: s.id,
      current: s.id === currentId,
      deviceName: deviceNameFromUA(s.userAgent),
      userAgent: s.userAgent,
      ip: s.ip,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
    })),
  })
})

// declared before /sessions/:id so "end-others" is never read as an id
router.post('/sessions/end-others', async (c) => {
  const user = c.get('user')
  const ended = await db.transaction(async (tx) => {
    const n = await deleteOtherSessions(tx, user.id, c.get('session').id) // never the current session
    if (n > 0) await auditSelf(tx, c, user, 'session.ended', { scope: 'others', count: n })
    return n
  })
  return c.json({ ended })
})

router.delete('/sessions/:id', async (c) => {
  const user = c.get('user')
  const id = c.req.param('id')
  await db.transaction(async (tx) => {
    const target = await getOwnSession(tx, user.id, id) // scoped to the owner: another user's id is a 404
    if (!target || !(await deleteOwnSession(tx, user.id, id))) fail(404, 'not_found')
    await auditSelf(tx, c, user, 'session.ended', { scope: 'one', device: deviceNameFromUA(target.userAgent) })
  })
  if (id === c.get('session').id) clearSessionCookie(c) // ended their own session
  return c.json({ ok: true })
})

// ---------------------------------------------------------------- nudge

router.post('/passkey-nudge/dismiss', async (c) => {
  await dismissPasskeyNudge(db, c.get('user').id)
  return c.json({ ok: true })
})

export default router
