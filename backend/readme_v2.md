# Backend ServiQo v2 — Sesuai LRS/ERD (19 Tabel)

Backend Node.js + Express + SQLite bawaan Node untuk Project SM3 Kuliah ServiQo.
Dibuat dari LRS/ERD di `Peoject_LRS.pdf` dan `Peoject_ERD.pdf` — bukan tebakan dari
frontend saja seperti v1.

## 1. Ringkasan 19 tabel (sesuai LRS)

| No | Tabel | Kunci utama | Keterangan |
|---|---|---|---|
| 1 | User | id_user | Pelanggan (customer). Login pakai email ATAU username. |
| 2 | Admin | id_admin | Login pakai email ATAU username (kolom email ditambah di ERD/LRS v2). |
| 3 | Teknisi | id_teknisi | Nama, no_hp, keahlian. |
| 4 | Konsultasi | id_konsultasi | FK id_user. Kanal: WhatsApp / Instagram / Messenger / Telepon. |
| 5 | Perangkat | id_perangkat | FK id_user. Jenis, merek, model, no_seri. |
| 6 | Tiket_Servis | id_tiket | FK id_user, id_perangkat, id_admin (boleh kosong), id_teknisi (boleh kosong). |
| 7 | Estimasi | id_estimasi | FK id_tiket. Diagnosis, biaya, waktu_hari, status_persetujuan. |
| 8 | Suku_Cadang | id_suku_cadang | Nama, harga, stok. |
| 9 | Detail_Perbaikan | id_tiket + id_suku_cadang | Composite PK. Jumlah, subtotal. |
| 10 | Pengadaan | id_pengadaan | FK id_suku_cadang, id_admin. Supplier, jumlah, tanggal. |
| 11 | Quality_Control | id_qc | FK id_tiket. Hasil: Lulus / Tidak Lulus. |
| 12 | Riwayat_Status | id_riwayat | FK id_tiket. Status, tanggal, keterangan. |
| 13 | Notifikasi | id_notifikasi | FK id_tiket. Pesan, tanggal. |
| 14 | Pembayaran_Servis | id_bayar_servis | FK id_tiket, id_admin. Metode, jumlah, status. |
| 15 | Produk | id_produk | Nama, kategori, harga, stok, deskripsi. |
| 16 | Transaksi | id_transaksi | FK id_user. Total, status. |
| 17 | Detail_Transaksi | id_transaksi + id_produk | Composite PK. Jumlah, harga, subtotal. |
| 18 | Pembayaran_Produk | id_bayar_produk | FK id_transaksi, id_admin. Metode, jumlah, bukti_bayar, status_verifikasi. |
| 19 | Pengiriman | id_pengiriman | FK id_transaksi. Kurir, no_resi, alamat_kirim, tgl_kirim, tgl_terima. |

Di SQLite, `ENUM` diubah jadi `TEXT CHECK`, `DECIMAL(12,2)` jadi `NUMERIC`,
`DATETIME`/`DATE` jadi `TEXT` (format ISO). Foreign key ditegakkan dengan
`PRAGMA foreign_keys = ON` di `db.js`.

## 2. Penyesuaian dari LRS (penting — jangan dihapus diam-diam)

Frontend dan LRS tidak 100% cocok. Supaya semua fitur bisa jalan, ada 2 penyesuaian:

**Penyesuaian 1 — tabel User ditambah kolom `username` (VARCHAR 50, UNIQUE).**
LRS User tidak punya username, tapi `register.html` meminta username. Tanpa kolom
ini register tidak bisa jalan. Login customer boleh pakai email ATAU username.

**Penyesuaian 2 — tabel Teknisi ditambah `email`, `username`, dan `password`.**
LRS Teknisi hanya punya nama, no_hp, dan keahlian — tidak bisa login. Padahal
`login_teknisi.html` meminta email/username + password. Tiga kolom ini ditambahkan
agar login teknisi bisa jalan.

**Penyesuaian 3 (kecil) — tabel User ditambah `reset_token` dan `reset_token_expires`.**
Dipakai endpoint lupa password. Kalau dosen tidak setuju ada kolom tambahan, token
bisa dipindah ke memori server — tapi data token hilang setiap server restart.

Semua penyesuaian ditandai komentar `-- PENYESUAIAN` di `schema.sql` dan `db.js`.

## 3. Cara jalan di VS Code

