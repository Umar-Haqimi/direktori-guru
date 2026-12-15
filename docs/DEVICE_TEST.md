# Device test checklist (SPEC §7.3, §9)

Manual checks on real devices before cutover. Automated tests cannot cover passkey prompts, authenticator apps,
Safari/Chrome quirks, printing or Malay copy. Do this against the real deployment (`https://auth.umarh.my`), with
**test teachers only**, never real ones.

## How to use this file

- Copy this file's tables into your notes (or edit in place and commit). For each row write `OK`, `FAIL` or `N/A`,
  and put the detail of any `FAIL` in the **Notes** column or in the *Findings* table at the end.
- A device section counts as done when every row is `OK` or an explained `N/A`.
- SPEC §9 requires this checklist done on **Android Chrome** and **iPhone Safari**. The desktop run is for the
  school's staffroom/Chromebook reality.
- Do not paste real passwords, TOTP secrets, backup codes or client secrets into this file.

## Before you start

| Item | Value |
| --- | --- |
| Date | |
| Tester | |
| Build / commit (footer or `git rev-parse --short HEAD`) | |
| Directory address | `https://auth.umarh.my` |
| `/.well-known/openid-configuration` shows only `https://` URLs | ☐ |
| Test owner / admin account (username only) | |
| Test teacher A (role in Kawalan Kelas, no 2FA role) | |
| Test teacher B (holds a `requires_2fa` role, e.g. `pkhem`; no TOTP yet) | |
| Test teacher C (no role in any app) | |
| Kawalan Kelas and Laporan registered, active, and wired to the directory on a **staging** host | ☐ |
| Authenticator app installed: Google Authenticator (also try Microsoft Authenticator once) | ☐ |

Create the three teachers in *Pentadbiran → Pengguna → Tambah guru* and print or copy each slip. Teacher B and C
start with a temporary password so the forced flows below are exercised on every device.

## Devices under test

| Device | OS / version | Browser / version | Screen | Tester |
| --- | --- | --- | --- | --- |
| iPhone | iOS ___ | Safari ___ | ___ | |
| Android phone | Android ___ | Chrome ___ | ___ | |
| Windows PC or Chromebook | ___ | Chrome / Edge ___ | ___ | |

Use a **fresh browser profile** (or private window) per run so no earlier session or cookie helps.

---

## 1. iPhone Safari

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open `/log-masuk`; the page is usable without zooming, keyboard does not hide the button | Fields and *Log masuk* button reachable | | |
| 1.2 | Sign in teacher A with the temporary password | Forced *Tukar kata laluan*; weak password refused with Malay message | | |
| 1.3 | Choose a new password; password manager offers to save it | Lands on *Laman utama* with the Kawalan Kelas tile | | |
| 1.4 | *Keselamatan → Kunci laluan → Tambah*; Face ID / Touch ID prompt appears and succeeds | Passkey listed with a device name | | |
| 1.5 | Cancel the passkey prompt on purpose | Calm Malay message, no error page, can still use the password | | |
| 1.6 | Log out, then sign in with the passkey from `/log-masuk` (no username typed) | Signed in, passkey counts as 2FA (no TOTP step) | | |
| 1.7 | Teacher B: temporary password → new password → forced TOTP setup; scan the QR with Google Authenticator | Code accepted; backup codes shown once | | |
| 1.8 | Log out, sign in teacher B with password + TOTP code | Signed in; wrong code gives Malay error; an already-used code is refused | | |
| 1.9 | Sign in teacher B with a **backup code** instead of TOTP | Signed in; the same backup code refused on a second try | | |
| 1.10 | From a Kawalan Kelas staging page click *Log masuk dengan akaun sekolah* | Redirected to the directory, signs in, returns to the app signed in | | |
| 1.11 | Immediately open Laporan (same browser) | Signed in with **no** second sign-in (SSO) | | |
| 1.12 | Log out of Kawalan Kelas, then reload the directory | Directory session also ended (back at `/log-masuk`) | | |
| 1.13 | Teacher C opens an app tile or an app link | *Tiada akses* page with *Kembali ke …* link; no loop | | |
| 1.14 | Add the site to the Home Screen / revisit after Safari restart | Session behaves (14-day session survives; no blank page) | | |
| 1.15 | Rotate to landscape and back | Layout holds; nothing cut off | | |
| 1.16 | Disable teacher A in *Pentadbiran* while signed in on this phone | Phone is signed out of the directory at once; both apps sign A out within 10 minutes | | |

