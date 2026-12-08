// server.js — Backend ServiQo v2, sesuai LRS/ERD (19 tabel)
// Cara jalan (Laragon): nyalakan MySQL di Laragon, lalu npm install
// dan npm run dev. API jalan di http://localhost:3000, database `serviqo`
// di MySQL localhost:3306 (user root, tanpa password — bisa diubah di .env).
// Semua endpoint tulis memakai JWT auth (authRequired) + cek role (requireRole).
// Semua query memakai mysql2/promise (async/await) lewat helper di db.js.
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'serviqo-rahasia-dev-ganti-di-env';

app.use(cors()); // biar HTML via Live Server (port 5500) bisa fetch ke sini
app.use(express.json());

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
const now = () => new Date().toISOString();
// Format tanggal untuk kolom DATETIME MySQL ('YYYY-MM-DD HH:MM:SS').
const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const today = () => new Date().toISOString().slice(0, 10);

function strip(row, ...keys) {
  if (!row) return null;
  const out = { ...row };
  for (const k of keys) delete out[k];
  return out;
}
const publicUser = (r) => strip(r, 'password', 'reset_token', 'reset_token_expires');
const publicAdmin = (r) => strip(r, 'password');
const publicTeknisi = (r) => strip(r, 'password');

function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '8h' });
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.replace('Bearer ', '');
  if (!token) return res.status(401).json({ message: 'Token tidak ada. Silakan login dulu.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: 'Token tidak valid atau sudah kedaluwarsa.' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: `Akses ini hanya untuk role: ${roles.join(', ')}.` });
    }
    next();
  };
}

// Catat perubahan status tiket + beri notifikasi ke pemilik tiket.
async function addRiwayat(id_tiket, status, keterangan) {
  await db.run('INSERT INTO Riwayat_Status (id_tiket, status, tanggal, keterangan) VALUES (?, ?, ?, ?)', [id_tiket, status, nowSql(), keterangan || null]);
}
async function addNotifikasi(id_tiket, pesan) {
  await db.run('INSERT INTO Notifikasi (id_tiket, pesan, tanggal) VALUES (?, ?, ?)', [id_tiket, pesan, nowSql()]);
}

const TIKET_STATUS = ['Dibuat', 'Ditugaskan', 'Diagnosis', 'Menunggu Persetujuan', 'Disetujui', 'Ditolak', 'Dalam Perbaikan', 'Menunggu Suku Cadang', 'Menunggu QC', 'Selesai', 'Dibatalkan'];
const KANAL = ['WhatsApp', 'Instagram', 'Messenger', 'Telepon'];

// Siapa boleh melihat tiket ini? Admin semua, customer pemiliknya,
// teknisi yang di-assign.
function canAccessTiket(req, tiket) {
  if (!tiket) return false;
  if (req.user.role === 'admin') return true;
  if (req.user.role === 'customer') return tiket.id_user === req.user.id;
  if (req.user.role === 'teknisi') return tiket.id_teknisi === req.user.id;
  return false;
}

async function getTiketOr404(req, res) {
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) {
    res.status(404).json({ message: 'Tiket tidak ditemukan.' });
    return null;
  }
  if (!canAccessTiket(req, tiket)) {
    res.status(403).json({ message: 'Anda tidak berhak mengakses tiket ini.' });
    return null;
  }
  return tiket;
}

app.get('/api/health', async (req, res) => {
  res.json({ status: 'ok', app: 'ServiQo backend v2 (LRS 19 tabel)', time: now() });
});

// ---------------------------------------------------------------------------
// AUTH
// ---------------------------------------------------------------------------
// POST /api/auth/register — daftar User baru (role customer).
// Body: { nama, email, username, password, no_hp (atau no_telepon), alamat }
app.post('/api/auth/register', async (req, res) => {
  const { nama, email, username, password, alamat } = req.body || {};
  const no_hp = req.body.no_hp || req.body.no_telepon || null;

  if (!nama || !email || !username || !password) {
    return res.status(400).json({ message: 'Nama, email, username, dan password wajib diisi.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ message: 'Format email tidak valid.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ message: 'Password minimal 6 karakter.' });
  }

  try {
    const hash = bcrypt.hashSync(password, 10);
    const result = await db.run('INSERT INTO User (nama, email, password, no_hp, alamat, username) VALUES (?, ?, ?, ?, ?, ?)', [nama.trim(), email.trim().toLowerCase(), hash, no_hp, alamat || null, username.trim()]);
    const row = await db.get('SELECT * FROM User WHERE id_user = ?', [result.lastInsertRowid]);
    const user = publicUser(row);
    return res.status(201).json({
      message: 'Registrasi berhasil. Silakan login.',
      token: signToken({ id: user.id_user, role: 'customer', nama: user.nama, email: user.email, username: user.username }),
      user,
    });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ message: 'Email atau username sudah terdaftar.' });
    }
    return res.status(500).json({ message: 'Gagal register: ' + err.message });
  }
});

