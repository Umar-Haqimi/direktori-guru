// Import FIRST in a test file that wants an https ISSUER (behind a TLS-terminating proxy), before helpers.js.
process.env.OIDC_TEST_HTTPS = '1'