## 2. Android Chrome

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Open `/log-masuk`; usable without zooming; keyboard does not hide the button | Fields and button reachable | | |
| 2.2 | Sign in teacher A with the temporary password | Forced password change | | |
| 2.3 | Choose a new password; Google Password Manager offers to save | *Laman utama* | | |
| 2.4 | *Keselamatan → Kunci laluan → Tambah*; screen-lock / fingerprint prompt succeeds | Passkey listed | | |
| 2.5 | Cancel the passkey prompt | Calm Malay message, can continue with password | | |
| 2.6 | Log out, sign in with the passkey (offered from the autofill / button) | Signed in with no username typed | | |
| 2.7 | Teacher B: forced TOTP setup; scan the QR with Google Authenticator (and try typing the secret manually once) | Both ways produce accepted codes; backup codes shown once | | |
| 2.8 | Sign in teacher B with password + TOTP | Signed in; used code refused | | |
| 2.9 | Sign in with a backup code | Signed in once; reuse refused | | |
| 2.10 | Kawalan Kelas staging sign-in through the directory | Returns signed in | | |
| 2.11 | Open Laporan right after | Signed in with no second sign-in | | |
| 2.12 | Log out of one app | Directory session also ended | | |
| 2.13 | Disable teacher A in *Pentadbiran* while signed in on this phone | Phone is signed out of the directory at once; both apps sign A out within 10 minutes | | |
| 2.14 | Teacher C: *Tiada akses* | Page and back link correct | | |
| 2.15 | Switch to dark mode in the OS / browser | Pages stay readable (contrast, QR code still scannable) | | |

## 3. Windows PC or Chromebook (desktop Chrome / Edge)

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Sign in with password; forced change works | *Laman utama* | | |
| 3.2 | Register a passkey with Windows Hello (or the Chromebook screen lock); also try a USB security key if the school has one | Passkey listed; name editable | | |
| 3.3 | Sign in with the passkey | Signed in | | |
| 3.4 | Scan the TOTP QR with a phone, enter the code on the desktop | Accepted | | |
| 3.5 | *Keselamatan → Peranti*: this device and the phones appear; end another device | That device is signed out at its next request | | |
| 3.6 | Admin: *Pentadbiran → Pengguna*: search, filter, add, edit, disable/enable, reset password (new slip), reset 2FA | Each works; owner protections refuse removing the last owner | | |
| 3.7 | Admin: roles panel; group-inherited roles shown read-only | Dropdowns and chips correct | | |
| 3.8 | Admin: *Aplikasi*: create a test app, see the secret **once**, rotate it, deactivate it | Old secret stops working; secret never reappears | | |
| 3.9 | Admin: CSV import with a preview containing a bad row | Per-row Malay errors; only valid rows are created; slips print | | |
| 3.10 | Admin: *Import*: code → upload a real bundle from a **staging copy** → preview → confirm; handle one leftover each way (*Pautkan*, *Cipta akaun baharu*, *Abaikan*); upload the same file again | Counts match the export; re-import refused | | |
| 3.11 | Admin: *Log audit* shows the sign-ins, failures, role changes and import above; filters work | Rows present, no secret in any row | | |
| 3.12 | Browser back/forward through the sign-in steps | No broken state; no way to skip a forced step | | |
| 3.13 | Open `/oidc/auth` or `/log-masuk` inside an `<iframe>` (e.g. a local test page) | Refused (frame-ancestors / X-Frame-Options) | | |

## 4. Shared staffroom PC (account switch, D-OIDC-15)

Run on the Windows/Chromebook desktop, in one browser profile, to mimic a shared school PC.

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Teacher A signs in to Kawalan Kelas through the directory, then leaves **without logging out** | A's directory session is live | | |
| 4.2 | Teacher B opens Kawalan Kelas on the same browser | Sees the sign-in page, **not** teacher A's account | | |
| 4.3 | B signs in | Returns to the app as **B**; the app shows B's name and B's role only | | |
| 4.4 | Check the directory (`/`) in the same browser | Shows B, not A | | |
| 4.5 | A's earlier session in the app is not reachable by going Back | Back shows nothing of A's data (re-check, or sign-in page) | | |
| 4.6 | B clicks *Log keluar* in the app | Lands signed out; reopening the app asks for sign-in; directory is signed out too | | |
| 4.7 | Open a new tab and visit an app link: is a stale `/log-masuk?uid=…` from earlier usable? | Expired interaction gives the Malay *Permintaan log masuk ini telah tamat* message, not another user's session | | |
| 4.8 | A signs in on this PC and B signs in on a **different** device at the same time | Neither session ends the other | | |

## 5. Layout at 390 px (phone width)

Check on a real phone, and in desktop DevTools device mode at 390 px wide, for the pages listed.

