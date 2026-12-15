# Cutover runbook: Kawalan Kelas and Laporan sign in through Direktori Guru

For the operator on the day. Order follows SPEC 5.4: the directory first, then **Kawalan Kelas**, then **Laporan** (a few days later, once Kawalan Kelas is stable).
Hostnames: directory `https://auth.umarh.my`, Kawalan Kelas `https://kelas.umarh.my`, Laporan `https://laporan.umarh.my`. Everything runs on Dokploy behind Cloudflare and Traefik.

Detailed code and import steps are in `docs/MIGRATE-KAWALAN.md` and `docs/MIGRATE-LAPORAN.md`; the shared pattern is in `docs/CLIENT_GUIDE.md`.

Rollback for either app is one environment change: `AUTH_MODE=local` and a redeploy. Local tables are never modified by the switch, so old passwords, passkeys and 2FA work again.

## 0. Roles of the people involved

- **Operator** (Umar): Dokploy, containers, directory Pemilik.
- **A second admin**: a directory Pentadbir who can watch Pengguna and the audit log, and who is not the operator. Create the account early (Pentadbiran → Pengguna).
- **A test teacher** per app with a normal role, and one with the admin role, whose passwords the operator knows.

## 1. Pre-flight checklist (T-7 days to T-1 day)

Directory:

- [ ] Deployed at `https://auth.umarh.my` with `NODE_ENV=production`, and `APP_SECRET`, `ISSUER=https://auth.umarh.my`, `RP_ID=auth.umarh.my`, `ORIGIN=https://auth.umarh.my` set
      (the process refuses to boot without them; `CLIENT_IP_HEADER=cf-connecting-ip` behind Cloudflare). **Never change `RP_ID` later**: it invalidates every directory passkey.
- [ ] `curl -s https://auth.umarh.my/.well-known/openid-configuration` answers, and `curl -s ... | grep -c 'http://'` prints `0` (every URL is https; trap 15).
- [ ] A volume backup of the directory's data exists and a restore has been tried once (Dokploy volume backups, or the school backup plan). `APP_SECRET` is stored somewhere other than that volume
      (without it the stored TOTP secrets cannot be read).
- [ ] The Pemilik exists (section 2) and has TOTP set up. A second Pentadbir exists.
- [ ] Both apps are registered but **not yet active**: `kawalan-kelas` and `laporan` are seeded ("Belum diaktifkan"). Redirect URIs and post-logout URIs are as in `docs/CLIENT_GUIDE.md` section 2.
- [ ] Secrets generated and stored in a password manager (Pentadbiran → Aplikasi → "Jana rahsia", shown once). Not yet put in the apps' environment.
- [ ] Each app's directory-ready version is built, tested on staging with a `*-staging` client (CLIENT_GUIDE section 10), and merged. Local mode checked: login, 2FA, passkey, account pages all still work with `AUTH_MODE=local`.
- [ ] Each app container can reach the directory: in the app's Dokploy Terminal run
      `node -e "fetch('https://auth.umarh.my/.well-known/openid-configuration').then(r=>console.log(r.status))"` and see `200`.
- [ ] A backup of each app's database taken within 24 hours (Kawalan Kelas: Pemilik → backup download `GET /api/owner/backup`, or the volume; Laporan: `GET /api/owner/backup`, or the volume).
- [ ] `APP_SECRET` (Kawalan Kelas) and `APP_SECRET_KEY` (Laporan) are known and unchanged. The export scripts need them.
- [ ] The Malay notices (section 7) are scheduled: first notice at T-3 days.
- [ ] A freeze window is agreed: outside class hours, about 60 minutes per app, with the operator and the second admin present.

## 2. Directory first, then the owner

1. Deploy the directory in Dokploy (domain `auth.umarh.my`, HTTPS through Cloudflare, persistent volume for its database). Check the pre-flight items above.
2. Create the owner **inside the directory container** (Dokploy → the directory app → Terminal, or `docker exec -it <container> sh`):
   ```sh
   npm run create-owner -- --username umar --name "Nama Penuh Umar"
   ```
   It refuses if a Pemilik already exists. It prints a temporary password **once**, valid 7 days.