1. Install **Node.js LTS versi 22 atau lebih baru** dari https://nodejs.org.
   Cek di terminal VS Code: `node -v` (harus v22+).
2. Buka folder project di VS Code, copy folder `serviqo-backend-v2` ke dalamnya.
3. Di terminal VS Code:
   ```
   cd serviqo-backend-v2
   npm install
   cp .env.example .env
   ```
   Di Windows (PowerShell): `copy .env.example .env`
4. Jalankan server:
   ```
   npm run dev
   ```
   Kalau berhasil: `ServiQo backend v2 jalan di http://localhost:3000`
5. Tes di browser: http://localhost:3000/api/health — harus muncul `{"status":"ok",...}`.

Biarkan terminal backend tetap jalan selama testing frontend.

### Akun demo (dibuat otomatis saat server pertama jalan)

| Role | Login | Password |
|---|---|---|
| admin | username `adminserviqo` | admin123 |
| customer | `customer@serviqo.com` atau `customerserviqo` | customer123 |
| teknisi | `teknisi@serviqo.com` atau `teknisiserviqo` | teknisi123 |

Password disimpan sebagai hash bcrypt di database, bukan teks biasa.

## 4. Cara import schema.sql ke MySQL / XAMPP

Kalau dosen minta database MySQL (bukan SQLite), file `schema.sql` sudah lengkap:

1. Jalankan Apache + MySQL di XAMPP.
2. Buka phpMyAdmin -> tab **Import** -> pilih `schema.sql` -> **Go**.
   Atau lewat terminal: `mysql -u root < schema.sql`
3. Database `serviqo` + 19 tabel langsung terbentuk.

**Perhatian:** password seed di `schema.sql` adalah placeholder bcrypt, bukan hash
valid. Ganti dengan hash bcrypt asli (cara membuat: `node -e "console.log(require('bcryptjs').hashSync('admin123', 10))"`).
Kalau memakai backend Node ini, tidak perlu import seed dari `schema.sql` — jalankan
saja `npm run dev`, akun demo langsung bisa login karena `db.js` membuat hash asli.

Untuk memakai MySQL beneran dari backend Node (bukan SQLite), perlu ganti `db.js`
dengan driver `mysql2` dan ubah query — beri tahu saya kalau dosen mewajibkan itu.

## 5. Daftar endpoint

Base URL: `http://localhost:3000`. Semua endpoint (kecuali health, register,
login, forgot/reset) wajib header `Authorization: Bearer <token>`.

| Method | Endpoint | Role | Keterangan |
|---|---|---|---|
| GET | /api/health | — | Cek server hidup |
| POST | /api/auth/register | — | Daftar User (customer) |
| POST | /api/auth/login | — | Login, body: emailOrUsername, password, role |
| POST | /api/auth/forgot-password | — | Minta token reset (User saja) |
| POST | /api/auth/reset-password | — | Reset password pakai token |
| GET | /api/auth/me | login | Data akun yang login |
| POST | /api/konsultasi | customer | Buat konsultasi |
| GET | /api/konsultasi | admin/customer | Admin semua, customer miliknya |
| PATCH | /api/konsultasi/:id/status | admin | Ubah status konsultasi |
| POST | /api/perangkat | customer | Daftarkan perangkat |
| GET | /api/perangkat | customer/admin | Perangkat milik customer |
| GET | /api/perangkat/:id | login | Detail perangkat |
| POST | /api/tiket | customer | Buat tiket (otomatis riwayat + notifikasi) |
| GET | /api/tiket | login | Filter by role (+ `?status=`) |
| GET | /api/tiket/:id | login | Detail + estimasi + perbaikan + QC + riwayat + bayar |
| PATCH | /api/tiket/:id/assign | admin | Tugaskan teknisi |
| PATCH | /api/tiket/:id/status | admin/teknisi | Ubah status (+ riwayat + notifikasi, Selesai isi tgl_selesai) |
| POST | /api/tiket/:id/estimasi | admin/teknisi | Buat estimasi |
| GET | /api/tiket/:id/estimasi | login | Lihat estimasi tiket |
| PATCH | /api/estimasi/:id/setuju | customer | Setujui / tolak estimasi |
| GET | /api/suku-cadang | login | Daftar suku cadang |
| POST | /api/suku-cadang | admin | Tambah suku cadang |
| PATCH | /api/suku-cadang/:id/stok | admin | Ubah stok (`{stok}` / `{tambah}`) |
| POST | /api/tiket/:id/detail-perbaikan | admin/teknisi | Pakai suku cadang (cek stok, subtotal otomatis) |
| POST | /api/pengadaan | admin | Beli stok (stok otomatis bertambah) |
| GET | /api/pengadaan | admin | Daftar pengadaan |
| POST | /api/tiket/:id/qc | admin/teknisi | Catat QC (Lulus / Tidak Lulus) |
| GET | /api/tiket/:id/qc | login | Lihat QC tiket |
| POST | /api/tiket/:id/bayar | customer/admin | Bayar servis |
| GET | /api/tiket/:id/bayar | login | Lihat pembayaran servis |
| GET | /api/produk | login | Daftar produk |
| POST | /api/produk | admin | Tambah produk |
| GET | /api/produk/:id | login | Detail produk |
| POST | /api/transaksi | customer | Beli produk (items, total + stok otomatis) |
| GET | /api/transaksi | customer/admin | Daftar transaksi |
| GET | /api/transaksi/:id | customer/admin | Detail + bayar + pengiriman |
| POST | /api/transaksi/:id/bayar | customer | Bayar produk (bukti_bayar) |
| PATCH | /api/bayar-produk/:id/verifikasi | admin | Terverifikasi / Ditolak |
| POST | /api/transaksi/:id/pengiriman | admin | Buat pengiriman |
| PATCH | /api/pengiriman/:id/status | admin | Ubah status pengiriman |
| GET | /api/notifikasi | login | Notifikasi tiket (filter by role) |

