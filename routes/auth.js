// routes/auth.js — /api/auth: password, TOTP, backup code, passkey, forced steps, logout (docs/API.md §1–2, F1–F6).
import { Hono } from 'hono'
import { z } from 'zod'
import { RATE_LIMITS, config } from '../config.js'
import { db } from '../db.js'
import { fail } from '../lib/errors.js'
import { checkNewPassword, dummyVerify, hashPassword, needsRehash, verifyPassword } from '../lib/passwords.js'
import { isDirectoryAdmin, isOwner, managedClientIds, requires2fa } from '../lib/roles.js'
import { decrypt, encrypt } from '../lib/secrets.js'
import { newSecret, otpauthUri, qrDataUrl, verifyCode } from '../lib/totp.js'
import { validate } from '../lib/validate.js'
import { challengeFromResponse, webauthn } from '../lib/webauthn.js'
import { clearSessionCookie, clientIp, requireStage, setSessionCookie } from '../middleware/auth.js'
import { acquireIp, loginIpLimiter, recordIpFailure, loginUserLimiter, passkeyOptionsLimiter, withUserLock } from '../middleware/limits.js'
import { writeAudit } from '../queries/audit.js'
import {
  consumeBackupCode,
  deleteTotpSetupChallenges,
  findPasskeyByCredentialId,
  getTotpSetupChallenge,
  putChallenge,
  replaceBackupCodes,
  sweepChallenges,
  takeChallenge,
  touchPasskey,
} from '../queries/credentials.js'
import { getUserRoleRows } from '../queries/roles.js'
import { createSession, deleteSession, deleteUserSessions, purgeExpiredSessions, rotateSession } from '../queries/sessions.js'
import {
  claimTotpStep,
  countPasskeys,
  enableTotp,
  findUserById,
  findUserByUsername,
  markLogin,
  replacePasswordHash,
  setOwnPassword,
} from '../queries/users.js'

const router = new Hono()

/** Crypto entry points, in one mutable object so tests can observe them (e.g. dummyVerify on an unknown user). */
export const deps = { verifyPassword, dummyVerify, hashPassword }

const ANY_STAGE = ['password_ok', 'needs_password_change', 'needs_totp_setup', 'full']

// ---------------------------------------------------------------- helpers

const ipKey = (c) => clientIp(c) ?? 'unknown'
const nameKey = (username) => String(username).trim().toLowerCase().slice(0, 64)

const audit = (c, action, { user = null, username, detail = {} } = {}) =>
  writeAudit(db, {
    actor: user ? { id: user.id, name: user.name } : null,
    actorName: username,
    action,
    targetType: user ? 'user' : null,
    targetId: user?.id ?? null,
    ip: clientIp(c),
    detail,
  })

const isLocked = (username, ip) => loginUserLimiter.check(username).limited || loginIpLimiter.check(ip).limited

/** Record a failed attempt against the buckets given; audits login.locked when a bucket becomes locked. */
async function recordFailure(c, { username, ip, user = null, buckets = ['user', 'ip'] }) {
  const wasUser = loginUserLimiter.check(username).limited
  const wasIp = loginIpLimiter.check(ip).limited
  if (buckets.includes('user')) loginUserLimiter.hit(username)
  if (buckets.includes('ip')) recordIpFailure(ip)
  const nowUser = loginUserLimiter.check(username).limited
  const nowIp = loginIpLimiter.check(ip).limited
  if ((nowUser && !wasUser) || (nowIp && !wasIp)) {
    await audit(c, 'login.locked', { user, username, detail: { bucket: nowUser && !wasUser ? 'username' : 'ip', minutes: RATE_LIMITS.lockoutMs / 60000 } })
  }
}

/** Stage after the factors so far (docs/API.md §1 order): password change → forced TOTP setup → full. */
async function nextStage(tx, user) {
  if (user.mustChangePassword) return 'needs_password_change'
  if (!user.totpEnabled && !(await countPasskeys(tx, user.id))) {
    if (requires2fa(await getUserRoleRows(tx, user.id))) return 'needs_totp_setup'
  }
  return 'full'
}

