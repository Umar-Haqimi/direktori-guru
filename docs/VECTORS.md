# Golden test vectors (`tests/vectors/`)

Frozen inputs; tests must use them as-is. Regenerate only by re-running the steps below and recording why.

| file | what | how it was made |
|---|---|---|
| `kawalan-kelas.json` | PHC of `Ujian-Kata-Laluan-123!` (m=19456,t=2,p=1) and the at-rest TOTP form of `JBSWY3DPEHPK3PXP` with `APP_SECRET` given | Kawalan Kelas @12c8883 own `hashPassword` + `encrypt(…, totpKey())`, run from a read-only clone; round trip verified with its own `verifyPassword`/`decrypt` |
| `laporan.json` | PHC (m=65536,t=3,p=1) and `v1:` colon TOTP form with `APP_SECRET_KEY` = base64(0x00..0x1f) | Laporan @e02cd2d own `hashPassword` + `encryptSecret`; round trip verified |
| `totp-rfc6238.json` | RFC 6238 Appendix B SHA-1 8-digit vectors + one 6-digit vector (t=1700000000 s → `921300`) | RFC text; 6-digit value cross-checked with a standalone `node:crypto` HOTP |
| `bundle.json` | a `direktori-import/1` file encrypted with a fixed code, salt (00..0f) and IV (a0..ab); a copy with one ciphertext byte flipped; the plaintext; sha256 of the file | `node:crypto` directly from `docs/IMPORT_FORMAT.md` §3 (independent of `lib/bundle.js`) |
| `names.json` | name pairs that must / must not link (trap 8) | hand-written from SPEC §7.1 |

Required checks (SPEC §7.1, §9):
- the directory's `verifyPassword` accepts both PHC strings; `needsRehash` is true for Kawalan Kelas (m=19456,t=2) and
  false for Laporan (its m=65536,t=3,p=1 equals the directory defaults, D-SEC-1);
- the export script's decryptors turn both `totp_encrypted` values back into `JBSWY3DPEHPK3PXP`;
- `decryptBundle(file, code, { expectedApp: 'kawalan-kelas' })` deep-equals `plaintext`; `tampered_file` → `bundle_corrupt`;
  `expectedApp: 'laporan'` → `bundle_wrong_app`; `encryptBundle(plaintext, code, { salt, iv })` reproduces `file` byte-for-byte;
- `namesMatch` is true for every `must_link` pair and false for every `must_not_link` pair.