// POST /api/auth/google — login/daftar lewat Google (find-or-create).
// Body: { google_id, email, nama } — google_id adalah `sub` dari ID token
// Google (Google Identity Services di login_customer.html).
// Cari User berdasarkan google_id; kalau tidak ada, cari berdasarkan email
// (akun manual yang sudah ada akan ditautkan google_id-nya); kalau belum
// ada juga, buat User baru. Username dibuat dari bagian depan email dan
// dipastikan unik. Password diisi hash acak karena kolom password wajib isi
// (akun Google tidak login pakai password).
app.post('/api/auth/google', async (req, res) => {
  const { google_id, email, nama } = req.body || {};
  if (!google_id || !email) {
    return res.status(400).json({ message: 'google_id dan email wajib diisi.' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ message: 'Format email tidak valid.' });
  }
  try {
    let row = await db.get('SELECT * FROM User WHERE google_id = ?', [String(google_id)]);
    if (!row) {
      row = await db.get('SELECT * FROM User WHERE email = ?', [cleanEmail]);
      if (row) {
        // Akun email sudah ada (daftar manual): tautkan google_id-nya.
        await db.run('UPDATE User SET google_id = ? WHERE id_user = ?', [String(google_id), row.id_user]);
        row = await db.get('SELECT * FROM User WHERE id_user = ?', [row.id_user]);
      }
    }
    if (!row) {
      // Buat akun baru: username dari bagian depan email, dipastikan unik.
      const base = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'user';
      let username = base;
      let n = 1;
      while (await db.get('SELECT 1 FROM User WHERE username = ?', [username])) {
        n += 1;
        username = base + n;
      }
      const hash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
      const result = await db.run('INSERT INTO User (nama, email, password, google_id, username) VALUES (?, ?, ?, ?, ?)', [(nama || cleanEmail.split('@')[0]).trim(), cleanEmail, hash, String(google_id), username]);
      row = await db.get('SELECT * FROM User WHERE id_user = ?', [result.lastInsertRowid]);
    }
    const user = publicUser(row);
    return res.json({
      message: 'Login Google berhasil.',
      token: signToken({ id: user.id_user, role: 'customer', nama: user.nama, email: user.email, username: user.username }),
      user,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Gagal login Google: ' + err.message });
  }
});

// POST /api/auth/login — Body: { emailOrUsername, password, role }
// role=admin -> tabel Admin (pakai email ATAU username, kolom email ERD/LRS v2)
// role=customer -> tabel User (pakai email ATAU username)
// role=teknisi -> tabel Teknisi (pakai email ATAU username)
app.post('/api/auth/login', async (req, res) => {
  const { emailOrUsername, password, role } = req.body || {};

  if (!emailOrUsername || !password || !role) {
    return res.status(400).json({ message: 'Email/username, password, dan role wajib diisi.' });
  }
  if (!['admin', 'customer', 'teknisi'].includes(role)) {
    return res.status(400).json({ message: "Role harus 'admin', 'customer', atau 'teknisi'." });
  }

  const key = String(emailOrUsername).trim();
  try {
    // Kalau kredensialnya ada di tabel role LAIN, tolak dengan 403 yang jelas
    // (bukan 401), mis. akun admin mencoba login lewat halaman customer.
    const otherRole = await (async () => {
      if (role !== 'admin') {
        const sql = key.includes('@')
          ? 'SELECT 1 FROM Admin WHERE email = ?'
          : 'SELECT 1 FROM Admin WHERE username = ?';
        if (await db.get(sql, [key.toLowerCase()])) return 'admin';
      }
      if (role !== 'customer') {
        const sql = key.includes('@') ? 'SELECT 1 FROM User WHERE email = ?' : 'SELECT 1 FROM User WHERE username = ?';
        if (await db.get(sql, [key.toLowerCase()])) return 'customer';
      }
      if (role !== 'teknisi') {
        const sql = key.includes('@') ? 'SELECT 1 FROM Teknisi WHERE email = ?' : 'SELECT 1 FROM Teknisi WHERE username = ?';
        if (await db.get(sql, [key.toLowerCase()])) return 'teknisi';
      }
      return null;
    })();
    if (otherRole) {
      return res.status(403).json({
        message: `Akun ini role-nya '${otherRole}', bukan '${role}'. Gunakan halaman login yang sesuai.`,
      });
    }

    if (role === 'admin') {
      const sql = key.includes('@')
        ? 'SELECT * FROM Admin WHERE email = ?'
        : 'SELECT * FROM Admin WHERE username = ?';
      const row = await db.get(sql, [key.toLowerCase()]);
      if (!row || !bcrypt.compareSync(password, row.password)) {
        return res.status(401).json({ message: 'Email/username atau password salah.' });
      }
      const admin = publicAdmin(row);
      return res.json({
        message: 'Login berhasil.',
        token: signToken({ id: admin.id_admin, role: 'admin', nama: admin.nama, email: admin.email, username: admin.username }),
        user: admin,
      });
    }

    if (role === 'customer') {
      const sql = key.includes('@')
        ? 'SELECT * FROM User WHERE email = ?'
        : 'SELECT * FROM User WHERE username = ?';
      const row = await db.get(sql, [key.toLowerCase()]);
      if (!row || !bcrypt.compareSync(password, row.password)) {
        return res.status(401).json({ message: 'Email/username atau password salah.' });
      }
      const user = publicUser(row);
      return res.json({
        message: 'Login berhasil.',
        token: signToken({ id: user.id_user, role: 'customer', nama: user.nama, email: user.email, username: user.username }),
        user,
      });
    }

    // teknisi
    const sql = key.includes('@')
      ? 'SELECT * FROM Teknisi WHERE email = ?'
      : 'SELECT * FROM Teknisi WHERE username = ?';
    const row = await db.get(sql, [key.toLowerCase()]);
    if (!row || !row.password || !bcrypt.compareSync(password, row.password)) {
      return res.status(401).json({ message: 'Email/username atau password salah.' });
    }
    const teknisi = publicTeknisi(row);
    return res.json({
      message: 'Login berhasil.',
      token: signToken({ id: teknisi.id_teknisi, role: 'teknisi', nama: teknisi.nama, email: teknisi.email, username: teknisi.username }),
      user: teknisi,
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

// POST /api/auth/forgot-password — hanya untuk User (customer).
// Mode demo: tidak kirim email beneran, token dikembalikan di response
// supaya bisa dites. Di production, kirim token ini lewat email.
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ message: 'Email wajib diisi.' });

  const row = await db.get('SELECT * FROM User WHERE email = ?', [String(email).trim().toLowerCase()]);
  if (!row) return res.json({ message: 'Jika email terdaftar, link reset sudah dikirim.' });

  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + 60 * 60 * 1000; // 1 jam
  await db.run('UPDATE User SET reset_token = ?, reset_token_expires = ? WHERE id_user = ?', [token, expires, row.id_user]);
  return res.json({
    message: 'Link reset dibuat (mode demo, tanpa kirim email).',
    // HAPUS baris reset_token ini kalau sudah pakai kirim email beneran:
    reset_token: token,
  });
});

app.post('/api/auth/reset-password', async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword || newPassword.length < 6) {
    return res.status(400).json({ message: 'Token dan password baru (min. 6 karakter) wajib diisi.' });
  }
  const row = await db.get('SELECT * FROM User WHERE reset_token = ?', [token]);
  if (!row || !row.reset_token_expires || row.reset_token_expires < Date.now()) {
    return res.status(400).json({ message: 'Token reset tidak valid atau sudah kedaluwarsa.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  await db.run('UPDATE User SET password = ?, reset_token = NULL, reset_token_expires = NULL WHERE id_user = ?', [hash, row.id_user]);
  return res.json({ message: 'Password berhasil direset. Silakan login dengan password baru.' });
});

// GET /api/auth/me — data akun yang sedang login
app.get('/api/auth/me', authRequired, async (req, res) => {
  let row = null;
  if (req.user.role === 'admin') row = await db.get('SELECT * FROM Admin WHERE id_admin = ?', [req.user.id]);
  else if (req.user.role === 'customer') row = await db.get('SELECT * FROM User WHERE id_user = ?', [req.user.id]);
  else row = await db.get('SELECT * FROM Teknisi WHERE id_teknisi = ?', [req.user.id]);
  if (!row) return res.status(404).json({ message: 'Akun tidak ditemukan.' });
  const user = req.user.role === 'admin' ? publicAdmin(row)
    : req.user.role === 'customer' ? publicUser(row) : publicTeknisi(row);
  res.json({ user: { ...user, role: req.user.role } });
});

// PUT /api/auth/me — update profil akun yang sedang login (semua role).
// Body boleh berisi: nama, no_hp, alamat (customer/admin) dan keahlian
// (khusus teknisi). Field email/username/password DIABAIKAN — tidak bisa
// diubah dari sini. Validasi: nama kalau ada tidak boleh kosong.
// Catatan: tabel Admin di LRS v2 tidak punya kolom no_hp/alamat/keahlian,
// jadi untuk admin hanya nama yang bisa diubah.
app.put('/api/auth/me', authRequired, async (req, res) => {
  const { nama, no_hp, alamat, keahlian } = req.body || {};
  if (nama !== undefined && String(nama).trim() === '') {
    return res.status(400).json({ message: 'Nama tidak boleh kosong.' });
  }
  const meta = {
    admin: { table: 'Admin', idCol: 'id_admin', pub: publicAdmin, allowed: ['nama'] },
    customer: { table: 'User', idCol: 'id_user', pub: publicUser, allowed: ['nama', 'no_hp', 'alamat'] },
    teknisi: { table: 'Teknisi', idCol: 'id_teknisi', pub: publicTeknisi, allowed: ['nama', 'no_hp', 'keahlian'] },
  }[req.user.role];
  if (!meta) return res.status(400).json({ message: 'Role tidak dikenal.' });

  const values = { nama, no_hp, alamat, keahlian };
  const sets = [];
  const params = [];
  for (const col of meta.allowed) {
    if (values[col] !== undefined) {
      sets.push(`\`${col}\` = ?`);
      params.push(col === 'nama' ? String(values[col]).trim() : values[col]);
    }
  }
  if (sets.length === 0) {
    return res.status(400).json({ message: 'Tidak ada field yang bisa diubah. Kirim nama, no_hp, alamat, atau keahlian.' });
  }
  await db.run(`UPDATE \`${meta.table}\` SET ${sets.join(', ')} WHERE \`${meta.idCol}\` = ?`, [...params, req.user.id]);
  const row = await db.get(`SELECT * FROM \`${meta.table}\` WHERE \`${meta.idCol}\` = ?`, [req.user.id]);
  if (!row) return res.status(404).json({ message: 'Akun tidak ditemukan.' });
  res.json({ message: 'Profil berhasil diperbarui.', user: { ...meta.pub(row), role: req.user.role } });
});

// POST /api/auth/change-password — ganti password akun yang sedang login.
// Body: { oldPassword, newPassword }. Password baru minimal 6 karakter.
// Password lama diverifikasi dengan bcrypt; kalau salah, ditolak (400).
app.post('/api/auth/change-password', authRequired, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ message: 'Password lama dan password baru wajib diisi.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ message: 'Password baru minimal 6 karakter.' });
  }
  const meta = {
    admin: { table: 'Admin', idCol: 'id_admin' },
    customer: { table: 'User', idCol: 'id_user' },
    teknisi: { table: 'Teknisi', idCol: 'id_teknisi' },
  }[req.user.role];
  if (!meta) return res.status(400).json({ message: 'Role tidak dikenal.' });

  const row = await db.get(`SELECT * FROM \`${meta.table}\` WHERE \`${meta.idCol}\` = ?`, [req.user.id]);
  if (!row) return res.status(404).json({ message: 'Akun tidak ditemukan.' });
  if (!row.password || !bcrypt.compareSync(oldPassword, row.password)) {
    return res.status(400).json({ message: 'Password lama salah.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  await db.run(`UPDATE \`${meta.table}\` SET password = ? WHERE \`${meta.idCol}\` = ?`, [hash, req.user.id]);
  res.json({ message: 'Password berhasil diubah. Silakan login dengan password baru.' });
});

// ---------------------------------------------------------------------------
// USERS & TEKNISI (ADMIN)
// ---------------------------------------------------------------------------
// GET /api/users — admin lihat semua customer (User).
// Kolom dipilih eksplisit supaya password, reset_token,
// reset_token_expires, dan google_id TIDAK PERNAH ikut terkirim.
app.get('/api/users', authRequired, requireRole('admin'), async (req, res) => {
  const rows = await db.all('SELECT id_user, nama, email, username, no_hp, alamat FROM User ORDER BY id_user');
  res.json({ users: rows });
});

// GET /api/teknisi — admin lihat semua teknisi.
// Kolom dipilih eksplisit supaya password TIDAK PERNAH ikut terkirim.
app.get('/api/teknisi', authRequired, requireRole('admin'), async (req, res) => {
  const rows = await db.all('SELECT id_teknisi, nama, no_hp, keahlian, email, username FROM Teknisi ORDER BY id_teknisi');
  res.json({ teknisi: rows });
});

// ---------------------------------------------------------------------------
// KONSULTASI
// ---------------------------------------------------------------------------
// POST /api/konsultasi — customer bertanya lewat kanal chat.
// Body: { kanal: WhatsApp|Instagram|Messenger|Telepon, kontak, pesan }
app.post('/api/konsultasi', authRequired, requireRole('customer'), async (req, res) => {
  const { kanal, kontak, pesan } = req.body || {};
  if (!kanal || !KANAL.includes(kanal)) {
    return res.status(400).json({ message: 'Kanal harus salah satu: ' + KANAL.join(', ') + '.' });
  }
  if (!pesan) return res.status(400).json({ message: 'Pesan konsultasi wajib diisi.' });
  const result = await db.run('INSERT INTO Konsultasi (id_user, kanal, kontak, pesan, tanggal, status) VALUES (?, ?, ?, ?, ?, ?)', [req.user.id, kanal, kontak || null, pesan, nowSql(), 'Baru']);
  const row = await db.get('SELECT * FROM Konsultasi WHERE id_konsultasi = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Konsultasi berhasil dikirim.', konsultasi: row });
});

// GET /api/konsultasi — admin lihat semua, customer lihat miliknya.
app.get('/api/konsultasi', authRequired, requireRole('admin', 'customer'), async (req, res) => {
  const rows = req.user.role === 'admin'
    ? await db.all('SELECT * FROM Konsultasi ORDER BY tanggal DESC')
    : await db.all('SELECT * FROM Konsultasi WHERE id_user = ? ORDER BY tanggal DESC', [req.user.id]);
  res.json({ konsultasi: rows });
});

// PATCH /api/konsultasi/:id/status — admin ubah status (mis. Dijawab/Selesai)
app.patch('/api/konsultasi/:id/status', authRequired, requireRole('admin'), async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ message: 'Status wajib diisi.' });
  const row = await db.get('SELECT * FROM Konsultasi WHERE id_konsultasi = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Konsultasi tidak ditemukan.' });
  await db.run('UPDATE Konsultasi SET status = ? WHERE id_konsultasi = ?', [status, req.params.id]);
  res.json({ message: 'Status konsultasi diperbarui.', konsultasi: { ...row, status } });
});

