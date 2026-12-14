// lib/roles.js — THE place that decides effective roles, 2FA requirement and management rights (SPEC §5.2).
// Pure: input is RoleRow[] from queries/roles.js. Body owned by the lib-domain task.
import { todo } from './_stub.js'

/**
 * RoleRow = { appId, clientId, appActive, roleId, key, label, rank, requires2fa, managesApp, protected,
 *             source: 'direct'|'group', groupId?: number, groupName?: string }
 * Every ACTIVE account implicitly holds direktori:pengguna (pass { userActive }).
 */

/** Roles in one client, deduped by key, highest rank first. [{ key, label, rank, requires2fa, managesApp, protected, sources }] */
export const effectiveRoles = todo('effectiveRoles') // (rows, clientId, { userActive = true } = {})
/** Highest-rank role in the client, or null. */
export const highestRole = todo('highestRole') // (rows, clientId, opts?)
/** Every client_id where the user has ≥1 role (includes 'direktori' for active users). */
export const clientsWithRoles = todo('clientsWithRoles') // (rows, opts?) => string[]
/** True if any held role (any app, active apps only) has requires_2fa. */
export const requires2fa = todo('requires2fa') // (rows) => boolean
/** Holds direktori:pentadbir or direktori:pemilik. */
export const isDirectoryAdmin = todo('isDirectoryAdmin') // (rows) => boolean
/** Holds direktori:pemilik. */
export const isOwner = todo('isOwner') // (rows) => boolean
/** client_ids (excluding 'direktori') where the user holds a manages_app role. */
export const managedClientIds = todo('managedClientIds') // (rows) => string[]
/** May the actor see the admin area at all (directory admin or manager of ≥1 app)? */
export const canUseAdminArea = todo('canUseAdminArea') // (rows) => boolean
/**
 * May the actor set a role in this client? role = the AppRole being granted/revoked (or null = clearing).
 * Directory admins: any non-protected role in any app. direktori:pemilik: protected roles too.
 * App managers: non-protected roles in their managed apps only.
 * @returns {{ ok: true } | { ok: false, code: 'forbidden'|'protected_role' }}
 */
export const canSetRole = todo('canSetRole') // (actorRows, clientId, role)
