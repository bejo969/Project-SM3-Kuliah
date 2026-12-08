# Backend ServiQo v2

Backend API untuk aplikasi ServiQo (Project SM3 Kuliah), sesuai ERD/LRS v2
(19 tabel). Dibangun dengan Node.js + Express + MySQL (Laragon),
database `serviqo`.

## Cara menjalankan

1. Nyalakan **MySQL di Laragon** (klik Start All, pastikan MySQL jalan).
2. Di folder backend ini:

```bash
npm install
node server.js
```

API jalan di `http://localhost:3000`. Cek kesehatan: `GET /api/health`.

Database `serviqo` beserta 19 tabel dan akun demo dibuat **otomatis**
saat server pertama kali jalan (lihat `db.js`). Kalau mau melihat isi
database, buka phpMyAdmin atau HeidiSQL di Laragon dan pilih database
`serviqo`. Koneksi MySQL bisa diubah lewat file `.env` (lihat
`.env.example`): `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
— default-nya sudah sesuai Laragon (`localhost:3306`, user `root`,
tanpa password).

Butuh Node.js 18+.

## File penting

| File | Keterangan |
|---|---|
| `server.js` | Server Express + semua endpoint API (auth, tiket, transaksi, dll.) |
| `db.js` | Koneksi MySQL + skema (19 tabel LRS v2) + migrasi + seed akun demo |
| `schema.sql` | Skema yang sama untuk MySQL (Laragon/phpMyAdmin) — database `serviqo` |
| `panduan_frontend.md` | Cara menyambungkan halaman HTML frontend ke API ini |
| `readme_v2.md` | Dokumentasi lengkap endpoint dan alur |

## Akun demo

| Role | Login | Password |
|---|---|---|
| Admin | `admin@serviqo.com` atau `adminserviqo` | `123` |
| Customer | `customer@serviqo.com` atau `customerserviqo` | `123` |
| Teknisi | `teknisi@serviqo.com` atau `teknisiserviqo` | `123` |

## Login lewat Google

Tombol "Continue with Google" di `login_customer.html` memakai
Google Identity Services dan endpoint `POST /api/auth/google`
(body `{ google_id, email, nama }`). Akun Google yang belum terdaftar
otomatis dibuatkan akun ServiQo (find-or-create), jadi tombol ini sekaligus
berfungsi sebagai pendaftaran. Kolom `User.google_id` menyimpan id akun
Google (`sub` dari ID token Google).

Supaya tombol Google benar-benar jalan, isi dulu `GOOGLE_CLIENT_ID` di
`login_customer.html` (gratis, sekali saja):

1. Buka https://console.cloud.google.com/ lalu buat/pilih project.
2. Menu "APIs & Services" → "Credentials" → "Create Credentials" →
   "OAuth client ID" → Application type "Web application".
3. Di "Authorized JavaScript origins" tambahkan alamat tempat halaman
   dibuka, mis. `http://localhost:5500` (kalau pakai Live Server VS Code).
4. Salin "Client ID" yang muncul (bentuknya `....apps.googleusercontent.com`)
   lalu ganti nilai `GOOGLE_CLIENT_ID` di `login_customer.html`.

Catatan: kolom `User.google_id` sudah ada di diagram ERD/LRS v2 (PDF/HTML/PNG)
— User punya 10 atribut, termasuk `google_id`.

## Auth

- `POST /api/auth/register` — daftar customer baru (tersimpan ke tabel `User`).
- `POST /api/auth/login` — body `{ emailOrUsername, password, role }`, role `admin` / `customer` / `teknisi`. Mengembalikan JWT `token` + `user`.
- `POST /api/auth/google` — login/daftar lewat Google, body `{ google_id, email, nama }`. Cari User berdasarkan `google_id` lalu email; kalau belum ada, buat User baru. Mengembalikan JWT `token` + `user` seperti register.
- `POST /api/auth/forgot-password` — minta token reset (disimpan di `User.reset_token`).
- `POST /api/auth/reset-password` — body `{ token, newPassword }`.
- `GET /api/auth/me` — data akun yang sedang login (header `Authorization: Bearer <token>`).

Frontend di repo ini memanggil API di `http://localhost:3000`, jadi backend
harus sedang jalan saat halaman login/register dibuka.

## Catatan

- Database `serviqo` dibuat otomatis oleh `db.js` saat server pertama kali
  jalan, lengkap dengan 19 tabel dan akun demo. Isi database **tidak**
  ikut masuk repo (yang masuk repo hanya kode + `schema.sql`).
- Jangan commit file `.env` bila ada (dipakai untuk `JWT_SECRET` dan
  konfigurasi database).