// ---------------------------------------------------------------------------
// PERANGKAT
// ---------------------------------------------------------------------------
// POST /api/perangkat — customer daftarkan perangkatnya.
// Body: { jenis, merek, model, no_seri }
app.post('/api/perangkat', authRequired, requireRole('customer'), async (req, res) => {
  const { jenis, merek, model, no_seri } = req.body || {};
  if (!jenis) return res.status(400).json({ message: 'Jenis perangkat wajib diisi (mis. Laptop, HP, Printer).' });
  const result = await db.run('INSERT INTO Perangkat (id_user, jenis, merek, model, no_seri) VALUES (?, ?, ?, ?, ?)', [req.user.id, jenis, merek || null, model || null, no_seri || null]);
  const row = await db.get('SELECT * FROM Perangkat WHERE id_perangkat = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Perangkat berhasil didaftarkan.', perangkat: row });
});

// GET /api/perangkat — perangkat milik customer yang login
app.get('/api/perangkat', authRequired, requireRole('customer', 'admin'), async (req, res) => {
  const rows = req.user.role === 'admin'
    ? await db.all('SELECT * FROM Perangkat ORDER BY id_perangkat DESC')
    : await db.all('SELECT * FROM Perangkat WHERE id_user = ? ORDER BY id_perangkat DESC', [req.user.id]);
  res.json({ perangkat: rows });
});

