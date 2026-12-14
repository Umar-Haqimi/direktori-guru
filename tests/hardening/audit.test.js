// SPEC §6 release rule: `npm audit --omit=dev` has no high or critical findings, for the server and the frontend
// workspace. Skipped (not failed) when the registry cannot be reached.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'

const ROOT = new URL('../../', import.meta.url).pathname
const NETWORK = /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|network|fetch failed|audit endpoint returned an error|proxy/i

function audit(args) {
  return new Promise((ok) => {
    execFile('npm', ['audit', '--omit=dev', '--json', ...args], { cwd: ROOT, timeout: 90000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => ok({ err, stdout, stderr }))
  })
}

for (const [name, args] of [['server', []], ['frontend workspace', ['-w', 'frontend']]]) {
  test(`npm audit --omit=dev: no high/critical vulnerabilities (${name})`, async (t) => {
    const { err, stdout, stderr } = await audit(args)
    let report
    try {
      report = JSON.parse(stdout)
    } catch {}
    if (!report || report.error) {
      const text = `${stderr}\n${stdout}\n${err?.message ?? ''}`
      if (NETWORK.test(text)) return t.skip('npm registry unreachable')
      assert.fail(`npm audit gave no report:\n${text}`)
    }
    const v = report.metadata.vulnerabilities
    assert.equal(v.high + v.critical, 0, `high/critical findings: ${JSON.stringify(v)}\n${Object.keys(report.vulnerabilities).join(', ')}`)
  })
}