/**
 * Move a user to their next stage inside `tx`: a brand-new session (any session the request carried is ended — no
 * fixation) or a rotated one. Returns what the caller needs to set the cookie after the transaction commits.
 */
async function advance(tx, c, { user, session = null, amr, stage = null }) {
  const target = stage ?? (await nextStage(tx, user))
  const ip = clientIp(c)
  const ua = c.req.header('user-agent') ?? null
  const existing = session ?? c.get('session')
  let made
  if (session) {
    made = await rotateSession(tx, session, { stage: target, amr, ip, userAgent: ua })
  } else {
    if (existing) await deleteSession(tx, existing.id)
    await purgeExpiredSessions(tx)
    made = await createSession(tx, { userId: user.id, stage: target, amr, ip, userAgent: ua })
  }
  if (target === 'full') await markLogin(tx, user.id)
  return { token: made.token, stage: target }
}

async function finishAdvance(c, user, out, method) {
  setSessionCookie(c, out.token, out.stage)
  if (out.stage === 'full') {
    await audit(c, 'login.success', { user, detail: { method } })
    loginUserLimiter.reset(nameKey(user.username))
  }
  return c.json({ stage: out.stage })
}

// ---------------------------------------------------------------- me

router.get('/me', requireStage(...ANY_STAGE), async (c) => {
  const session = c.get('session')
  const user = c.get('user')
  const rows = await getUserRoleRows(db, user.id)
  const full = session.stage === 'full'
  return c.json({
    stage: session.stage,
    amr: session.amr,
    user: {
      id: user.id,
      sub: user.sub,
      username: user.username,
      name: user.name,
      mustChangePassword: user.mustChangePassword,
      totpEnabled: user.totpEnabled,
      hasPasskey: user.hasPasskey,
      requires2fa: requires2fa(rows),
      showPasskeyNudge: full && !user.hasPasskey && !user.passkeyNudgeAt,
    },
    admin: full
      ? { directory: isDirectoryAdmin(rows), owner: isOwner(rows), apps: managedClientIds(rows) }
      : { directory: false, owner: false, apps: [] },
  })
})

// ---------------------------------------------------------------- password

const PasswordBody = z.object({ username: z.string().min(1).max(200), password: z.string().min(1).max(1000) })

router.post('/password', validate('json', PasswordBody), async (c) => {
  const { username: rawUsername, password } = c.req.valid('json')
  const username = nameKey(rawUsername)
  const ip = ipKey(c)
  const release = await acquireIp(ip) // D-SEC-7: in-flight attempts count against the limit
  try {
    return await withUserLock(username, () => passwordAttempt(c, { username, ip, password }))
  } finally {
    release()
  }
})

async function passwordAttempt(c, { username, ip, password }) {
  if (isLocked(username, ip)) fail(429, 'locked_out') // re-checked inside the per-username lock

  const user = await findUserByUsername(db, username)
  let ok = false
  if (!user || user.status !== 'active') {
    await deps.dummyVerify(password) // equal timing for unknown / disabled accounts (F1)
  } else {
    ok = await deps.verifyPassword(password, user.passwordHash)
  }
  if (!ok) {
    await recordFailure(c, { username, ip, user: user && user.status === 'active' ? user : null })
    await audit(c, 'login.failed', { user: null, username, detail: { reason: !user ? 'unknown_user' : user.status !== 'active' ? 'disabled' : 'wrong_password' } })
    fail(401, 'bad_credentials')
  }

  if (user.mustChangePassword && user.tempPasswordExpiresAt && user.tempPasswordExpiresAt <= new Date().toISOString()) {
    await audit(c, 'login.failed', { user, detail: { reason: 'temp_expired' } })
    fail(401, 'temp_expired')
  }

  if (needsRehash(user.passwordHash)) await replacePasswordHash(db, user.id, await deps.hashPassword(password))

  const out = await db.transaction((tx) =>
    advance(tx, c, { user, amr: ['pwd'], stage: user.totpEnabled ? 'password_ok' : null }),
  )
  // a second factor is still ahead: keep the username bucket until it is passed, so TOTP guessing stays limited
  if (out.stage !== 'password_ok') loginUserLimiter.reset(username)
  return finishAdvance(c, user, out, 'password')
}

// ---------------------------------------------------------------- second factor