// GET /api/perangkat/:id
app.get('/api/perangkat/:id', authRequired, async (req, res) => {
  const row = await db.get('SELECT * FROM Perangkat WHERE id_perangkat = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Perangkat tidak ditemukan.' });
  if (req.user.role === 'customer' && row.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Perangkat ini bukan milik Anda.' });
  }
  res.json({ perangkat: row });
});

// ---------------------------------------------------------------------------
// TIKET SERVIS
// ---------------------------------------------------------------------------
// POST /api/tiket — customer buat tiket dari perangkat miliknya.
// Body: { id_perangkat, keluhan }
app.post('/api/tiket', authRequired, requireRole('customer'), async (req, res) => {
  const { id_perangkat, keluhan } = req.body || {};
  if (!id_perangkat || !keluhan) {
    return res.status(400).json({ message: 'id_perangkat dan keluhan wajib diisi.' });
  }
  const perangkat = await db.get('SELECT * FROM Perangkat WHERE id_perangkat = ?', [id_perangkat]);
  if (!perangkat) return res.status(404).json({ message: 'Perangkat tidak ditemukan.' });
  if (perangkat.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Perangkat ini bukan milik Anda.' });
  }
  const result = await db.run('INSERT INTO Tiket_Servis (id_user, id_perangkat, keluhan, tgl_masuk, status) VALUES (?, ?, ?, ?, ?)', [req.user.id, id_perangkat, keluhan, nowSql(), 'Dibuat']);
  const id = result.lastInsertRowid;
  await addRiwayat(id, 'Dibuat', 'Tiket dibuat oleh customer.');
  await addNotifikasi(id, `Tiket servis #${id} dibuat: ${keluhan.slice(0, 80)}`);
  const row = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [id]);
  res.status(201).json({ message: 'Tiket servis berhasil dibuat.', tiket: row });
});

// GET /api/tiket — customer: miliknya; teknisi: yang di-assign; admin: semua.
// Query opsional: ?status=Dibuat
app.get('/api/tiket', authRequired, async (req, res) => {
  const { status } = req.query;
  let rows;
  if (req.user.role === 'admin') {
    rows = status
      ? await db.all('SELECT * FROM Tiket_Servis WHERE status = ? ORDER BY tgl_masuk DESC', [status])
      : await db.all('SELECT * FROM Tiket_Servis ORDER BY tgl_masuk DESC');
  } else if (req.user.role === 'customer') {
    rows = status
      ? await db.all('SELECT * FROM Tiket_Servis WHERE id_user = ? AND status = ? ORDER BY tgl_masuk DESC', [req.user.id, status])
      : await db.all('SELECT * FROM Tiket_Servis WHERE id_user = ? ORDER BY tgl_masuk DESC', [req.user.id]);
  } else {
    rows = status
      ? await db.all('SELECT * FROM Tiket_Servis WHERE id_teknisi = ? AND status = ? ORDER BY tgl_masuk DESC', [req.user.id, status])
      : await db.all('SELECT * FROM Tiket_Servis WHERE id_teknisi = ? ORDER BY tgl_masuk DESC', [req.user.id]);
  }
  res.json({ tiket: rows });
});

// GET /api/tiket/:id — detail lengkap: estimasi, detail perbaikan, QC,
// riwayat status, pembayaran servis.
app.get('/api/tiket/:id', authRequired, async (req, res) => {
  const tiket = await getTiketOr404(req, res);
  if (!tiket) return;
  const estimasi = await db.all('SELECT * FROM Estimasi WHERE id_tiket = ? ORDER BY id_estimasi DESC', [tiket.id_tiket]);
  const detail_perbaikan = await db.all(`SELECT dp.*, sc.nama AS nama_suku_cadang, sc.harga AS harga_satuan
     FROM Detail_Perbaikan dp JOIN Suku_Cadang sc ON sc.id_suku_cadang = dp.id_suku_cadang
     WHERE dp.id_tiket = ?`, [tiket.id_tiket]);
  const qc = await db.all('SELECT * FROM Quality_Control WHERE id_tiket = ? ORDER BY tanggal DESC', [tiket.id_tiket]);
  const riwayat = await db.all('SELECT * FROM Riwayat_Status WHERE id_tiket = ? ORDER BY tanggal ASC', [tiket.id_tiket]);
  const pembayaran = await db.all('SELECT * FROM Pembayaran_Servis WHERE id_tiket = ? ORDER BY tanggal DESC', [tiket.id_tiket]);
  const perangkat = await db.get('SELECT * FROM Perangkat WHERE id_perangkat = ?', [tiket.id_perangkat]);
  res.json({ tiket, perangkat, estimasi, detail_perbaikan, qc, riwayat_status: riwayat, pembayaran });
});

// PATCH /api/tiket/:id/assign — admin tugaskan teknisi.
// Body: { id_teknisi, id_admin? (default admin yang login) }
app.patch('/api/tiket/:id/assign', authRequired, requireRole('admin'), async (req, res) => {
  const { id_teknisi, id_admin } = req.body || {};
  if (!id_teknisi) return res.status(400).json({ message: 'id_teknisi wajib diisi.' });
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  const teknisi = await db.get('SELECT * FROM Teknisi WHERE id_teknisi = ?', [id_teknisi]);
  if (!teknisi) return res.status(404).json({ message: 'Teknisi tidak ditemukan.' });
  const adminId = id_admin || req.user.id;
  const statusBaru = tiket.status === 'Dibuat' ? 'Ditugaskan' : tiket.status;
  await db.run('UPDATE Tiket_Servis SET id_teknisi = ?, id_admin = ?, status = ? WHERE id_tiket = ?', [id_teknisi, adminId, statusBaru, tiket.id_tiket]);
  await addRiwayat(tiket.id_tiket, statusBaru, `Tiket ditugaskan ke teknisi ${teknisi.nama}.`);
  await addNotifikasi(tiket.id_tiket, `Tiket #${tiket.id_tiket} ditugaskan ke teknisi ${teknisi.nama}.`);
  const row = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [tiket.id_tiket]);
  res.json({ message: 'Teknisi berhasil ditugaskan.', tiket: row });
});

