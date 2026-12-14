// Shared setup for tests/admin/apps/*. Import FIRST (it sets the environment via tests/auth/helpers.js).
import { db, mkUser, api, login, sha256Hex, roleQ, audits, sessionRows, userRow } from '../../auth/helpers.js'
import { createSession } from '../../../queries/sessions.js'

export { db, mkUser, api, sha256Hex, roleQ, audits, sessionRows, userRow }

/** A full session for a user with the given [[clientId, key]] roles, without going through 2FA. */
export async function sessionFor(roles, o = {}) {
  const user = await mkUser({ roles, ...o })
  const { token } = await createSession(db, { userId: user.id, stage: 'full', amr: ['pwd'] })
  return { user, token }
}

export const admin = () => sessionFor([['direktori', 'pentadbir']])

export const validApp = (o = {}) => ({
  clientId: `app-${Math.random().toString(36).slice(2, 8)}`,
  name: 'Aplikasi Ujian',
  homeUrl: 'https://ujian.example.my/',
  redirectUris: ['https://ujian.example.my/cb'],
  postLogoutRedirectUris: ['https://ujian.example.my/'],
  ...o,
})

export const appRow = (id) => db.get('SELECT * FROM apps WHERE id = ?', [id])
export { login }
