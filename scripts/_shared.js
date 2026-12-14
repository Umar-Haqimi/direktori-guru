// scripts/_shared.js — helpers for the owner scripts (run in the container: `npm run create-owner` / `reset-owner`).
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const consoleOut = { log: (s) => console.log(s), error: (s) => console.error(s) }

export const parse = (args, options) => parseArgs({ args, options, allowPositionals: false, strict: true }).values

/** Run `main` when the file is executed directly (not when a test imports it). */
export async function runCli(metaUrl, main) {
  if (!process.argv[1] || metaUrl !== pathToFileURL(process.argv[1]).href) return
  let code = 1
  try {
    const { db, initDb } = await import('../db.js')
    await initDb()
    code = await main(process.argv.slice(2), { db, out: consoleOut })
  } catch (err) {
    console.error(`Ralat: ${err.message}`)
  }
  process.exit(code)
}

/** The users currently holding direktori:pemilik directly. */
export const ownerHolders = (q) =>
  q.all(
    `SELECT u.id, u.username, u.name, u.status FROM user_roles ur
       JOIN app_roles ar ON ar.id = ur.app_role_id
       JOIN apps a ON a.id = ar.app_id
       JOIN users u ON u.id = ur.user_id
      WHERE a.client_id = 'direktori' AND ar.role_key = 'pemilik' ORDER BY u.id`,
  )
