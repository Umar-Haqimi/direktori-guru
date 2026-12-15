// config.js — reads and validates the environment once. Everything else imports from here.
// FROZEN CONTRACT (docs/ORCHESTRATION.md). Pattern from Kawalan Kelas config.js (fail fast in production).
import { hkdfSync } from 'node:crypto'
import { z } from 'zod'

const env = process.env
const isProd = env.NODE_ENV === 'production'

// A fixed key for development and tests only, so encrypted data survives `npm run dev` restarts.
// Production refuses to boot without a real APP_SECRET (SPEC §6).
const DEV_SECRET = 'ZGlyZWt0b3JpLWd1cnUtZGV2ZWxvcG1lbnQtc2VjcmV0LWRvLW5vdC11c2U='

const bool = (v, fallback) => (v === undefined || v === '' ? fallback : ['1', 'true', 'yes'].includes(v.toLowerCase()))

const Schema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(8000),
  HOST: z.string().default('0.0.0.0'),
  APP_SECRET: z.string().optional(),
  ISSUER: z.string().optional(),
  RP_ID: z.string().optional(),
  RP_NAME: z.string().default('Direktori Guru'),
  ORIGIN: z.string().optional(),
  SESSION_DAYS: z.coerce.number().positive().default(14),
  CLIENT_IP_HEADER: z.string().optional(),
})

const trimSlash = (s) => s.replace(/\/+$/, '')

function load() {
  const parsed = Schema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Konfigurasi tidak sah: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  const e = parsed.data

  if (isProd) {
    const missing = ['APP_SECRET', 'ISSUER', 'RP_ID', 'ORIGIN'].filter((k) => !e[k])
    if (missing.length) {
      throw new Error(
        `Missing required environment variable(s) in production: ${missing.join(', ')}. ` +
          'Set APP_SECRET (32+ random bytes, base64), ISSUER (e.g. https://auth.umarh.my), ' +
          'RP_ID (e.g. auth.umarh.my) and ORIGIN (e.g. https://auth.umarh.my).',
      )
    }
    if (!e.ISSUER.startsWith('https://')) throw new Error('ISSUER must be an https:// URL in production.')
    if (!e.ORIGIN.startsWith('https://')) throw new Error('ORIGIN must be an https:// URL in production.')
    // SPEC trap 3: passkeys are bound to RP_ID. A parent domain (umarh.my) would let every sibling site use them.
    if (e.RP_ID !== new URL(e.ORIGIN).hostname) throw new Error(`RP_ID must equal the ORIGIN host in production (${new URL(e.ORIGIN).hostname}).`)
  }

  const appSecret = Buffer.from(e.APP_SECRET ?? DEV_SECRET, 'base64')
  if (appSecret.length < 32) throw new Error('APP_SECRET must decode (base64) to at least 32 bytes. Generate one with: openssl rand -base64 32')

  const origin = trimSlash(e.ORIGIN ?? 'http://localhost:5173')
  const issuer = trimSlash(e.ISSUER ?? `http://localhost:${e.PORT}`)
  const allowedOrigins = [origin]
  if (!isProd) allowedOrigins.push(`http://localhost:${e.PORT}`, `http://127.0.0.1:${e.PORT}`)

  // One key per purpose, derived with HKDF-SHA256 (empty salt) and a distinct info string (SPEC §6).
  // Changing APP_SECRET makes every TOTP secret, signing key and backup code unreadable.
  const derive = (info, length = 32) => Buffer.from(hkdfSync('sha256', appSecret, Buffer.alloc(0), info, length))

  return Object.freeze({
    isProd,
    port: e.PORT,
    host: e.HOST,
    issuer, // OIDC issuer, never derived from the Host header
    origin, // the SPA's public origin (same as issuer in production)
    rpId: e.RP_ID ?? 'localhost',
    rpName: e.RP_NAME,
    allowedOrigins: Object.freeze([...new Set(allowedOrigins)]),
    cookieSecure: bool(env.COOKIE_SECURE, isProd),
    sessionDays: e.SESSION_DAYS,
    clientIpHeader: e.CLIENT_IP_HEADER?.toLowerCase() || null,
    keys: Object.freeze({
      totp: derive('direktori-totp-v1'), // AES-256-GCM for users.totp_secret_enc
      signingKeys: derive('direktori-signing-keys-v1'), // AES-256-GCM for signing_keys.jwk_enc
      backupCodes: derive('direktori-backup-v1'), // HMAC-SHA256 for backup_codes.code_hash
      oidcCookies: [derive('direktori-oidc-cookies-v1').toString('base64url')], // oidc-provider cookies.keys
      leftovers: derive('direktori-leftover-v1'), // AES-256-GCM for import_leftovers.payload_enc
    }),
  })
}

export const config = load()

// ---------------------------------------------------------------- constants (SPEC §2.1, §3, §6, §10.3)

export const SESSION_COOKIE = 'dg_session'
export const FULL_SESSION_MS = config.sessionDays * 24 * 60 * 60 * 1000 // 14 days sliding
export const PARTIAL_SESSION_MS = 10 * 60 * 1000 // intermediate stages
export const SESSION_TOUCH_MS = 5 * 60 * 1000 // slide expiry / re-set cookie at most this often
export const CHALLENGE_TTL_MS = 5 * 60 * 1000
export const TEMP_PASSWORD_DAYS = 7
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 200
export const USERNAME_RE = /^[a-z0-9._]{3,32}$/
export const BACKUP_CODE_COUNT = 10

export const RATE_LIMITS = Object.freeze({
  loginPerUsername: { limit: 5, windowMs: 15 * 60 * 1000 }, // F6
  loginPerIp: { limit: 20, windowMs: 15 * 60 * 1000 }, // F6
  lockoutMs: 15 * 60 * 1000,
  importCodePerIp: { limit: 10, windowMs: 60 * 60 * 1000 }, // SPEC §6
})

export const TOKEN_TTL = Object.freeze({
  authorizationCode: 60, // seconds
  idToken: 600,
  accessToken: 600,
  refreshToken: 14 * 24 * 60 * 60, // 14 days idle (rotating)
})

export const IMPORT_CODE_TTL_MS = 60 * 60 * 1000
export const BODY_LIMIT = 64 * 1024
export const BUNDLE_BODY_LIMIT = 5 * 1024 * 1024

// The directory's own client_id in apps/app_roles. Every active account implicitly holds direktori:pengguna.
export const DIRECTORY_CLIENT_ID = 'direktori'
