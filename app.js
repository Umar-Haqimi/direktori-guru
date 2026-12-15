// app.js — the Hono app: security middleware, /api routers, { detail } errors, the built SPA.
// FROZEN CONTRACT (docs/ORCHESTRATION.md). OIDC (/oidc/*, /.well-known/*) never reaches Hono: server.js
// dispatches it to oidc-provider at the Node http level (SPEC §2.1, trap 4).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { serveStatic } from '@hono/node-server/serve-static'
import { BODY_LIMIT, BUNDLE_BODY_LIMIT, config } from './config.js'
import { ApiError, ERRORS } from './lib/errors.js'
import { loadSession } from './middleware/auth.js'
import auth from './routes/auth.js'
import interaction from './routes/interaction.js'
import me from './routes/me.js'
import launcher from './routes/launcher.js'
import adminUsers from './routes/admin/users.js'
import adminGroups from './routes/admin/groups.js'
import adminApps from './routes/admin/apps.js'
import adminAudit from './routes/admin/audit.js'
import adminImports from './routes/admin/imports.js'

const app = new Hono()

// Same CSP as Kawalan Kelas; frame-ancestors 'none' on every page (no clickjacking of the sign-in page, SPEC §6).
export const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  // sonner (toasts) injects one <style> element at runtime; styles can't run code.
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
}
app.use('*', secureHeaders({ contentSecurityPolicy: CSP, referrerPolicy: 'same-origin', xFrameOptions: 'DENY' }))

// --- API (everything under /api, JSON only) ---
app.use('/api/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
})
const tooLarge = (c) => c.json({ detail: 'Permintaan terlalu besar.', code: 'too_large' }, 413)
app.use('/api/admin/imports/*', bodyLimit({ maxSize: BUNDLE_BODY_LIMIT, onError: tooLarge }))
app.use('/api/*', async (c, next) => {
  if (c.req.path.startsWith('/api/admin/imports/')) return next()
  return bodyLimit({ maxSize: BODY_LIMIT, onError: tooLarge })(c, next)
})

// CSRF, layer 1: hono/csrf (form-like content types). Layer 2: any non-GET request must not come from a
// foreign Origin, whatever its content type (hono/csrf skips application/json — Kawalan Kelas DECISIONS).
// hono/csrf throws a plain-text 403; turn only its own refusal (thrown before next) into { detail, code } JSON.
const csrfLayer = csrf({ origin: (origin) => config.allowedOrigins.includes(origin) })
const csrfRefused = (c) => c.json({ detail: ERRORS.csrf.detail, code: 'csrf' }, 403)
app.use('/api/*', async (c, next) => {
  let passed = false
  try {
    await csrfLayer(c, async () => { passed = true; await next() })
  } catch (err) {
    if (!passed && err instanceof HTTPException && err.status === 403) return csrfRefused(c)
    throw err
  }
})
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('origin')
    const site = c.req.header('sec-fetch-site')
    if ((origin && !config.allowedOrigins.includes(origin)) || site === 'cross-site') {
      return csrfRefused(c)
    }
  }
  await next()
})
app.use('/api/*', loadSession)

app.get('/api/health', (c) => c.json({ ok: true }))
app.route('/api/auth', auth)
app.route('/api/interaction', interaction)
app.route('/api/me', me)
app.route('/api/launcher', launcher)
app.route('/api/admin/users', adminUsers)
app.route('/api/admin/groups', adminGroups)
app.route('/api/admin/apps', adminApps)
app.route('/api/admin/audit', adminAudit)
app.route('/api/admin', adminImports) // /api/admin/imports/* and /api/admin/import-leftovers/*
app.all('/api/*', (c) => c.json({ detail: 'Tidak dijumpai.', code: 'not_found' }, 404))

// Errors are always { detail, code? } (docs/API.md §0). Never log request bodies (SPEC §6).
app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ detail: err.message, code: err.code }, err.status)
  if (err instanceof HTTPException) return c.json({ detail: err.message }, err.status)
  console.error(`[error] ${c.req.method} ${c.req.path}:`, err?.stack ?? err)
  return c.json({ detail: 'Ralat pelayan. Cuba lagi.', code: 'server_error' }, 500)
})

// --- Built React app: real files first, then index.html for client-side routes ---
const DIST = join(import.meta.dirname, 'frontend', 'dist')
if (existsSync(DIST)) {
  app.use('*', serveStatic({ root: DIST }))
  app.get('*', serveStatic({ path: join(DIST, 'index.html') }))
}

export default app