3. Open `https://auth.umarh.my/log-masuk`, sign in, choose your own password, set up the authenticator app (the Pemilik role requires 2FA) and **save the backup codes** offline. Add a passkey.
4. Break-glass, so it is known before it is needed: `npm run reset-owner` (add `-- --username umar` when there are several owners) resets the owner's password and 2FA and prints a new temporary password. It
   needs shell access to the container, which is why the Dokploy account is part of the security plan.
5. Known limitation (D-GAP-1): **ownership cannot be transferred** through the directory. The Pemilik role is protected and held by exactly one person; the owner cannot grant it to someone else and cannot drop it
   (`last_owner`). Until a transfer endpoint exists, the only supported hand-over is for the successor to take over the existing owner account: the operator runs `reset-owner` in the container and gives them the
   temporary password (with the incumbent's consent), and the successor sets their own password and 2FA. That moves the *account*, not the role: the successor inherits the incumbent's **username and display name**, and the audit trail will keep showing that identity for everything they do (rename it in the directory afterwards if that matters). The reset also **locks the incumbent out** (password, authenticator-app secret and passkeys are all cleared), which is why their consent is needed first. The same holds for `kawalan-kelas:pemilik` and `laporan:owner`.
   Kawalan Kelas's old `POST /api/owner/transfer` stops working in directory mode (404 `directory_mode`) because the role then comes from the directory.
6. Create the other directory admins (Pentadbir). Do not hand-create teachers who will be imported: the import creates and links them.

## 3. Kawalan Kelas

### 3.1 T-1: deploy the directory-ready version in local mode (no visible change)

1. Deploy the Kawalan Kelas version that contains the directory code, with `AUTH_MODE=local` and the `DIRECTORY_*` variables still unset (or set, unused).
2. Verify: sign in with a password, a passkey and a 2FA code; take attendance; open Rekod. The new tables and columns exist (`users.directory_sub`, `sessions.refresh_token_enc`, `directory_pending`).
   `GET https://kelas.umarh.my/api/auth/mode` answers `{"mode":"local",...}`.

### 3.2 Cutover day: freeze, import, switch

1. **Start the freeze** (T-0). Announce in the staff group (section 7, notice B). From now until step 9: no account created, edited, reset or disabled in Kawalan Kelas, no password changes. Attendance
   can continue: it does not touch the data that is exported.
2. In the directory: Pentadbiran → Aplikasi → Kawalan Kelas → check the URIs, "Jana rahsia" if not done, keep the secret.
3. Only when you are ready to run the export in step 4 (container terminal open, the second admin watching): Pentadbiran → Import → Kawalan Kelas → "Kod import baharu"; copy the code. It is valid for 60 minutes, single use, and the freeze window is about the same length, so do not generate it at T-0 or earlier; a code that expires mid-freeze means generating another and repeating the upload.
4. In the Kawalan Kelas container: run the export, upload, "Semak fail", "Sahkan import" (`docs/MIGRATE-KAWALAN.md` section 9, steps 3 and 4). Compare the preview counts with the printed number.
5. Resolve leftovers (Import → "Lihat baki"); read the import summary, and note the teachers listed under "Aplikasi pengesah berubah" for a personal message.
6. **Delete the bundle**: `rm -f /tmp/kawalan-kelas.bundle` in the container, and on any machine you copied it to.
7. In Pentadbiran → Aplikasi → Kawalan Kelas press **"Aktifkan"**. In Dokploy → Kawalan Kelas → Environment set `DIRECTORY_CLIENT_SECRET=<the secret>`, check the other `DIRECTORY_*` values, and set `AUTH_MODE=directory`.
   Press **Redeploy** (Dokploy applies environment changes on the next deployment).
8. **Verify** (section 3.3). If anything fails, go to the rollback (section 3.4).
9. End the freeze. Send notice C.

### 3.3 Verification (do all of them, in this order)

- [ ] `https://kelas.umarh.my/api/auth/mode` says `directory`; discovery and the app's logs show no errors on boot.
- [ ] The first request of any old browser session is answered "Sesi anda telah tamat" and the login page appears (the one-time sign-out).
- [ ] Sign in as the **test guru**: "Log masuk dengan Akaun Sekolah" → directory → back in Kawalan Kelas on the Kehadiran page, with the right name and role.
- [ ] Their previous records are still theirs ("Rekod saya" shows the same count as before the switch).
- [ ] Sign in as the **test admin** (pkhem or ketua): 2FA at the directory, then Hari ini and Akaun (which opens the directory) work.
- [ ] A directory user with no Kawalan Kelas role sees "Anda tiada akses ke aplikasi ini".
- [ ] Open `https://laporan.umarh.my` in the same browser: it is still on its own local login (Laporan has not moved), and Kawalan Kelas login did not break it.
- [ ] Log out from Kawalan Kelas: you land on the home page; signing in again asks for the password (the directory session ended too).
- [ ] Change the test guru's role in the directory: after at most 10 minutes the app shows the new role. Disable the test guru: after at most 10 minutes the session is gone and sign-in is refused.
      (Re-enable afterwards.)
- [ ] Pentadbiran → Log audit shows the sign-ins; the app's logs hold no tokens.
- [ ] Watch for 30 minutes: Dokploy logs of the app and the directory; the second admin tries three real accounts.

Decision rule: **roll back** if teachers cannot sign in for more than 15 minutes after the switch and the cause is not a single account, if the callback keeps failing (`error=failed`) for everyone, or if
records appear missing. A single teacher's problem is fixed in the directory (role, leftover link), not by rolling back.

### 3.4 Rollback (Kawalan Kelas)

1. Dokploy → Kawalan Kelas → Environment: `AUTH_MODE=local`. **Redeploy.** (Leave the `DIRECTORY_*` values in place.)
2. End every session so that nobody keeps a directory-mode session that the directory no longer controls. In the container (SQLite):
   ```sh
   cd /app && node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.env.APP_DB_PATH||'database/data.db');console.log(d.prepare('DELETE FROM sessions').run().changes,'sessions ended')"
   ```
   (MySQL: `DELETE FROM sessions;` with the `mysql` client and the `APP_DB_*` credentials.) Everyone signs in again with the local login.
3. Check: password sign-in, 2FA code, passkey sign-in, attendance. Passwords, passkeys and TOTP in the local tables were never touched.
4. What does not carry back: password changes made at the directory since the switch (teachers use their old password; an admin resets forgotten ones at Akaun); teachers who first appeared after the switch
   have no local password (`'!directory'`): reset theirs at Akaun; roles are whatever the directory last set; `users.disabled` was cleared by every directory sign-in, so re-check the list of disabled accounts.
5. In the directory, "Nyahaktifkan" the Kawalan Kelas app only if the rollback will last more than a day. Tell staff (notice D). Find the cause, fix it on staging, and repeat from 3.2.

## 4. Laporan (a few days later)

Only after Kawalan Kelas has been stable for at least two school days.

1. **T-1:** deploy the directory-ready Laporan with `AUTH_MODE=local`; verify local login, 2FA, passkey, creating a report; `GET https://laporan.umarh.my/api/auth/mode` answers `local`; `users.directory_sub` exists
   and `schema_version` in `meta` is `2`.
2. **Freeze and import** exactly as 3.2 steps 1 to 6, with `docs/MIGRATE-LAPORAN.md` section 9 (container `APP_SECRET_KEY`, `node scripts/export-laporan.js --out /tmp/laporan.bundle`, delete `/tmp/laporan.bundle`).
   Expect the preview to show many teachers as **Dipautkan** or **Digabungkan** because they already came from Kawalan Kelas; review "Kata laluan yang dikekalkan" and "Aplikasi pengesah berubah" carefully.
3. **Switch:** directory "Aktifkan" for Laporan Disiplin; Dokploy → Laporan → Environment `DIRECTORY_CLIENT_SECRET`, `AUTH_MODE=directory` → Redeploy.
4. **Verify**, as 3.3 with Laporan: sign in as a test Pelapor and a test Admin; file a test report and see it attributed correctly; the old reports of a linked teacher are still theirs (`reporter_id` kept);
   a user with no Laporan role is refused; logout ends the directory session (the next sign-in asks for the password again); Kawalan Kelas still works in the same browser (it has its own session and re-checks on its own clock).
5. **Rollback (Laporan):** Dokploy → Laporan → Environment `AUTH_MODE=local` → Redeploy; then end all sessions (`DELETE FROM sessions`, same one-liner as 3.4 step 2); check password, TOTP and passkey login. Laporan has no
   disabled flag, so there is nothing to re-check there. The same "what does not carry back" list applies; a reset is at Akaun (Admin or Pemilik). The username column was widened on MySQL (24 to 32); that is harmless for local mode.

## 5. Freeze-window rules (both apps)

- Frozen: creating, editing, resetting, disabling or deleting accounts in the app being moved; password changes there; role changes there. The reason: the export is a snapshot, and a change made after it is lost
  on the directory side (a changed password would not carry over; a new teacher would have no directory account).
- Not frozen: normal work (attendance, reports).
- If a change was made after the export anyway: after the switch, fix it in the directory (Pengguna → set a temporary password / grant the role); do not re-import unless the whole picture changed. A second import
  of a later bundle is merged by the same rules (D-IMP-1) and shows its own preview.
- Keep the import code to yourself and the shell history clean (`read -rs IMPORT_CODE`).

## 6. After the cutover: cleanup and aftercare

Day 0 to 7:

- [ ] Every day: check Pentadbiran → Log audit for `login.failed` bursts and Dokploy logs for `account_conflict` or `no_access` complaints. Fix each in the directory.
- [ ] Teachers listed under "Aplikasi pengesah berubah" have been told (notice E).
- [ ] The import bundle files are gone from containers and from every laptop. The import codes are used or expired.
- [ ] Take a fresh directory volume backup; store the directory `APP_SECRET`, the break-glass procedure and the client secrets in the password manager.
- [ ] Tell the second admin how disabling a teacher works: Pengguna → the teacher → "Nyahaktifkan akaun". It locks them out of every app within 10 minutes.

Day 30 (N1, only if no rollback happened and no open problem): remove the local auth code from each app. This is the point of no return for the rollback, so confirm with the operator first.
Keep `AUTH_MODE` handling until the code is removed. Remove the local password, TOTP, passkey, account and owner-transfer endpoints, their frontend pages, `lib/passwords.js`, `lib/totp.js`, `lib/webauthn.js` and
the old tables or columns only in a separate, reviewed change. Delete `scripts/export-*.js` from the apps.

Not in scope here: back-channel logout (N2), Kehadiran koko (N3).

## 7. Notices for teachers (Bahasa Melayu)

Send in the school's staff WhatsApp group and on the notice board. Replace the dates.

**A. Notis awal (3 hari sebelum)**

> Salam semua guru. Mulai **[tarikh]**, log masuk ke **Kawalan Kelas** dan kemudian **Laporan** akan menggunakan satu **Akaun Sekolah** sahaja di `auth.umarh.my`.
> Anda **tidak perlu daftar semula**. Nama pengguna dan kata laluan anda yang sedia ada akan terus digunakan.
> Pada hari tersebut, **sistem tidak boleh digunakan kira-kira 1 jam** semasa kerja pemindahan. Kami akan beritahu bila siap.
> Jika anda ada soalan, hubungi **[nama pentadbir]**.

**B. Hari pemindahan (sebelum bermula)**

> Pemindahan Kawalan Kelas ke Akaun Sekolah bermula sekarang. Sila **jangan tukar kata laluan atau akaun** sehingga ada pengumuman seterusnya. Merekod kehadiran boleh diteruskan seperti biasa.

**C. Selesai**

> Kawalan Kelas sudah menggunakan Akaun Sekolah. Cara log masuk:
> 1. Buka `kelas.umarh.my` dan tekan **Log masuk dengan Akaun Sekolah**.
> 2. Masukkan **nama pengguna dan kata laluan yang sama** seperti sebelum ini.
> 3. Jika anda menggunakan aplikasi pengesah (kod 6 digit), **kod itu masih berfungsi**. Guru PK HEM, Ketua dan Pemilik yang belum ada aplikasi pengesah akan diminta menyediakannya sekali sahaja.
> 4. **Kunci laluan (passkey) lama tidak dapat dipindahkan.** Selepas log masuk, anda akan dicadangkan menambah kunci laluan baharu di Akaun Sekolah. Ini pilihan; kata laluan masih boleh digunakan.
> 5. Semua orang dilog keluar sekali sahaja. Sila log masuk semula.
> Lupa kata laluan? Minta pentadbir set semula untuk anda. Jika muncul "Anda tiada akses ke aplikasi ini", hubungi pentadbir.

**D. Jika dipulihkan (rollback)**

> Kami memulihkan Kawalan Kelas kepada cara log masuk lama sementara masalah dibaiki. Sila log masuk dengan **kata laluan lama** anda (sebelum pemindahan). Jika terlupa, minta pentadbir set semula. Kami akan maklumkan tarikh baharu.

**E. Mesej peribadi kepada guru dalam senarai "Aplikasi pengesah berubah"**

> Akaun anda wujud dalam dua aplikasi. Mulai sekarang kod pengesah anda ialah yang daripada **[Kawalan Kelas / Laporan]**. Entri lama dalam aplikasi pengesah anda untuk aplikasi satu lagi tidak lagi berfungsi; anda boleh memadamnya.
> Jika kod tidak diterima, hubungi pentadbir.

**F. Laporan (pemindahan kedua)**: sama seperti C, ganti `kelas.umarh.my` dengan `laporan.umarh.my`, dan tambah: "Jika anda sudah log masuk ke Kawalan Kelas hari ini, anda tidak perlu menaip kata laluan sekali lagi."

**G. Soalan lazim**

> - *Adakah kata laluan saya berubah?* Tidak. Gunakan yang sama.
> - *Kenapa saya dilog keluar?* Sekali sahaja, semasa pemindahan.
> - *Guru yang dilumpuhkan?* Akaun yang dilumpuhkan hilang akses ke semua aplikasi dalam masa 10 minit.
> - *Di mana tukar kata laluan atau tambah kunci laluan?* Di Akaun Sekolah (`auth.umarh.my`) → Keselamatan akaun. Menu profil di setiap aplikasi ada pautannya.

## 8. Quick reference

| action | where |
|---|---|
| create the first owner | directory container: `npm run create-owner -- --username <u> --name "<nama>"` |
| owner locked out | directory container: `npm run reset-owner [-- --username <u>]` |
| generate or rotate a client secret | Pentadbiran → Aplikasi → the app → "Jana rahsia" (rotating kills the app's grants; update `DIRECTORY_CLIENT_SECRET` and redeploy) |
| switch an app | Dokploy → the app → Environment → `AUTH_MODE` → Redeploy |
| export an app's accounts | Kawalan Kelas `node scripts/export-kawalan-kelas.js`, Laporan `node scripts/export-laporan.js`, in the app's container |
| import | Pentadbiran → Import → "Kod import baharu" → upload → "Semak fail" → "Sahkan import" |
| leftovers | Pentadbiran → Import → "Lihat baki" |
| lock a teacher out everywhere | Pentadbiran → Pengguna → the teacher → "Nyahaktifkan akaun" (at most 10 minutes in the apps) |
