// Shared interface copy (Malay). Frozen contract: every page may import it; add area-specific copy in
// copy/<area>.js (auth.js, home.js, security.js — sign-in lane; admin.js — admin lane; import.js — import lane).

export const app = {
  name: 'Direktori Guru',
  accountName: 'Akaun Sekolah',
  loading: 'Memuatkan…',
  retry: 'Cuba lagi',
  cancel: 'Batal',
  close: 'Tutup',
  save: 'Simpan',
  saved: 'Disimpan.',
  back: 'Kembali',
  copy: 'Salin',
  copied: 'Disalin.',
  print: 'Cetak',
  genericError: 'Ralat pelayan. Cuba lagi.',
  network: 'Tiada sambungan ke pelayan. Semak internet anda dan cuba lagi.',
  sessionExpired: 'Sesi anda telah tamat. Sila log masuk semula.',
  forbidden: 'Anda tiada akses ke halaman ini.',
  menu: 'Menu',
  openMenu: 'Buka menu',
  skip: 'Langkau ke kandungan',
  logout: 'Log keluar',
  home: 'Laman utama',
  security: 'Keselamatan akaun',
  admin: 'Pentadbiran',
}

// Shared by PasswordInput (show/hide toggle).
export const common = {
  show: 'Papar',
  hide: 'Sorok',
  showLabel: 'Papar kata laluan',
  hideLabel: 'Sorok kata laluan',
}

// Every server `detail` code the UI may need to turn into a sentence. The server sends Malay
// sentences in `detail` for user-facing errors (docs/API.md); these are the canonical strings.
export const errors = {
  badCredentials: 'Nama pengguna atau kata laluan salah.',
  lockedOut: 'Terlalu banyak percubaan. Cuba lagi selepas 15 minit.',
  tempExpired: 'Kata laluan sementara telah tamat. Minta pentadbir set semula.',
  badTotp: 'Kod tidak sah atau sudah digunakan.',
  passkeyCancelled: 'Log masuk dengan kunci laluan dibatalkan.',
  passkeyUnsupported: 'Pelayar ini tidak menyokong kunci laluan. Log masuk dengan kata laluan.',
  noAccess: 'Anda tiada akses ke aplikasi ini.',
  importCodeInvalid: 'Kod import tidak sah, sudah digunakan atau tamat tempoh.',
  bundleWrongApp: 'Fail ini untuk aplikasi lain.',
  bundleCorrupt: 'Fail import rosak atau kod import salah.',
}