Semua balasan JSON berbentuk `{ message, ... }`. Error memakai status HTTP yang
benar: 400 (input salah), 401 (belum login / password salah), 403 (role tidak
berhak / bukan milik Anda), 404 (tidak ditemukan), 409 (duplikat / sudah ada).

## 6. Contoh alur utama (curl)

Ganti `TOKEN_...` dengan token dari hasil login. Simpan token tiap login, misal:
`TOKEN_CUST=$(curl -s -X POST localhost:3000/api/auth/login -H "Content-Type: application/json" -d '{"emailOrUsername":"customer@serviqo.com","password":"customer123","role":"customer"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")`

### Alur servis: register -> login -> perangkat -> tiket -> assign -> estimasi -> setuju -> perbaikan -> QC -> bayar

```bash
# 1. Register user baru
curl -X POST localhost:3000/api/auth/register -H "Content-Type: application/json" \
  -d '{"nama":"Budi","email":"budi@mail.com","username":"budi123","no_hp":"08123456789","alamat":"Jakarta","password":"rahasia123"}'

# 2. Login customer, admin, teknisi (masing-masing simpan tokennya)
curl -X POST localhost:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"emailOrUsername":"budi@mail.com","password":"rahasia123","role":"customer"}'
curl -X POST localhost:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"emailOrUsername":"adminserviqo","password":"admin123","role":"admin"}'
curl -X POST localhost:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"emailOrUsername":"teknisi@serviqo.com","password":"teknisi123","role":"teknisi"}'

# 3. Customer buat perangkat (id_perangkat = 1)
curl -X POST localhost:3000/api/perangkat -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"jenis":"Laptop","merek":"Asus","model":"VivoBook 14","no_seri":"SN12345"}'

# 4. Customer buat tiket (id_tiket = 1)
curl -X POST localhost:3000/api/tiket -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"id_perangkat":1,"keluhan":"Laptop mati total, tidak bisa dinyalakan"}'

# 5. Admin assign teknisi (id_teknisi = 1)
curl -X PATCH localhost:3000/api/tiket/1/assign -H "Authorization: Bearer $TOKEN_ADMIN" -H "Content-Type: application/json" \
  -d '{"id_teknisi":1}'

# 6. Teknisi buat estimasi
curl -X POST localhost:3000/api/tiket/1/estimasi -H "Authorization: Bearer $TOKEN_TEKNISI" -H "Content-Type: application/json" \
  -d '{"hasil_diagnosis":"Motherboard rusak, perlu ganti IC power","biaya":850000,"waktu_hari":3}'

# 7. Customer setujui estimasi (id_estimasi = 1)
curl -X PATCH localhost:3000/api/estimasi/1/setuju -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"persetujuan":"Disetujui"}'

# 8. Teknisi tambah suku cadang ke perbaikan (stok berkurang otomatis)
curl -X POST localhost:3000/api/tiket/1/detail-perbaikan -H "Authorization: Bearer $TOKEN_TEKNISI" -H "Content-Type: application/json" \
  -d '{"id_suku_cadang":1,"jumlah":1}'

# 9. Teknisi QC lulus, lalu ubah status jadi Selesai (tgl_selesai terisi otomatis)
curl -X POST localhost:3000/api/tiket/1/qc -H "Authorization: Bearer $TOKEN_TEKNISI" -H "Content-Type: application/json" \
  -d '{"hasil":"Lulus","catatan":"Semua fungsi normal setelah perbaikan"}'
curl -X PATCH localhost:3000/api/tiket/1/status -H "Authorization: Bearer $TOKEN_TEKNISI" -H "Content-Type: application/json" \
  -d '{"status":"Selesai"}'

# 10. Customer bayar servis
curl -X POST localhost:3000/api/tiket/1/bayar -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"metode":"Transfer Bank","jumlah":850000}'

# 11. Lihat detail tiket lengkap
curl localhost:3000/api/tiket/1 -H "Authorization: Bearer $TOKEN_CUST"
```

