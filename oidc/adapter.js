// oidc/adapter.js — oidc-provider adapter over the `oidc_store` table (D-OIDC-11). One instance per model.
// The `Client` model is not stored: it is read from the `apps` table at request time (D-OIDC-7), so a deactivated
// or edited app takes effect on the next request.
import { db } from '../db.js'
import {
  findClientMetadata,
  storeConsume,
  storeDestroy,
  storeFind,
  storeFindByUid,
  storeFindByUserCode,
  storeRevokeByGrantId,
  storeUpsert,
} from '../queries/oidc.js'

export class DbAdapter {
  constructor(model) {
    this.model = model
  }

  upsert(id, payload, expiresIn) {
    return storeUpsert(db, this.model, id, payload, expiresIn)
  }

  find(id) {
    if (this.model === 'Client') return findClientMetadata(db, id)
    return storeFind(db, this.model, id)
  }

  findByUid(uid) {
    return storeFindByUid(db, this.model, uid)
  }

  findByUserCode(userCode) {
    return storeFindByUserCode(db, this.model, userCode)
  }

  async consume(id) {
    await storeConsume(db, this.model, id)
  }

  async destroy(id) {
    await storeDestroy(db, this.model, id)
  }

  async revokeByGrantId(grantId) {
    await storeRevokeByGrantId(db, this.model, grantId)
  }
}