// PATCH /api/tiket/:id/status — admin/teknisi ubah status.
// Teknisi hanya boleh ubah tiket yang di-assign ke dirinya.
// Kalau status 'Selesai', tgl_selesai otomatis diisi.
app.patch('/api/tiket/:id/status', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const { status, keterangan } = req.body || {};
  if (!status || !TIKET_STATUS.includes(status)) {
    return res.status(400).json({ message: 'Status harus salah satu: ' + TIKET_STATUS.join(', ') + '.' });
  }
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const tgl_selesai = status === 'Selesai' ? nowSql() : tiket.tgl_selesai;
  await db.run('UPDATE Tiket_Servis SET status = ?, tgl_selesai = ? WHERE id_tiket = ?', [status, tgl_selesai, tiket.id_tiket]);
  await addRiwayat(tiket.id_tiket, status, keterangan || `Status diubah menjadi ${status} oleh ${req.user.role}.`);
  await addNotifikasi(tiket.id_tiket, `Status tiket #${tiket.id_tiket} berubah menjadi ${status}.`);
  const row = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [tiket.id_tiket]);
  res.json({ message: 'Status tiket diperbarui.', tiket: row });
});

// ---------------------------------------------------------------------------
// ESTIMASI
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/estimasi — teknisi (yang di-assign) / admin buat estimasi.
// Body: { hasil_diagnosis, biaya, waktu_hari }
app.post('/api/tiket/:id/estimasi', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const { hasil_diagnosis, biaya, waktu_hari } = req.body || {};
  if (biaya === undefined || biaya === null || isNaN(Number(biaya)) || Number(biaya) < 0) {
    return res.status(400).json({ message: 'Biaya wajib diisi dan harus angka >= 0.' });
  }
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const existing = await db.get('SELECT * FROM Estimasi WHERE id_tiket = ?', [tiket.id_tiket]);
  if (existing) return res.status(409).json({ message: 'Estimasi untuk tiket ini sudah ada.' });
  const result = await db.run('INSERT INTO Estimasi (id_tiket, hasil_diagnosis, biaya, waktu_hari, status_persetujuan) VALUES (?, ?, ?, ?, ?)', [tiket.id_tiket, hasil_diagnosis || null, Number(biaya), waktu_hari || null, 'Menunggu']);
  // Status tiket ikut berubah supaya customer tahu ada estimasi menunggu.
  if (tiket.status !== 'Menunggu Persetujuan') {
    await db.run('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?', ['Menunggu Persetujuan', tiket.id_tiket]);
    await addRiwayat(tiket.id_tiket, 'Menunggu Persetujuan', 'Estimasi biaya dibuat, menunggu persetujuan customer.');
  }
  await addNotifikasi(tiket.id_tiket, `Estimasi untuk tiket #${tiket.id_tiket} sudah dibuat: Rp${Number(biaya).toLocaleString('id-ID')}.`);
  const row = await db.get('SELECT * FROM Estimasi WHERE id_estimasi = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Estimasi berhasil dibuat.', estimasi: row });
});

// GET /api/tiket/:id/estimasi
app.get('/api/tiket/:id/estimasi', authRequired, async (req, res) => {
  const tiket = await getTiketOr404(req, res);
  if (!tiket) return;
  const rows = await db.all('SELECT * FROM Estimasi WHERE id_tiket = ? ORDER BY id_estimasi DESC', [tiket.id_tiket]);
  res.json({ estimasi: rows });
});

// PATCH /api/estimasi/:id/setuju — customer pemilik tiket menyetujui/menolak.
// Body: { persetujuan: 'Disetujui' | 'Ditolak' }
app.patch('/api/estimasi/:id/setuju', authRequired, requireRole('customer'), async (req, res) => {
  const { persetujuan } = req.body || {};
  if (!['Disetujui', 'Ditolak'].includes(persetujuan)) {
    return res.status(400).json({ message: "Persetujuan harus 'Disetujui' atau 'Ditolak'." });
  }
  const estimasi = await db.get('SELECT * FROM Estimasi WHERE id_estimasi = ?', [req.params.id]);
  if (!estimasi) return res.status(404).json({ message: 'Estimasi tidak ditemukan.' });
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [estimasi.id_tiket]);
  if (!tiket || tiket.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Estimasi ini bukan milik Anda.' });
  }
  await db.run('UPDATE Estimasi SET status_persetujuan = ? WHERE id_estimasi = ?', [persetujuan, estimasi.id_estimasi]);
  const statusTiket = persetujuan === 'Disetujui' ? 'Disetujui' : 'Ditolak';
  await db.run('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?', [statusTiket, tiket.id_tiket]);
  await addRiwayat(tiket.id_tiket, statusTiket, `Customer ${persetujuan === 'Disetujui' ? 'menyetujui' : 'menolak'} estimasi.`);
  await addNotifikasi(tiket.id_tiket, `Estimasi tiket #${tiket.id_tiket} ${persetujuan === 'Disetujui' ? 'disetujui' : 'ditolak'} customer.`);
  const row = await db.get('SELECT * FROM Estimasi WHERE id_estimasi = ?', [estimasi.id_estimasi]);
  res.json({ message: `Estimasi ${persetujuan === 'Disetujui' ? 'disetujui' : 'ditolak'}.`, estimasi: row });
});

// ---------------------------------------------------------------------------
// SUKU CADANG
// ---------------------------------------------------------------------------
app.get('/api/suku-cadang', authRequired, async (req, res) => {
  const rows = await db.all('SELECT * FROM Suku_Cadang ORDER BY id_suku_cadang');
  res.json({ suku_cadang: rows });
});

app.post('/api/suku-cadang', authRequired, requireRole('admin'), async (req, res) => {
  const { nama, harga, stok } = req.body || {};
  if (!nama || harga === undefined || isNaN(Number(harga)) || Number(harga) < 0) {
    return res.status(400).json({ message: 'Nama dan harga (>= 0) wajib diisi.' });
  }
  if (stok !== undefined && (isNaN(Number(stok)) || Number(stok) < 0)) {
    return res.status(400).json({ message: 'Stok harus angka >= 0.' });
  }
  const result = await db.run('INSERT INTO Suku_Cadang (nama, harga, stok) VALUES (?, ?, ?)', [nama, Number(harga), stok === undefined ? 0 : Number(stok)]);
  const row = await db.get('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Suku cadang berhasil ditambahkan.', suku_cadang: row });
});

