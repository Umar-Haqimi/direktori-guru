// oidc/keys.js — signing keys in `signing_keys`, encrypted with config.keys.signingKeys (D-OIDC-13).
// Generated on first boot; rotation (N4) = insert a new key, retire the old (retired keys stay published).
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { config } from '../config.js'
import { db } from '../db.js'
import { decrypt, encrypt } from '../lib/secrets.js'
import { insertSigningKey, listSigningKeys } from '../queries/oidc.js'

function generate() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const kid = `dg-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
  return { ...privateKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }
}

/** @returns {Promise<{ keys: object[] }>} the `jwks` option: newest active key first (it signs), retired keys after. */
export async function loadJwks() {
  let rows = await listSigningKeys(db)
  if (!rows.some((r) => !r.retired_at)) {
    const jwk = generate()
    await db.transaction(async (tx) => {
      // re-check inside the transaction so two boots cannot both create the first key
      if (!(await listSigningKeys(tx)).some((r) => !r.retired_at)) {
        await insertSigningKey(tx, { kid: jwk.kid, jwkEnc: encrypt(JSON.stringify(jwk), config.keys.signingKeys) })
      }
    })
    rows = await listSigningKeys(db)
  }
  const active = rows.filter((r) => !r.retired_at)
  const retired = rows.filter((r) => r.retired_at)
  const keys = [...active, ...retired].map((r) => {
    try {
      return JSON.parse(decrypt(r.jwk_enc, config.keys.signingKeys))
    } catch {
      throw new Error('Kunci tandatangan OIDC tidak dapat dibaca. Adakah APP_SECRET telah berubah?')
    }
  })
  return { keys }
}
