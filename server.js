// server.js — entry point. One Node http server (SPEC §2.1):
//   /oidc/* and /.well-known/openid-configuration → oidc-provider (Koa) — never through Hono (trap 4)
//   everything else → Hono (app.js) via @hono/node-server's getRequestListener
// FROZEN CONTRACT. Exports createServer() so tests can drive the real dispatcher (trap 4 test).
import { createServer as createHttpServer } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import app from './app.js'
import { config } from './config.js'
import { initDb } from './db.js'
import { createProvider } from './oidc/provider.js'

export const isOidcPath = (url = '') =>
  url === '/oidc' || url.startsWith('/oidc/') || url.startsWith('/oidc?') || url.startsWith('/.well-known/openid-configuration')

/** Build the http.Server (not listening). @returns {Promise<{ server, provider }>} */
export async function createServer() {
  await initDb()
  const provider = await createProvider()
  const hono = getRequestListener(app.fetch)
  const oidc = provider?.callback()
  const issuerUrl = new URL(config.issuer)
  const server = createHttpServer((req, res) => {
    if (isOidcPath(req.url)) {
      // No clickjacking of provider pages either (SPEC §6).
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
      // Every URL the provider prints is built from the request (ctx.href), so pin host and scheme to ISSUER:
      // behind Cloudflare → Traefik Node sees http (trap 15). provider.proxy must be true (D-OIDC-9).
      req.headers['x-forwarded-host'] = issuerUrl.host
      req.headers['x-forwarded-proto'] = issuerUrl.protocol.replace(':', '')
      if (!oidc) {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ detail: 'OIDC belum tersedia.' }))
      }
      return oidc(req, res)
    }
    return hono(req, res)
  })
  return { server, provider }
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const { server } = await createServer()
  server.listen(config.port, config.host, () => console.log(`Listening on http://localhost:${config.port} (issuer ${config.issuer})`))
  // Exit promptly on stop/restart — as PID 1 in a container, Node ignores SIGTERM otherwise.
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
}
