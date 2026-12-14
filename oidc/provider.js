// oidc/provider.js — builds the oidc-provider instance (config, routes, TTLs, keys, policy).
// INTERFACE FROZEN: `createProvider()` → Promise<Provider>. Body owned by the OIDC task (SPEC M4).
// Stub: returns null, and server.js answers /oidc/* with 503 until the OIDC task lands.
export async function createProvider() {
  return null
}
