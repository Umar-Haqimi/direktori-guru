// lib/errors.js — FROZEN CONTRACT. Stable error codes + Malay messages (docs/API.md §0).
// Throw fail(status, code) from routes; app.js onError turns it into { detail, code }.
import { HTTPException } from 'hono/http-exception'

export const ERRORS = Object.freeze({
  not_authenticated: { status: 401, detail: "Sesi anda telah tamat. Sila log masuk semula." },
  wrong_stage: { status: 403, detail: "Lengkapkan langkah log masuk dahulu." },
  forbidden: { status: 403, detail: "Anda tiada akses ke halaman ini." },
  csrf: { status: 403, detail: "Permintaan ditolak." },
  not_found: { status: 404, detail: "Tidak dijumpai." },
  bad_credentials: { status: 401, detail: "Nama pengguna atau kata laluan salah." },
  locked_out: { status: 429, detail: "Terlalu banyak percubaan. Cuba lagi selepas 15 minit." },
  temp_expired: { status: 401, detail: "Kata laluan sementara telah tamat. Minta pentadbir set semula." },
  bad_totp: { status: 400, detail: "Kod tidak sah atau sudah digunakan." },
  bad_backup_code: { status: 400, detail: "Kod sandaran tidak sah atau sudah digunakan." },
  passkey_failed: { status: 400, detail: "Kunci laluan tidak dapat disahkan. Cuba lagi atau guna kata laluan." },
  bad_password: { status: 400, detail: "Kata laluan semasa salah." },
  weak_password: { status: 422, detail: "Kata laluan mesti sekurang-kurangnya 8 aksara." },
  same_password: { status: 422, detail: "Kata laluan baharu mesti berbeza daripada yang lama." },
  totp_off: { status: 409, detail: "Pengesahan dua langkah belum dihidupkan." },
  totp_already_on: { status: 409, detail: "Pengesahan dua langkah sudah dihidupkan." },
  totp_required_by_role: { status: 409, detail: "Peranan anda memerlukan pengesahan dua langkah. Tambah kunci laluan dahulu sebelum mematikan pengesah." },
  no_access: { status: 403, detail: "Anda tiada akses ke aplikasi ini." },
  interaction_expired: { status: 400, detail: "Permintaan log masuk ini telah tamat. Kembali ke aplikasi dan cuba lagi." },
  username_taken: { status: 409, detail: "Nama pengguna ini sudah digunakan." },
  invalid_username: { status: 422, detail: "Nama pengguna mesti 3–32 aksara: huruf kecil, nombor, titik atau garis bawah." },
  last_owner: { status: 409, detail: "Tidak boleh membuang Pemilik terakhir direktori." },
  self_lockout: { status: 409, detail: "Anda tidak boleh melakukan ini pada akaun anda sendiri." },
  protected_role: { status: 403, detail: "Hanya Pemilik direktori boleh memberi atau menarik peranan ini." },
  protected_taken: { status: 409, detail: "Peranan ini hanya boleh dipegang oleh seorang pengguna." },
  user_disabled: { status: 409, detail: "Akaun ini telah dinyahaktifkan." },
  client_id_taken: { status: 409, detail: "ID klien ini sudah digunakan." },
  bad_redirect_uri: { status: 422, detail: "URI ubah hala mesti https:// yang tepat (atau http://localhost untuk aplikasi pembangunan)." },
  app_no_secret: { status: 409, detail: "Jana rahsia klien dahulu sebelum mengaktifkan aplikasi ini." },
  directory_app_readonly: { status: 403, detail: "Aplikasi Direktori Guru tidak boleh diubah di sini." },
  role_key_taken: { status: 409, detail: "Kunci peranan ini sudah digunakan dalam aplikasi ini." },
  role_in_use: { status: 409, detail: "Peranan ini masih dipegang oleh pengguna atau kumpulan. Tarik balik dahulu." },
  import_code_invalid: { status: 400, detail: "Kod import tidak sah, sudah digunakan atau tamat tempoh." },
  bundle_wrong_app: { status: 400, detail: "Fail ini untuk aplikasi lain." },
  bundle_corrupt: { status: 400, detail: "Fail import rosak atau kod import salah." },
  bundle_already_imported: { status: 409, detail: "Fail ini sudah diimport." },
  leftover_resolved: { status: 409, detail: "Rekod ini sudah diselesaikan." },
  credential_write_refused: { status: 409, detail: "Kelayakan akaun ini tidak boleh diganti oleh import. Muat semula dan cuba lagi." },
  name_taken: { status: 409, detail: "Nama ini sudah digunakan." },
  invalid_name: { status: 422, detail: "Nama tidak boleh kosong." },
  invalid_role: { status: 422, detail: "Peranan tidak sah." },
  csv_invalid: { status: 422, detail: "Fail CSV tidak dapat dibaca." },
})

export class ApiError extends HTTPException {
  constructor(status, code, detail) {
    super(status, { message: detail ?? ERRORS[code]?.detail ?? code })
    this.code = code
  }
}

/** Throw an ApiError. Status defaults to the code's table status. */
export function fail(status, code, detail) {
  if (typeof status === 'string') {
    detail = code
    code = status
    status = ERRORS[code]?.status ?? 400
  }
  throw new ApiError(status, code, detail)
}