// PATCH /api/suku-cadang/:id/stok — admin. Body: { stok } (nilai akhir)
// atau { tambah } (delta, bisa negatif asal stok akhir >= 0).
app.patch('/api/suku-cadang/:id/stok', authRequired, requireRole('admin'), async (req, res) => {
  const { stok, tambah } = req.body || {};
  const row = await db.get('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  let baru;
  if (stok !== undefined) baru = Number(stok);
  else if (tambah !== undefined) baru = row.stok + Number(tambah);
  else return res.status(400).json({ message: 'Kirim { stok } atau { tambah }.' });
  if (isNaN(baru) || baru < 0) return res.status(400).json({ message: 'Stok akhir harus angka >= 0.' });
  await db.run('UPDATE Suku_Cadang SET stok = ? WHERE id_suku_cadang = ?', [baru, row.id_suku_cadang]);
  res.json({ message: 'Stok diperbarui.', suku_cadang: { ...row, stok: baru } });
});

// POST /api/tiket/:id/detail-perbaikan — teknisi/admin pakai suku cadang.
// Body: { id_suku_cadang, jumlah }. subtotal = harga * jumlah, stok berkurang.
// Ditolak kalau stok kurang.
app.post('/api/tiket/:id/detail-perbaikan', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const { id_suku_cadang, jumlah } = req.body || {};
  if (!id_suku_cadang || !jumlah || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'id_suku_cadang dan jumlah (> 0) wajib diisi.' });
  }
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const suku = await db.get('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?', [id_suku_cadang]);
  if (!suku) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  if (suku.stok < Number(jumlah)) {
    return res.status(400).json({ message: `Stok tidak cukup. Stok ${suku.nama} tinggal ${suku.stok}.` });
  }
  const subtotal = Number(suku.harga) * Number(jumlah);
  try {
    // Transaksi MySQL: semua perubahan di satu koneksi khusus (tx).
    // Riwayat ikut ditulis lewat tx supaya tetap atomik.
    await db.transaction(async (tx) => {
      await tx.run('UPDATE Suku_Cadang SET stok = stok - ? WHERE id_suku_cadang = ?', [Number(jumlah), id_suku_cadang]);
      const existing = await tx.get('SELECT * FROM Detail_Perbaikan WHERE id_tiket = ? AND id_suku_cadang = ?', [tiket.id_tiket, id_suku_cadang]);
      if (existing) {
        await tx.run('UPDATE Detail_Perbaikan SET jumlah = jumlah + ?, subtotal = subtotal + ? WHERE id_tiket = ? AND id_suku_cadang = ?', [Number(jumlah), subtotal, tiket.id_tiket, id_suku_cadang]);
      } else {
        await tx.run('INSERT INTO Detail_Perbaikan (id_tiket, id_suku_cadang, jumlah, subtotal) VALUES (?, ?, ?, ?)', [tiket.id_tiket, id_suku_cadang, Number(jumlah), subtotal]);
      }
      if (tiket.status === 'Disetujui' || tiket.status === 'Menunggu Persetujuan') {
        await tx.run('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?', ['Dalam Perbaikan', tiket.id_tiket]);
        await tx.run('INSERT INTO Riwayat_Status (id_tiket, status, tanggal, keterangan) VALUES (?, ?, ?, ?)', [tiket.id_tiket, 'Dalam Perbaikan', nowSql(), 'Perbaikan dimulai, suku cadang dipakai.']);
      }
    });
  } catch (err) {
    return res.status(500).json({ message: 'Gagal menambah detail perbaikan: ' + err.message });
  }
  const row = await db.get('SELECT * FROM Detail_Perbaikan WHERE id_tiket = ? AND id_suku_cadang = ?', [tiket.id_tiket, id_suku_cadang]);
  res.status(201).json({ message: 'Suku cadang berhasil ditambahkan ke perbaikan.', detail_perbaikan: row });
});

// ---------------------------------------------------------------------------
// PENGADAAN
// ---------------------------------------------------------------------------
// POST /api/pengadaan — admin beli stok suku cadang / teknisi mengajukan penambahan stok; stok otomatis bertambah.
// Pengajuan teknisi dicatat dengan id_admin NULL (id teknisi bukan FK ke Admin, jadi tidak bisa diisi id teknisi).
// Body: { id_suku_cadang, supplier, jumlah, tanggal? (default hari ini) }
app.post('/api/pengadaan', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const { id_suku_cadang, supplier, jumlah, tanggal } = req.body || {};
  if (!id_suku_cadang || !jumlah || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'id_suku_cadang dan jumlah (> 0) wajib diisi.' });
  }
  const suku = await db.get('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?', [id_suku_cadang]);
  if (!suku) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  const idAdmin = req.user.role === 'admin' ? req.user.id : null;
  try {
    const id_pengadaan = await db.transaction(async (tx) => {
      const result = await tx.run('INSERT INTO Pengadaan (id_suku_cadang, id_admin, supplier, jumlah, tanggal) VALUES (?, ?, ?, ?, ?)', [id_suku_cadang, idAdmin, supplier || null, Number(jumlah), tanggal || today()]);
      await tx.run('UPDATE Suku_Cadang SET stok = stok + ? WHERE id_suku_cadang = ?', [Number(jumlah), id_suku_cadang]);
      return result.lastInsertRowid;
    });
    const row = await db.get('SELECT * FROM Pengadaan WHERE id_pengadaan = ?', [id_pengadaan]);
    return res.status(201).json({ message: 'Pengadaan berhasil, stok bertambah.', pengadaan: row });
  } catch (err) {
    return res.status(500).json({ message: 'Gagal pengadaan: ' + err.message });
  }
});

app.get('/api/pengadaan', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const rows = await db.all('SELECT * FROM Pengadaan ORDER BY tanggal DESC, id_pengadaan DESC');
  res.json({ pengadaan: rows });
});

// ---------------------------------------------------------------------------
// QUALITY CONTROL
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/qc — teknisi/admin. Body: { hasil: Lulus|Tidak Lulus, catatan }
app.post('/api/tiket/:id/qc', authRequired, requireRole('admin', 'teknisi'), async (req, res) => {
  const { hasil, catatan } = req.body || {};
  if (!['Lulus', 'Tidak Lulus'].includes(hasil)) {
    return res.status(400).json({ message: "Hasil harus 'Lulus' atau 'Tidak Lulus'." });
  }
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const result = await db.run('INSERT INTO Quality_Control (id_tiket, tanggal, hasil, catatan) VALUES (?, ?, ?, ?)', [tiket.id_tiket, nowSql(), hasil, catatan || null]);
  if (hasil === 'Lulus' && tiket.status !== 'Selesai') {
    await db.run('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?', ['Menunggu QC', tiket.id_tiket]);
    await addRiwayat(tiket.id_tiket, 'Menunggu QC', 'QC lulus, menunggu penyelesaian tiket.');
  } else if (hasil === 'Tidak Lulus') {
    await db.run('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?', ['Dalam Perbaikan', tiket.id_tiket]);
    await addRiwayat(tiket.id_tiket, 'Dalam Perbaikan', 'QC tidak lulus, perbaikan dilanjutkan.');
  }
  await addNotifikasi(tiket.id_tiket, `QC tiket #${tiket.id_tiket}: ${hasil}.`);
  const row = await db.get('SELECT * FROM Quality_Control WHERE id_qc = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Hasil QC berhasil dicatat.', qc: row });
});

app.get('/api/tiket/:id/qc', authRequired, async (req, res) => {
  const tiket = await getTiketOr404(req, res);
  if (!tiket) return;
  const rows = await db.all('SELECT * FROM Quality_Control WHERE id_tiket = ? ORDER BY tanggal DESC', [tiket.id_tiket]);
  res.json({ qc: rows });
});

