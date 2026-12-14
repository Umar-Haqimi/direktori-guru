// revokeClient must be called inside the rotate/deactivate transactions. ESM bindings cannot be spied on in
// process, so the assertions live in revoke.spawned.mjs, run under --experimental-test-module-mocks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

test('rotate and deactivate call revokeClient(clientId, { tx })', () => {
  const r = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--no-warnings', '--test', 'tests/admin/apps/revoke.spawned.mjs'], {
    cwd: new URL('../../..', import.meta.url),
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