const CodeBody = z.object({ code: z.string().min(1).max(64) })

async function secondFactor(c, { check, action, failCode, method }) {
  const session = c.get('session')
  const authUser = c.get('user')
  const { code } = c.req.valid('json')
  const username = nameKey(authUser.username)
  // one verification at a time per username; the lock is re-checked after acquiring it (D-SEC-7)
  return withUserLock(username, async () => {
    if (loginUserLimiter.check(username).limited) fail(429, 'locked_out')
    const user = await findUserById(db, authUser.id)
    const out = await db.transaction(async (tx) => {
      if (!(await check(tx, user, code))) return null
      return advance(tx, c, { user, session, amr: ['pwd', 'otp'] })
    })
    if (!out) {
      await recordFailure(c, { username, ip: ipKey(c), user, buckets: ['user'] })
      await audit(c, action, { user, detail: { method } })
      fail(400, failCode)
    }
    return finishAdvance(c, user, out, method)
  })
}

router.post('/totp', requireStage('password_ok'), validate('json', CodeBody), (c) =>
  secondFactor(c, {
    action: 'login.totp_failed',
    failCode: 'bad_totp',
    method: 'totp',
    async check(tx, user, code) {
      if (!user.totpEnabled || !user.totpSecretEnc) return false
      let secret
      try {
        secret = decrypt(user.totpSecretEnc, config.keys.totp)
      } catch {
        return false
      }
      const res = await verifyCode({ code, secret, lastStep: user.totpLastStep })
      return res.valid && (await claimTotpStep(tx, user.id, res.timeStep)) // replay-safe even under a race
    },
  }),
)

router.post('/backup-code', requireStage('password_ok'), validate('json', CodeBody), (c) =>
  secondFactor(c, {
    action: 'login.totp_failed',
    failCode: 'bad_backup_code',
    method: 'backup_code',
    check: (tx, user, code) => consumeBackupCode(tx, user.id, code),
  }),
)

// ---------------------------------------------------------------- forced password change

router.post('/password-change', requireStage('needs_password_change'), validate('json', z.object({ newPassword: z.string() })), async (c) => {
  const session = c.get('session')
  const { newPassword } = c.req.valid('json')
  const current = await findUserById(db, c.get('user').id)
  const problem = checkNewPassword(newPassword)
  if (problem) fail(422, problem)
  if (await deps.verifyPassword(newPassword, current.passwordHash)) fail(422, 'same_password')

  const hash = await deps.hashPassword(newPassword)
  const out = await db.transaction(async (tx) => {
    await setOwnPassword(tx, current.id, hash)
    await writeAudit(tx, { actor: { id: current.id, name: current.name }, action: 'password.changed', targetType: 'user', targetId: current.id, ip: clientIp(c), detail: { via: 'forced_change' } })
    await deleteUserSessions(tx, current.id, session.id) // a password change ends every other session
    const user = await findUserById(tx, current.id)
    return advance(tx, c, { user, session, amr: session.amr })
  })
  return finishAdvance(c, current, out, 'password')
})

// ---------------------------------------------------------------- forced TOTP setup

router.post('/totp-setup/start', requireStage('needs_totp_setup'), async (c) => {
  const user = c.get('user')
  const secret = newSecret()
  const uri = otpauthUri({ label: user.username, secret })
  await db.transaction(async (tx) => {
    await deleteTotpSetupChallenges(tx, user.id)
    await sweepChallenges(tx)
    await putChallenge(tx, { kind: 'totp_setup', userId: user.id, value: encrypt(secret, config.keys.totp) })
  })
  return c.json({ secret, uri, qr: await qrDataUrl(uri) })
})

