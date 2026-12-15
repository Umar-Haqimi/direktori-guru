// Sign-in screens (Log masuk, Tiada akses, Log keluar). Malay only.
export const login = {
  title: 'Log masuk ke akaun sekolah',
  forApp: (name) => `untuk ${name}`,
  subtitle: 'Satu akaun untuk semua aplikasi sekolah.',
  checking: 'Menyemak sesi…',
  passkey: 'Log masuk dengan kunci laluan',
  passkeyCancelled: 'Log masuk dengan kunci laluan dibatalkan. Anda boleh cuba lagi atau guna kata laluan.',
  passkeyFailed: 'Kunci laluan tidak dapat digunakan. Cuba lagi atau guna kata laluan.',
  divider: 'atau',
  username: 'Nama pengguna',
  password: 'Kata laluan',
  submit: 'Log masuk',
  required: 'Masukkan nama pengguna dan kata laluan.',
  forgot: 'Lupa kata laluan? Minta pentadbir set semula untuk anda.',
  finishing: 'Membawa anda kembali ke aplikasi…',
  interactionExpired: 'Permintaan log masuk ini telah tamat. Kembali ke aplikasi dan cuba lagi.',
}

export const totp = {
  title: 'Masukkan kod pengesah',
  subtitle: 'Buka aplikasi pengesah di telefon anda dan masukkan kod 6 digit.',
  codeLabel: 'Kod pengesah',
  hint: 'Kod bertukar setiap 30 saat.',
  submit: 'Sahkan',
  invalid: 'Masukkan kod 6 digit.',
  useBackup: 'Guna kod sandaran',
  useApp: 'Guna aplikasi pengesah',
  backupTitle: 'Masukkan kod sandaran',
  backupSubtitle: 'Setiap kod sandaran hanya boleh digunakan sekali.',
  backupLabel: 'Kod sandaran',
  backupPlaceholder: 'xxxx-xxxx',
  backupInvalid: 'Masukkan kod sandaran anda.',
  notYou: 'Bukan anda? Mula semula',
}

export const change = {
  title: 'Pilih kata laluan anda sendiri',
  subtitle: 'Kata laluan sementara hanya untuk log masuk pertama.',
  next: 'Kata laluan baharu',
  hint: 'Sekurang-kurangnya 8 aksara.',
  confirm: 'Sahkan kata laluan baharu',
  submit: 'Simpan kata laluan',
  tooShort: 'Kata laluan mesti sekurang-kurangnya 8 aksara.',
  mismatch: 'Kedua-dua kata laluan tidak sama.',
}

export const setup = {
  title: 'Sediakan pengesah dua langkah',
  subtitle: 'Peranan anda memerlukan pengesahan dua langkah sebelum anda boleh meneruskan.',
  step1: 'Imbas kod QR ini dengan aplikasi pengesah (Google Authenticator, Microsoft Authenticator atau seumpamanya).',
  qrAlt: 'Kod QR untuk aplikasi pengesah',
  manual: 'Tidak dapat mengimbas? Masukkan kunci ini:',
  step2: 'Masukkan kod 6 digit yang dipaparkan',
  submit: 'Sahkan dan aktifkan',
  loading: 'Menyediakan kod QR…',
  codesTitle: 'Simpan kod sandaran anda',
  codesBody: 'Kod ini hanya dipaparkan sekali. Gunakannya jika telefon anda hilang. Setiap kod hanya boleh digunakan sekali.',
  copyAll: 'Salin semua',
  print: 'Cetak',
  proceed: 'Teruskan',
  printTitle: 'Kod sandaran Direktori Guru',
}

export const noAccess = {
  title: 'Tiada akses',
  body: (app) => `Akaun anda belum diberi akses ke ${app}. Minta pentadbir aplikasi itu.`,
  fallbackApp: 'aplikasi ini',
  home: 'Kembali ke laman utama',
  backToApp: (app) => `Kembali ke ${app}`,
}

export const logout = {
  working: 'Mengeluarkan anda…',
  title: 'Anda telah log keluar',
  body: 'Sesi akaun sekolah anda telah ditamatkan pada peranti ini.',
  again: 'Log masuk semula',
}

export const shell = {
  profileOpen: 'Menu akaun',
  loggedOut: 'Anda telah log keluar.',
}