// ---------------------------------------------------------------------------
// PEMBAYARAN SERVIS
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/bayar — customer pemilik / admin.
// Body: { metode, jumlah, status? }
app.post('/api/tiket/:id/bayar', authRequired, requireRole('customer', 'admin'), async (req, res) => {
  const { metode, jumlah, status } = req.body || {};
  if (!metode || jumlah === undefined || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'Metode dan jumlah (> 0) wajib diisi.' });
  }
  const tiket = await db.get('SELECT * FROM Tiket_Servis WHERE id_tiket = ?', [req.params.id]);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'customer' && tiket.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini bukan milik Anda.' });
  }
  const result = await db.run('INSERT INTO Pembayaran_Servis (id_tiket, id_admin, metode, jumlah, tanggal, status) VALUES (?, ?, ?, ?, ?, ?)', [tiket.id_tiket, req.user.role === 'admin' ? req.user.id : null, metode, Number(jumlah), nowSql(), status || 'Menunggu Verifikasi']);
  await addNotifikasi(tiket.id_tiket, `Pembayaran servis tiket #${tiket.id_tiket} Rp${Number(jumlah).toLocaleString('id-ID')} via ${metode}.`);
  const row = await db.get('SELECT * FROM Pembayaran_Servis WHERE id_bayar_servis = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Pembayaran servis berhasil dicatat.', pembayaran: row });
});

app.get('/api/tiket/:id/bayar', authRequired, async (req, res) => {
  const tiket = await getTiketOr404(req, res);
  if (!tiket) return;
  const rows = await db.all('SELECT * FROM Pembayaran_Servis WHERE id_tiket = ? ORDER BY tanggal DESC', [tiket.id_tiket]);
  res.json({ pembayaran: rows });
});

// ---------------------------------------------------------------------------
// PRODUK
// ---------------------------------------------------------------------------
app.get('/api/produk', authRequired, async (req, res) => {
  const rows = await db.all('SELECT * FROM Produk ORDER BY id_produk');
  res.json({ produk: rows });
});

app.post('/api/produk', authRequired, requireRole('admin'), async (req, res) => {
  const { nama, kategori, harga, stok, deskripsi } = req.body || {};
  if (!nama || harga === undefined || isNaN(Number(harga)) || Number(harga) < 0) {
    return res.status(400).json({ message: 'Nama dan harga (>= 0) wajib diisi.' });
  }
  if (stok !== undefined && (isNaN(Number(stok)) || Number(stok) < 0)) {
    return res.status(400).json({ message: 'Stok harus angka >= 0.' });
  }
  const result = await db.run('INSERT INTO Produk (nama, kategori, harga, stok, deskripsi) VALUES (?, ?, ?, ?, ?)', [nama, kategori || null, Number(harga), stok === undefined ? 0 : Number(stok), deskripsi || null]);
  const row = await db.get('SELECT * FROM Produk WHERE id_produk = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Produk berhasil ditambahkan.', produk: row });
});

app.get('/api/produk/:id', authRequired, async (req, res) => {
  const row = await db.get('SELECT * FROM Produk WHERE id_produk = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Produk tidak ditemukan.' });
  res.json({ produk: row });
});

// ---------------------------------------------------------------------------
// TRANSAKSI (BELI PRODUK)
// ---------------------------------------------------------------------------
// POST /api/transaksi — customer. Body: { items: [{ id_produk, jumlah }] }
// Total dihitung dari harga produk di database (bukan dari input user),
// stok dicek dan dikurangi, Detail_Transaksi dibuat per item.
app.post('/api/transaksi', authRequired, requireRole('customer'), async (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'items wajib diisi, contoh: [{ "id_produk": 1, "jumlah": 2 }].' });
  }
  try {
    // Transaksi MySQL: cek stok, buat Transaksi + Detail_Transaksi, dan
    // kurangi stok — semuanya di satu koneksi khusus (tx) supaya atomik.
    const id_transaksi = await db.transaction(async (tx) => {
      let total = 0;
      const lines = [];
      for (const item of items) {
        const id_produk = item.id_produk;
        const jumlah = Number(item.jumlah);
        if (!id_produk || !jumlah || jumlah <= 0) {
          throw Object.assign(new Error('Setiap item wajib punya id_produk dan jumlah (> 0).'), { status: 400 });
        }
        const produk = await tx.get('SELECT * FROM Produk WHERE id_produk = ?', [id_produk]);
        if (!produk) throw Object.assign(new Error(`Produk id ${id_produk} tidak ditemukan.`), { status: 404 });
        if (produk.stok < jumlah) {
          throw Object.assign(new Error(`Stok tidak cukup. Stok ${produk.nama} tinggal ${produk.stok}.`), { status: 400 });
        }
        const subtotal = Number(produk.harga) * jumlah;
        total += subtotal;
        lines.push({ id_produk, jumlah, harga: Number(produk.harga), subtotal });
      }
      const result = await tx.run('INSERT INTO Transaksi (id_user, tanggal, total, status) VALUES (?, ?, ?, ?)', [req.user.id, nowSql(), total, 'Menunggu Pembayaran']);
      const id = result.lastInsertRowid;
      for (const line of lines) {
        await tx.run('INSERT INTO Detail_Transaksi (id_transaksi, id_produk, jumlah, harga, subtotal) VALUES (?, ?, ?, ?, ?)', [id, line.id_produk, line.jumlah, line.harga, line.subtotal]);
        await tx.run('UPDATE Produk SET stok = stok - ? WHERE id_produk = ?', [line.jumlah, line.id_produk]);
      }
      // Kembalikan id + detail supaya respons tetap sama seperti sebelumnya.
      return { id, lines };
    });
    const row = await db.get('SELECT * FROM Transaksi WHERE id_transaksi = ?', [id_transaksi.id]);
    return res.status(201).json({ message: 'Transaksi berhasil dibuat.', transaksi: row, detail: id_transaksi.lines });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    return res.status(500).json({ message: 'Gagal membuat transaksi: ' + err.message });
  }
});

// GET /api/transaksi — customer: miliknya; admin: semua.
app.get('/api/transaksi', authRequired, requireRole('customer', 'admin'), async (req, res) => {
  const rows = req.user.role === 'admin'
    ? await db.all('SELECT * FROM Transaksi ORDER BY tanggal DESC')
    : await db.all('SELECT * FROM Transaksi WHERE id_user = ? ORDER BY tanggal DESC', [req.user.id]);
  res.json({ transaksi: rows });
});

// GET /api/transaksi/:id — detail + pembayaran produk + pengiriman
app.get('/api/transaksi/:id', authRequired, async (req, res) => {
  const row = await db.get('SELECT * FROM Transaksi WHERE id_transaksi = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  if (req.user.role === 'customer' && row.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Transaksi ini bukan milik Anda.' });
  }
  if (req.user.role === 'teknisi') return res.status(403).json({ message: 'Teknisi tidak bisa melihat transaksi.' });
  const detail = await db.all(`SELECT dt.*, p.nama AS nama_produk
     FROM Detail_Transaksi dt JOIN Produk p ON p.id_produk = dt.id_produk
     WHERE dt.id_transaksi = ?`, [row.id_transaksi]);
  const pembayaran = await db.all('SELECT * FROM Pembayaran_Produk WHERE id_transaksi = ? ORDER BY tanggal DESC', [row.id_transaksi]);
  const pengiriman = await db.all('SELECT * FROM Pengiriman WHERE id_transaksi = ? ORDER BY id_pengiriman DESC', [row.id_transaksi]);
  res.json({ transaksi: row, detail, pembayaran, pengiriman });
});

