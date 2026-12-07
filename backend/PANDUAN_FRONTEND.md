# Panduan Sambung Frontend ke Backend v2

Pastikan backend sudah jalan dulu: `cd serviqo-backend-v2 && npm run dev`
(API di `http://localhost:3000`). Semua potongan di bawah ini siap tempel,
menggantikan cek login hardcoded lama (`123` / `123` / `123`).

> **PENTING — contoh cek hardcoded di bawah ini adalah KODE LAMA yang sudah
> tidak dipakai.** Setiap blok yang ditandai `HAPUS: cek hardcoded lama`
> adalah kode lama yang harus dihapus dari halaman HTML dan diganti dengan
> `fetch` ke backend (sesuai potongan pengganti di bawahnya). Jangan
> menempelkan kembali cek hardcoded itu — login sekarang dicek ke database
> MySQL `serviqo` lewat API, bukan di JavaScript halaman.

Aturan umum:
- Setelah login berhasil, simpan token: `localStorage.setItem("serviqo_token", data.token)`.
- Setiap request sesudah login wajib kirim header `Authorization: Bearer <token>`.
- Kalau backend belum jalan, `fetch` akan gagal — buka console browser (F12) untuk melihat errornya.

## 1. login_admin.html — ganti handleLogin()

Login admin memakai **email ATAU username** (kolom `email` di tabel Admin adalah penyesuaian ERD/LRS v2).
Hapus blok lama ini:

```js
// HAPUS: cek hardcoded lama
const isUsernameValid = (usernameInput === 'admin@serviqo.com' || usernameInput === 'adminserviqo');
const isPasswordValid = (passwordInput === '123');
```

Ganti fungsi `handleLogin` dengan:

```js
async function handleLogin(event) {
  event.preventDefault();
  const usernameInput = document.getElementById('login-username').value.trim();
  const passwordInput = document.getElementById('login-password').value;
  try {
    const res = await fetch('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emailOrUsername: usernameInput, password: passwordInput, role: 'admin' })
    });
    const data = await res.json();
    if (!res.ok) { alert(data.message || 'Login gagal.'); return; }
    localStorage.setItem('serviqo_token', data.token);
    localStorage.setItem('serviqo_user', JSON.stringify(data.user));
    window.location.href = 'dashboard_admin.html';
  } catch (err) {
    alert('Tidak bisa terhubung ke backend. Pastikan server jalan di localhost:3000.');
  }
}
```

Tidak ada field yang perlu ditambah di HTML-nya. Akun demo: `adminserviqo` / `123`.

## 2. login_customer.html — ganti event submit

Login customer boleh pakai **email ATAU username**. Hapus blok lama ini:

```js
// HAPUS: cek hardcoded lama
if ((email === "customer@serviqo.com" || email === "customerserviqo") && passwordValue === "123") { ... }
```

Ganti listener `submit` di `loginForm` dengan:

```js
document.getElementById("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.getElementById("email").value.trim();
  const passwordValue = password.value;
  try {
    const res = await fetch("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrUsername: email, password: passwordValue, role: "customer" })
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.message || "Login gagal.");
      incorrectPasswordReaction();
      return;
    }
    localStorage.setItem("serviqo_token", data.token);
    localStorage.setItem("serviqo_user", JSON.stringify(data.user));
    setMessage("Login berhasil! Mengalihkan...", "#16835f");
    robot.classList.add("celebrate");
    setTimeout(() => { window.location.href = "dashboard_customer.html"; }, 1000);
  } catch (err) {
    setMessage("Tidak bisa terhubung ke backend. Pastikan server jalan di localhost:3000.");
  }
});
```

Tidak ada field yang perlu ditambah. Akun demo: `customer@serviqo.com` / `123`.

## 3. login_teknisi.html — ganti handleLogin()

Login teknisi boleh pakai **email ATAU username** (kolom email/username di tabel
Teknisi adalah penyesuaian dari LRS, lihat README_V2.md). Hapus blok lama ini:

```js
// HAPUS: cek hardcoded lama
const isUsernameValid = (usernameInput === 'teknisi@serviqo.com' || usernameInput === 'teknisiserviqo');
const isPasswordValid = (passwordInput === '123');
```

Ganti fungsi `handleLogin` dengan:

```js
async function handleLogin(event) {
  event.preventDefault();
  const usernameInput = document.getElementById('login-username').value.trim();
  const passwordInput = document.getElementById('login-password').value;
  try {
    const res = await fetch('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emailOrUsername: usernameInput, password: passwordInput, role: 'teknisi' })
    });
    const data = await res.json();
    if (!res.ok) { alert(data.message || 'Login gagal.'); return; }
    localStorage.setItem('serviqo_token', data.token);
    localStorage.setItem('serviqo_user', JSON.stringify(data.user));
    window.location.href = 'dashboard_teknisi.html';
  } catch (err) {
    alert('Tidak bisa terhubung ke backend. Pastikan server jalan di localhost:3000.');
  }
}
```

Tidak ada field yang perlu ditambah. Akun demo: `teknisi@serviqo.com` / `123`.

## 4. register.html — tambah id + ganti submit

Form register saat ini **tidak punya `id` di input** dan `action="login.html"`
(file itu tidak ada). Perbaiki dua hal ini:

**a. Tambahkan `id` ke tiap input** (nama field mengikuti kolom tabel User di LRS):

