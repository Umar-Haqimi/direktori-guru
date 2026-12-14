# Progress

| date | milestone | notes |
|---|---|---|
| 2026-12-14 | M0 research | 4 research agents (oidc-provider, client libs, Kawalan Kelas, Laporan); vectors frozen; DECISIONS.md |
| 2026-12-14 | M1 contracts + skeleton | schema both backends + seed, config, API.md, IMPORT_FORMAT.md, lib stubs, app.js, server.js dispatcher, SPA routes; 5 tests green, build passes |
| 2026-12-14 | W1 (T1–T7) | crypto, WebAuthn, roles/names/bundle libs + all frontend screens merged. T1 retry (symlinks committed, flaky timing test), T5 retry (touch targets, temp pw in mutation cache), T7 retry (pinned Leftover shapes). Contract pins: Leftover resolution/resolvedBy, import history importedBy. Tests: 55 server + 53 frontend green; build passes |
| 2026-12-14 | W2 (T8) | sign-in core merged after 2 retries: opus review found concurrent requests bypassed rate limits (300 parallel TOTP guesses all evaluated), then per-IP overshoot (39/20). Final: per-username single-flight mutex + per-IP failures+in-flight gate with bounded FIFO queue (D-SEC-7). Also: passkey userHandle check, options cap 120/min/IP, rotateSession single-winner. Decisions D-SEC-6/7, D-AUD-1. Follow-up for T16: wake queued IP waiters when the IP locks (they currently wait out the 10 s timeout). Tests: 124 server + 53 frontend |