// ---------------------------------------------------------------------------
// PEMBAYARAN PRODUK
// ---------------------------------------------------------------------------
// POST /api/transaksi/:id/bayar — customer pemilik.
// Body: { metode, jumlah, bukti_bayar? (nama file / URL bukti) }
app.post('/api/transaksi/:id/bayar', authRequired, requireRole('customer'), async (req, res) => {
  const { metode, jumlah, bukti_bayar } = req.body || {};
  if (!metode || jumlah === undefined || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'Metode dan jumlah (> 0) wajib diisi.' });
  }
  const trx = await db.get('SELECT * FROM Transaksi WHERE id_transaksi = ?', [req.params.id]);
  if (!trx) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  if (trx.id_user !== req.user.id) return res.status(403).json({ message: 'Transaksi ini bukan milik Anda.' });
  const result = await db.run('INSERT INTO Pembayaran_Produk (id_transaksi, id_admin, metode, jumlah, bukti_bayar, tanggal, status_verifikasi) VALUES (?, ?, ?, ?, ?, ?, ?)', [trx.id_transaksi, null, metode, Number(jumlah), bukti_bayar || null, nowSql(), 'Menunggu']);
  const row = await db.get('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Pembayaran produk berhasil dicatat, menunggu verifikasi admin.', pembayaran: row });
});

// PATCH /api/bayar-produk/:id/verifikasi — admin.
// Body: { status_verifikasi: 'Terverifikasi' | 'Ditolak' }
app.patch('/api/bayar-produk/:id/verifikasi', authRequired, requireRole('admin'), async (req, res) => {
  const { status_verifikasi } = req.body || {};
  if (!['Terverifikasi', 'Ditolak'].includes(status_verifikasi)) {
    return res.status(400).json({ message: "status_verifikasi harus 'Terverifikasi' atau 'Ditolak'." });
  }
  const row = await db.get('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Pembayaran tidak ditemukan.' });
  await db.run('UPDATE Pembayaran_Produk SET status_verifikasi = ?, id_admin = ? WHERE id_bayar_produk = ?', [status_verifikasi, req.user.id, row.id_bayar_produk]);
  // Status transaksi ikut berubah supaya customer tahu hasilnya.
  const statusTrx = status_verifikasi === 'Terverifikasi' ? 'Terverifikasi' : 'Pembayaran Ditolak';
  await db.run('UPDATE Transaksi SET status = ? WHERE id_transaksi = ?', [statusTrx, row.id_transaksi]);
  const updated = await db.get('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?', [row.id_bayar_produk]);
  res.json({ message: `Pembayaran ${status_verifikasi === 'Terverifikasi' ? 'terverifikasi' : 'ditolak'}.`, pembayaran: updated });
});

// ---------------------------------------------------------------------------
// PENGIRIMAN
// ---------------------------------------------------------------------------
// POST /api/transaksi/:id/pengiriman — admin.
// Body: { kurir, no_resi, alamat_kirim, tgl_kirim? (default hari ini) }
app.post('/api/transaksi/:id/pengiriman', authRequired, requireRole('admin'), async (req, res) => {
  const { kurir, no_resi, alamat_kirim, tgl_kirim } = req.body || {};
  if (!kurir || !alamat_kirim) {
    return res.status(400).json({ message: 'Kurir dan alamat_kirim wajib diisi.' });
  }
  const trx = await db.get('SELECT * FROM Transaksi WHERE id_transaksi = ?', [req.params.id]);
  if (!trx) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  const existing = await db.get('SELECT * FROM Pengiriman WHERE id_transaksi = ?', [trx.id_transaksi]);
  if (existing) return res.status(409).json({ message: 'Pengiriman untuk transaksi ini sudah ada.' });
  const result = await db.run('INSERT INTO Pengiriman (id_transaksi, kurir, no_resi, alamat_kirim, tgl_kirim, status) VALUES (?, ?, ?, ?, ?, ?)', [trx.id_transaksi, kurir, no_resi || null, alamat_kirim, tgl_kirim || today(), 'Dikirim']);
  const row = await db.get('SELECT * FROM Pengiriman WHERE id_pengiriman = ?', [result.lastInsertRowid]);
  res.status(201).json({ message: 'Pengiriman berhasil dibuat.', pengiriman: row });
});

// PATCH /api/pengiriman/:id/status — admin.
// Body: { status } — kalau 'Diterima', tgl_terima otomatis diisi hari ini.
app.patch('/api/pengiriman/:id/status', authRequired, requireRole('admin'), async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ message: 'Status wajib diisi.' });
  const row = await db.get('SELECT * FROM Pengiriman WHERE id_pengiriman = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Pengiriman tidak ditemukan.' });
  const tgl_terima = status === 'Diterima' ? today() : row.tgl_terima;
  await db.run('UPDATE Pengiriman SET status = ?, tgl_terima = ? WHERE id_pengiriman = ?', [status, tgl_terima, row.id_pengiriman]);
  const updated = await db.get('SELECT * FROM Pengiriman WHERE id_pengiriman = ?', [row.id_pengiriman]);
  res.json({ message: 'Status pengiriman diperbarui.', pengiriman: updated });
});

// ---------------------------------------------------------------------------
// NOTIFIKASI
// ---------------------------------------------------------------------------
// GET /api/notifikasi — customer: notifikasi tiket miliknya;
// teknisi: tiket yang di-assign; admin: semua.
app.get('/api/notifikasi', authRequired, async (req, res) => {
  let rows;
  if (req.user.role === 'admin') {
    rows = await db.all('SELECT * FROM Notifikasi ORDER BY tanggal DESC LIMIT 50');
  } else if (req.user.role === 'customer') {
    rows = await db.all(`SELECT n.* FROM Notifikasi n JOIN Tiket_Servis t ON t.id_tiket = n.id_tiket
       WHERE t.id_user = ? ORDER BY n.tanggal DESC LIMIT 50`, [req.user.id]);
  } else {
    rows = await db.all(`SELECT n.* FROM Notifikasi n JOIN Tiket_Servis t ON t.id_tiket = n.id_tiket
       WHERE t.id_teknisi = ? ORDER BY n.tanggal DESC LIMIT 50`, [req.user.id]);
  }
  res.json({ notifikasi: rows });
});

// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).json({ message: 'Endpoint tidak ditemukan: ' + req.method + ' ' + req.path });
});

// Siapkan database MySQL dulu (buat database/tabel/migrasi/seed),
// baru nyalakan server. Kalau MySQL Laragon belum jalan, berhenti
// dengan pesan yang jelas.
(async () => {
  try {
    await db.init();
    console.log('Database MySQL `serviqo` siap.');
  } catch (err) {
    console.error('Gagal menyiapkan database MySQL:', err.message);
    console.error('Pastikan MySQL Laragon menyala (localhost:3306, user root, tanpa password)');
    console.error('atau atur DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME di file .env');
    process.exit(1);
  }
  app.listen(PORT, () => {
    console.log(`ServiQo backend v2 jalan di http://localhost:${PORT}`);
    console.log(`Cek kesehatan: http://localhost:${PORT}/api/health`);
  });
})();