```html
<input type="text" class="input-control" id="nama" required>
<input type="email" class="input-control" id="email" required>
<input type="text" class="input-control" id="username" required>
<input type="tel" class="input-control" id="no_hp" required>
<input type="text" class="input-control" id="alamat" required>
<input type="password" class="input-control" id="reg-password" required>
<input type="password" class="input-control" id="reg-confirm-password" required>
```

Perhatikan: LRS memakai nama kolom `no_hp`, jadi id input telepon sebaiknya
`no_hp` (backend juga menerima `no_telepon` sebagai alias).

**b. Hapus `action="login.html"` dari `<form>`**, ganti jadi `<form id="registerForm">`,
lalu tambahkan script ini sebelum `</body>`:

```js
document.getElementById('registerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const nama = document.getElementById('nama').value.trim();
  const email = document.getElementById('email').value.trim();
  const username = document.getElementById('username').value.trim();
  const no_hp = document.getElementById('no_hp').value.trim();
  const alamat = document.getElementById('alamat').value.trim();
  const password = document.getElementById('reg-password').value;
  const konfirmasi = document.getElementById('reg-confirm-password').value;

  if (password !== konfirmasi) { alert('Konfirmasi password tidak sama.'); return; }
  try {
    const res = await fetch('http://localhost:3000/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nama, email, username, no_hp, alamat, password })
    });
    const data = await res.json();
    if (!res.ok) { alert(data.message || 'Registrasi gagal.'); return; }
    localStorage.setItem('serviqo_token', data.token);
    localStorage.setItem('serviqo_user', JSON.stringify(data.user));
    alert('Registrasi berhasil! Silakan login.');
    window.location.href = 'login_customer.html';
  } catch (err) {
    alert('Tidak bisa terhubung ke backend. Pastikan server jalan di localhost:3000.');
  }
});
```

Link "Sudah punya akun? Login" juga perbaiki: `href="login.html"` tidak ada filenya,
ganti jadi `href="login_customer.html"`.

## 5. lupa_password.html — ganti alert() dengan fetch

Hapus `onsubmit` lama yang cuma `alert(...)`, ganti formnya jadi:

```html
<form id="forgotForm">
  <div class="input-group">
    <label>Email</label>
    <input type="email" class="input-control" id="email" placeholder="Contoh: customer@serviqo.com" required>
  </div>
  <button type="submit" class="btn-primary">Kirim Link Reset</button>
  <a href="javascript:history.back()" class="link-text">Kembali ke Halaman Login</a>
</form>
<p id="forgotMessage"></p>
```

Lalu tambahkan script sebelum `</body>`:

```js
document.getElementById('forgotForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('email').value.trim();
  const msg = document.getElementById('forgotMessage');
  try {
    const res = await fetch('http://localhost:3000/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    msg.textContent = data.message || 'Link reset sudah dikirim.';
    // Mode demo: token tampil di console (backend belum kirim email beneran).
    // Untuk reset: POST /api/auth/reset-password { token, newPassword }
    if (data.reset_token) console.log('Token reset (demo):', data.reset_token);
  } catch (err) {
    msg.textContent = 'Tidak bisa terhubung ke backend.';
  }
});
```

Catatan: reset password beneran butuh halaman baru (mis. `reset_password.html`)
dengan form token + password baru yang memanggil `POST /api/auth/reset-password`.
Halaman itu belum ada di repo — backendnya sudah siap.

## 6. dashboard_*.html — belum ada di repo

File `dashboard_admin.html`, `dashboard_customer.html`, dan `dashboard_teknisi.html`
belum ada di repo (halaman login lama mengarah ke sana tapi filenya tidak ada).
Backend sudah menyediakan semua data yang dibutuhkan dashboard itu:

- Customer: `GET /api/tiket` (tiket saya), `GET /api/transaksi` (belanja saya),
  `GET /api/notifikasi`, `GET /api/tiket/:id` (detail + estimasi + QC + bayar).
- Teknisi: `GET /api/tiket` (tiket yang di-assign ke saya), `GET /api/notifikasi`.
- Admin: `GET /api/tiket`, `GET /api/transaksi`, `GET /api/konsultasi`,
  `GET /api/pengadaan`, `GET /api/suku-cadang`, `GET /api/produk`.

Semua request dashboard harus kirim header:
`Authorization: Bearer <token dari localStorage 'serviqo_token'>`.
Kalau token tidak ada atau 401, arahkan kembali ke halaman login yang sesuai.

## 7. Login lewat Google (login_customer.html)

Tombol Google memakai Google Identity Services, bukan redirect ke
`accounts.google.com` lagi. Alurnya:

1. Muat script `https://accounts.google.com/gsi/client`.
2. Isi `GOOGLE_CLIENT_ID` di bagian atas script (cara mendapatkannya ada di
   komentar di `login_customer.html` dan di `backend/README.md` — gratis,
   dari Google Cloud Console).
3. Saat tombol diklik, `google.accounts.id.prompt()` menampilkan pilihan akun
   Google; callback-nya mendekode ID token (ambil `sub` = google_id,
   `email`, `name`) lalu `POST /api/auth/google` dengan
   `{ google_id, email, nama }`.
4. Backend memakai find-or-create: cari User berdasarkan `google_id`, lalu
   email; kalau belum ada, buat User baru (username dari bagian depan email,
   password diisi hash acak). Jadi tombol Google sekaligus berfungsi sebagai
   pendaftaran — tidak perlu tombol Google terpisah di `register.html`.