router.post('/totp-setup/finish', requireStage('needs_totp_setup'), validate('json', CodeBody), async (c) => {
  const session = c.get('session')
  const authUser = c.get('user')
  const { code } = c.req.valid('json')
  const challenge = await getTotpSetupChallenge(db, authUser.id)
  let secret = null
  try {
    if (challenge) secret = decrypt(challenge.value, config.keys.totp)
  } catch {
    secret = null
  }
  const res = secret ? await verifyCode({ code, secret }) : { valid: false }
  if (!res.valid) fail(400, 'bad_totp')

  const result = await db.transaction(async (tx) => {
    if (!(await takeChallenge(tx, { id: challenge.id, kind: 'totp_setup', userId: authUser.id }))) return null
    await enableTotp(tx, authUser.id, encrypt(secret, config.keys.totp), res.timeStep)
    const backupCodes = await replaceBackupCodes(tx, authUser.id)
    const user = await findUserById(tx, authUser.id)
    await writeAudit(tx, { actor: { id: user.id, name: user.name }, action: 'totp.enabled', targetType: 'user', targetId: user.id, ip: clientIp(c), detail: { via: 'forced_setup' } })
    return { backupCodes, out: await advance(tx, c, { user, session, amr: ['pwd', 'otp'] }), user }
  })
  if (!result) fail(400, 'bad_totp')
  setSessionCookie(c, result.out.token, result.out.stage)
  if (result.out.stage === 'full') {
    await audit(c, 'login.success', { user: result.user, detail: { method: 'totp_setup' } })
    loginUserLimiter.reset(nameKey(result.user.username))
  }
  return c.json({ stage: result.out.stage, backupCodes: result.backupCodes })
})

// ---------------------------------------------------------------- passkey sign-in

router.post('/options/passkey', async (c) => {
  const ip = ipKey(c)
  if (loginIpLimiter.check(ip).limited) fail(429, 'locked_out')
  if (passkeyOptionsLimiter.check(ip).limited) fail(429, 'locked_out', 'Terlalu banyak permintaan. Cuba lagi sebentar.')
  passkeyOptionsLimiter.hit(ip) // synchronous with the check: a request-rate cap, bounds auth_challenges growth
  const options = await webauthn.authenticationOptions()
  await sweepChallenges(db)
  await putChallenge(db, { id: options.challenge, kind: 'webauthn_auth', value: options.challenge })
  return c.json({ options })
})

const PasskeyBody = z.object({
  response: z
    .object({ id: z.string().min(1).max(1024), response: z.object({ clientDataJSON: z.string().max(8192) }).passthrough() })
    .passthrough(),
})

router.post('/passkey', validate('json', PasskeyBody), async (c) => {
  const ip = ipKey(c)
  const release = await acquireIp(ip) // D-SEC-7: in-flight attempts count against the limit
  try {
    return await passkeyAttempt(c, ip)
  } finally {
    release()
  }
})

async function passkeyAttempt(c, ip) {
  const { response } = c.req.valid('json')

  const denied = async (user = null, reason = 'invalid') => {
    await recordFailure(c, { username: '', ip, user, buckets: ['ip'] })
    await audit(c, 'login.failed', { user, username: '(kunci laluan)', detail: { method: 'passkey', reason } })
    fail(400, 'passkey_failed')
  }

  const challenge = challengeFromResponse(response)
  const taken = challenge && (await takeChallenge(db, { id: challenge, kind: 'webauthn_auth' })) // single use, pass or fail
  if (!taken) return denied(null, 'challenge')
  const credential = await findPasskeyByCredentialId(db, response.id)
  if (!credential) return denied(null, 'unknown_credential')
  const user = await findUserById(db, credential.userId)
  if (!user || user.status !== 'active') return denied(null, 'disabled')
  const handle = response.response.userHandle
  if (typeof handle !== 'string' || handle !== user.webauthnUserHandle) return denied(user, 'user_handle')

  let verified
  try {
    verified = await webauthn.verifyAuthentication({ response, expectedChallenge: taken.value, credential })
  } catch {
    return denied(user, 'verify')
  }

  const out = await db.transaction(async (tx) => {
    await touchPasskey(tx, credential.id, verified.newCounter)
    return advance(tx, c, { user, amr: ['hwk', 'user'] })
  })
  await audit(c, 'login.passkey', { user, detail: { device: credential.deviceName } })
  return finishAdvance(c, user, out, 'passkey')
}

// ---------------------------------------------------------------- logout

router.post('/logout', async (c) => {
  const session = c.get('session')
  if (session) {
    await deleteSession(db, session.id)
    await audit(c, 'logout', { user: c.get('user') })
  }
  clearSessionCookie(c)
  return c.json({ ok: true })
})

export default router
