// routes/launcher.js — /api/launcher: Laman utama tiles (docs/API.md §5, F10).
import { Hono } from 'hono'
import { db } from '../db.js'
import { highestRole } from '../lib/roles.js'
import { requireFull } from '../middleware/auth.js'
import { getUserRoleRows } from '../queries/roles.js'
import { listLaunchableApps } from '../queries/security.js'

const router = new Hono()

router.get('/', requireFull, async (c) => {
  const user = c.get('user')
  const rows = await getUserRoleRows(db, user.id)
  const apps = []
  for (const app of await listLaunchableApps(db)) {
    const role = highestRole(rows, app.clientId) // active apps only, direct ∪ groups
    if (role) apps.push({ ...app, role: { key: role.key, label: role.label } })
  }
  apps.sort((a, b) => a.name.localeCompare(b.name, 'ms'))
  return c.json({ apps, showPasskeyNudge: !user.hasPasskey && !user.passkeyNudgeAt })
})

export default router
