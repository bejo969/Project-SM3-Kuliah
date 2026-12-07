# Backend ServiQo v2

Backend API untuk aplikasi ServiQo (Project SM3 Kuliah), sesuai ERD/LRS v2
(19 tabel). Dibangun dengan Node.js + Express + SQLite bawaan Node
(`node:sqlite`, tidak perlu MySQL/XAMPP).

## Cara menjalankan

```bash
cd backend
npm install
node server.js
```

API jalan di `http://localhost:3000`. Cek kesehatan: `GET /api/health`.

Butuh Node.js 22+ (untuk `node:sqlite`).

## File penting

| File | Keterangan |
|---|---|
| `server.js` | Server Express + semua endpoint API (auth, tiket, transaksi, dll.) |
| `db.js` | Skema SQLite (19 tabel LRS v2) + seed akun demo |
| `schema.sql` | Skema yang sama untuk MySQL (XAMPP/phpMyAdmin) |
| `panduan_frontend.md` | Cara menyambungkan halaman HTML frontend ke API ini |
| `readme_v2.md` | Dokumentasi lengkap endpoint dan alur |

## Akun demo

| Role | Login | Password |
|---|---|---|
| Admin | `admin@serviqo.com` atau `adminserviqo` | `admin123` |
| Customer | `customer@serviqo.com` atau `customerserviqo` | `customer123` |
| Teknisi | `teknisi@serviqo.com` atau `teknisiserviqo` | `teknisi123` |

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

Catatan: kolom `User.google_id` belum ada di diagram ERD/LRS v2 (PDF/HTML/PNG)
— perlu ditambahkan pada revisi diagram berikutnya.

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

- File database `serviqo.db` dibuat otomatis saat server pertama kali jalan dan
  **tidak** ikut masuk repo (lihat `.gitignore`).
- Jangan commit file `.env` bila ada (dipakai untuk `JWT_SECRET`).