| # | Page | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | `/log-masuk` (every step: password, TOTP, backup code, forced change, TOTP setup with QR) | No horizontal scroll; buttons ≥ 44 px tall; QR fully visible | | |
| 5.2 | `/` Laman utama with 1, 2 and 6 tiles | Tiles wrap neatly; names not clipped | | |
| 5.3 | `/keselamatan` (passkeys, TOTP, devices) | Cards stack; actions reachable | | |
| 5.4 | `/pentadbiran/pengguna` list and a user's detail with the roles panel | Table becomes cards or scrolls inside its box; dropdowns usable | | |
| 5.5 | `/pentadbiran/aplikasi` and an app's detail (long URIs) | Long redirect URIs wrap or scroll inside the box, not the page | | |
| 5.6 | `/pentadbiran/log-audit` | Filters usable; rows readable | | |
| 5.7 | `/pentadbiran/import` and leftovers | Steps readable; file picker works from the phone | | |
| 5.8 | `/tiada-akses` and `/log-keluar` | Centered, buttons full width | | |

## 6. Printing: slips and backup codes

Print from the real browsers (to PDF and, once, to the school's actual printer).

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Add teacher → print the **slip** (iPhone Share → Print / Android Print / desktop Ctrl+P) | One page; name, username, temporary password, expiry date and the address `auth.umarh.my` are readable; no app chrome (menus) printed | | |
| 6.2 | CSV import → print all slips | One slip per teacher, page breaks do not cut a slip in half | | |
| 6.3 | Reset password → print the new slip | Old password stops working at once | | |
| 6.4 | Print or save the **10 backup codes** after TOTP setup | All ten legible, with a note that each works once; characters easy to tell apart (0/O, 1/l) | | |
| 6.5 | After leaving the slip/backup-code screen, return to it | The temporary password / codes are **not** shown again | | |
| 6.6 | Print preview in dark mode | Prints dark text on white, not white on dark | | |

## 7. Malay copy review

Read every screen aloud as a teacher would. Flag anything stiff, translated-sounding, inconsistent with the apps
(*Kawalan Kelas*, *Laporan Disiplin*) or wrong for the school setting.

| # | Area | Check | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Sign-in | Titles, hints, the failure message (*Nama pengguna atau kata laluan salah.*), lockout (*Terlalu banyak percubaan…*), *Lupa kata laluan?* text | | |
| 7.2 | Forced steps | Temporary password, weak/same password errors, TOTP setup instructions, backup-code warning | | |
| 7.3 | Passkeys | Prompts, cancel message, naming, removal confirmation | | |
| 7.4 | Keselamatan | Section names, TOTP off refused (*Peranan anda memerlukan pengesahan dua langkah…*), devices list | | |
| 7.5 | Tiada akses / Log keluar | Wording and the *Kembali ke …* link | | |
| 7.6 | Pentadbiran | Menus (*Pengguna, Kumpulan, Aplikasi, Log audit, Import*), buttons, empty states, confirmations, role labels | | |
| 7.7 | Error messages | Provoke each: last owner, self lockout, username taken, bad redirect URI, import code invalid, file corrupt/wrong app/already imported | | |
| 7.8 | Slip text | Wording a teacher reads on paper; date format; instructions to sign in and change the password | | |
| 7.9 | Audit log | Action names understandable to a non-technical admin | | |
| 7.10 | Typos, mixed English/Malay, wrong punctuation, inconsistent terms across pages | None left | | |

## 8. Cross-device and cross-app checks (SPEC §7.3)

| # | Check | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Passkey created on `auth.umarh.my` from the phone works on the directory only (not on the apps' hostnames) | Expected: apps never ask for a passkey, they redirect | | |
| 8.2 | Sign in to Kawalan Kelas, then open Laporan | No second sign-in | | |
| 8.3 | Log out of one app | The directory session ended; the other app signs out at its next re-check (≤ 10 min) | | |
| 8.4 | Disable a test teacher | Both apps sign them out within 10 minutes; refresh fails | | |
| 8.5 | Make the directory unreachable for a minute (stop the container) | Apps keep working for the grace period, then show their *unreachable* handling; no one is signed out by mistake | | |
| 8.6 | Wrong clock on the phone (±2 min) | TOTP still accepted (±1 step window); beyond that a clear error | | |

---

## Findings

| # | Device / row | What happened | Severity (blocker / fix soon / nice) | Fixed in |
| --- | --- | --- | --- | --- |
| | | | | |
| | | | | |
| | | | | |

## Sign-off

| Device | Result (all rows OK or explained) | Tester | Date |
| --- | --- | --- | --- |
| iPhone Safari | ☐ done | | |
| Android Chrome | ☐ done | | |
| Windows / Chromebook desktop | ☐ done | | |
| Shared staffroom PC (section 4) | ☐ done | | |
| Malay copy reviewed by a teacher | ☐ done | | |