### Alur beli produk: transaksi -> bayar -> verifikasi -> pengiriman

```bash
# 1. Lihat produk (sudah ada 2 produk contoh dari seed)
curl localhost:3000/api/produk -H "Authorization: Bearer $TOKEN_CUST"

# 2. Customer buat transaksi (id_transaksi = 1, total dihitung server)
curl -X POST localhost:3000/api/transaksi -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"items":[{"id_produk":1,"jumlah":2}]}'

# 3. Customer bayar (id_bayar_produk = 1)
curl -X POST localhost:3000/api/transaksi/1/bayar -H "Authorization: Bearer $TOKEN_CUST" -H "Content-Type: application/json" \
  -d '{"metode":"Transfer Bank","jumlah":150000,"bukti_bayar":"bukti-transfer-budi.jpg"}'

# 4. Admin verifikasi pembayaran
curl -X PATCH localhost:3000/api/bayar-produk/1/verifikasi -H "Authorization: Bearer $TOKEN_ADMIN" -H "Content-Type: application/json" \
  -d '{"status_verifikasi":"Terverifikasi"}'

# 5. Admin buat pengiriman
curl -X POST localhost:3000/api/transaksi/1/pengiriman -H "Authorization: Bearer $TOKEN_ADMIN" -H "Content-Type: application/json" \
  -d '{"kurir":"JNE","no_resi":"JNE123456789","alamat_kirim":"Jl. Merdeka No. 10, Jakarta"}'

# 6. Admin ubah status pengiriman jadi Diterima
curl -X PATCH localhost:3000/api/pengiriman/1/status -H "Authorization: Bearer $TOKEN_ADMIN" -H "Content-Type: application/json" \
  -d '{"status":"Diterima"}'
```

## 7. Cara sambung frontend

Frontend HTML lama masih memakai cek hardcoded (`admin123` dll). Ganti dengan
`fetch()` ke `http://localhost:3000`. Contoh lengkap per file ada di
`panduan_frontend.md`. Intinya:

```js
const res = await fetch("http://localhost:3000/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ emailOrUsername: email, password: passwordValue, role: "customer" })
});
const data = await res.json();
if (!res.ok) { setMessage(data.message); return; }
localStorage.setItem("serviqo_token", data.token);
localStorage.setItem("serviqo_user", JSON.stringify(data.user));
window.location.href = "dashboard_customer.html";
```

Untuk admin ganti `role: "admin"`, untuk teknisi `role: "teknisi"`. Token disimpan
di `localStorage` lalu dikirim di setiap request berikutnya sebagai header
`Authorization: Bearer <token>`.

## 8. Struktur folder v2

```
serviqo-backend-v2/
├── server.js              — semua endpoint (auth, tiket, transaksi, dll)
├── db.js                  — 19 tabel SQLite + seed akun/produk/suku cadang
├── schema.sql             — query MySQL lengkap untuk XAMPP/phpMyAdmin
├── package.json           — express, bcryptjs, jsonwebtoken, cors, dotenv
├── .env.example           — contoh config (copy jadi .env)
├── readme_v2.md           — file ini
└── panduan_frontend.md    — potongan fetch siap tempel per file HTML
```
