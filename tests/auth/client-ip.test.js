// clientIp: config.clientIpHeader is honoured only when set (D-APP-6). This file runs WITHOUT CLIENT_IP_HEADER.
process.env.NO_IP_HEADER = '1'
delete process.env.CLIENT_IP_HEADER
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { api, config, limits, login, mkUser } = await import('./helpers.js')
const { clientIp } = await import('../../middleware/auth.js')

const fake = (headers, remote) => ({
  req: { header: (n) => headers[n.toLowerCase()] },
  env: remote ? { incoming: { socket: { remoteAddress: remote } } } : {},
})

test('header unset: the socket address wins, a spoofed header is ignored', () => {
  assert.equal(config.clientIpHeader, null)
  assert.equal(clientIp(fake({ 'cf-connecting-ip': '6.6.6.6', 'x-test-ip': '7.7.7.7', 'x-forwarded-for': '8.8.8.8' }, '10.1.2.3')), '10.1.2.3')
  assert.equal(clientIp(fake({}, null)), null)
})

test('spoofed IP headers cannot dodge the per-IP limit when no header is configured', async () => {
  limits.clearLoginLimits()
  const u = await mkUser()
  for (let i = 0; i < 20; i++) await login(`orang.${i}`, 'salah-salah-1', { ip: `1.2.3.${i}` }) // all one (unknown) socket
  assert.equal((await login(u.username, undefined, { ip: '9.9.9.9' })).status, 429)
  assert.ok(api)
})
