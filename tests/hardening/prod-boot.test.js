// SPEC §6 / §9: in production the server refuses to boot without APP_SECRET, ISSUER, RP_ID, ORIGIN (or with http://
// ISSUER / ORIGIN), and boots with a valid environment. Real child processes running `node server.js`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = new URL('../../', import.meta.url).pathname
const TMP = mkdtempSync(join(tmpdir(), 'dg-boot-'))
after(() => rmSync(TMP, { recursive: true, force: true }))

const freePort = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => ok(port))
    })
  })

// db.js reads APP_DB_PATH (a SQLite file) — keep every child away from the repo's database/ folder.
const validEnv = (port) => ({
  PATH: process.env.PATH,
  NODE_ENV: 'production',
  APP_SECRET: randomBytes(32).toString('base64'),
  ISSUER: 'https://auth.example.test',
  RP_ID: 'auth.example.test',
  ORIGIN: 'https://auth.example.test',
  PORT: String(port),
  HOST: '127.0.0.1',
  APP_DB_TYPE: 'sqlite',
  APP_DB_PATH: join(TMP, `boot-${port}.db`),
})

function run(env) {
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (out += d))
  const exited = new Promise((ok) => child.on('exit', (code, signal) => ok({ code, signal, out })))
  return { child, exited, output: () => out }
}

const refusals = [
  ['APP_SECRET missing', { APP_SECRET: undefined }, /Missing required environment variable.*APP_SECRET/s],
  ['ISSUER missing', { ISSUER: undefined }, /Missing required environment variable.*ISSUER/s],
  ['RP_ID missing', { RP_ID: undefined }, /Missing required environment variable.*RP_ID/s],
  ['ORIGIN missing', { ORIGIN: undefined }, /Missing required environment variable.*ORIGIN/s],
  ['APP_SECRET empty', { APP_SECRET: '' }, /Missing required environment variable.*APP_SECRET/s],
  ['APP_SECRET too short', { APP_SECRET: Buffer.from('terlalu-pendek').toString('base64') }, /APP_SECRET must decode.*32 bytes/s],
  ['http:// ISSUER', { ISSUER: 'http://auth.example.test' }, /ISSUER must be an https:\/\/ URL in production/],
  ['http:// ORIGIN', { ORIGIN: 'http://auth.example.test' }, /ORIGIN must be an https:\/\/ URL in production/],
]

for (const [name, patch, message] of refusals) {
  test(`production refuses to boot: ${name}`, async () => {
    const env = { ...validEnv(await freePort()), ...patch }
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]
    const { child, exited } = run(env)
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000)
    const r = await exited
    clearTimeout(timer)
    assert.notEqual(r.code, 0, `exit code (signal ${r.signal})\n${r.out}`)
    assert.ok(r.code !== null, 'exited by itself, not killed')
    assert.match(r.out, message)
    assert.doesNotMatch(r.out, /Listening on/)
    if (env.APP_SECRET) assert.ok(!r.out.includes(env.APP_SECRET), 'APP_SECRET is not printed on refusal')
  })
}

test('production boots with a valid environment: /api/health is ok, then it stops on SIGTERM', async () => {
  const port = await freePort()
  const env = validEnv(port)
  const { child, exited, output } = run(env)
  try {
    let res
    for (let i = 0; i < 100 && !res; i++) {
      try {
        res = await fetch(`http://127.0.0.1:${port}/api/health`)
      } catch {
        if (child.exitCode !== null) assert.fail(`server exited early:\n${output()}`)
        await new Promise((ok) => setTimeout(ok, 100))
      }
    }
    assert.ok(res, `no response:\n${output()}`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.match(output(), /Listening on/)
    assert.ok(!output().includes(env.APP_SECRET), 'APP_SECRET is not printed at boot')
    // OIDC discovery is served with the https issuer even though the request is plain http (trap 15)
    const d = await (await fetch(`http://127.0.0.1:${port}/.well-known/openid-configuration`)).json()
    assert.equal(d.issuer, 'https://auth.example.test')
    assert.ok(!JSON.stringify(d).includes('http://'), 'discovery has no http:// URL')
  } finally {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    await exited
    clearTimeout(timer)
  }
})
