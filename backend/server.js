// server.js — Backend ServiQo v2, sesuai LRS/ERD (19 tabel)
// Cara jalan: npm install lalu npm run dev
// API jalan di http://localhost:3000
// Butuh Node.js 22+ (untuk SQLite bawaan Node, node:sqlite).
// Semua endpoint tulis memakai JWT auth (authRequired) + cek role (requireRole).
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
function addRiwayat(id_tiket, status, keterangan) {
  db.prepare('INSERT INTO Riwayat_Status (id_tiket, status, tanggal, keterangan) VALUES (?, ?, ?, ?)')
    .run(id_tiket, status, now(), keterangan || null);
}
function addNotifikasi(id_tiket, pesan) {
  db.prepare('INSERT INTO Notifikasi (id_tiket, pesan, tanggal) VALUES (?, ?, ?)')
    .run(id_tiket, pesan, now());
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

function getTiketOr404(req, res) {
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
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

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: 'ServiQo backend v2 (LRS 19 tabel)', time: now() });
});

// ---------------------------------------------------------------------------
// AUTH
// ---------------------------------------------------------------------------
// POST /api/auth/register — daftar User baru (role customer).
// Body: { nama, email, username, password, no_hp (atau no_telepon), alamat }
app.post('/api/auth/register', (req, res) => {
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
    const result = db.prepare(
      'INSERT INTO User (nama, email, password, no_hp, alamat, username) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(nama.trim(), email.trim().toLowerCase(), hash, no_hp, alamat || null, username.trim());
    const row = db.prepare('SELECT * FROM User WHERE id_user = ?').get(result.lastInsertRowid);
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
app.post('/api/auth/google', (req, res) => {
  const { google_id, email, nama } = req.body || {};
  if (!google_id || !email) {
    return res.status(400).json({ message: 'google_id dan email wajib diisi.' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ message: 'Format email tidak valid.' });
  }
  try {
    let row = db.prepare('SELECT * FROM User WHERE google_id = ?').get(String(google_id));
    if (!row) {
      row = db.prepare('SELECT * FROM User WHERE email = ?').get(cleanEmail);
      if (row) {
        // Akun email sudah ada (daftar manual): tautkan google_id-nya.
        db.prepare('UPDATE User SET google_id = ? WHERE id_user = ?').run(String(google_id), row.id_user);
        row = db.prepare('SELECT * FROM User WHERE id_user = ?').get(row.id_user);
      }
    }
    if (!row) {
      // Buat akun baru: username dari bagian depan email, dipastikan unik.
      const base = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'user';
      let username = base;
      let n = 1;
      while (db.prepare('SELECT 1 FROM User WHERE username = ?').get(username)) {
        n += 1;
        username = base + n;
      }
      const hash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
      const result = db.prepare(
        'INSERT INTO User (nama, email, password, google_id, username) VALUES (?, ?, ?, ?, ?)'
      ).run((nama || cleanEmail.split('@')[0]).trim(), cleanEmail, hash, String(google_id), username);
      row = db.prepare('SELECT * FROM User WHERE id_user = ?').get(result.lastInsertRowid);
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
app.post('/api/auth/login', (req, res) => {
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
    const otherRole = (() => {
      if (role !== 'admin') {
        const sql = key.includes('@')
          ? 'SELECT 1 FROM Admin WHERE email = ?'
          : 'SELECT 1 FROM Admin WHERE username = ?';
        if (db.prepare(sql).get(key.toLowerCase())) return 'admin';
      }
      if (role !== 'customer') {
        const sql = key.includes('@') ? 'SELECT 1 FROM User WHERE email = ?' : 'SELECT 1 FROM User WHERE username = ?';
        if (db.prepare(sql).get(key.toLowerCase())) return 'customer';
      }
      if (role !== 'teknisi') {
        const sql = key.includes('@') ? 'SELECT 1 FROM Teknisi WHERE email = ?' : 'SELECT 1 FROM Teknisi WHERE username = ?';
        if (db.prepare(sql).get(key.toLowerCase())) return 'teknisi';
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
      const row = db.prepare(sql).get(key.toLowerCase());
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
      const row = db.prepare(sql).get(key.toLowerCase());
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
    const row = db.prepare(sql).get(key.toLowerCase());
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
app.post('/api/auth/forgot-password', (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ message: 'Email wajib diisi.' });

  const row = db.prepare('SELECT * FROM User WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!row) return res.json({ message: 'Jika email terdaftar, link reset sudah dikirim.' });

  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + 60 * 60 * 1000; // 1 jam
  db.prepare('UPDATE User SET reset_token = ?, reset_token_expires = ? WHERE id_user = ?')
    .run(token, expires, row.id_user);
  return res.json({
    message: 'Link reset dibuat (mode demo, tanpa kirim email).',
    // HAPUS baris reset_token ini kalau sudah pakai kirim email beneran:
    reset_token: token,
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword || newPassword.length < 6) {
    return res.status(400).json({ message: 'Token dan password baru (min. 6 karakter) wajib diisi.' });
  }
  const row = db.prepare('SELECT * FROM User WHERE reset_token = ?').get(token);
  if (!row || !row.reset_token_expires || row.reset_token_expires < Date.now()) {
    return res.status(400).json({ message: 'Token reset tidak valid atau sudah kedaluwarsa.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE User SET password = ?, reset_token = NULL, reset_token_expires = NULL WHERE id_user = ?')
    .run(hash, row.id_user);
  return res.json({ message: 'Password berhasil direset. Silakan login dengan password baru.' });
});

// GET /api/auth/me — data akun yang sedang login
app.get('/api/auth/me', authRequired, (req, res) => {
  let row = null;
  if (req.user.role === 'admin') row = db.prepare('SELECT * FROM Admin WHERE id_admin = ?').get(req.user.id);
  else if (req.user.role === 'customer') row = db.prepare('SELECT * FROM User WHERE id_user = ?').get(req.user.id);
  else row = db.prepare('SELECT * FROM Teknisi WHERE id_teknisi = ?').get(req.user.id);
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
app.put('/api/auth/me', authRequired, (req, res) => {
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
      sets.push(col + ' = ?');
      params.push(col === 'nama' ? String(values[col]).trim() : values[col]);
    }
  }
  if (sets.length === 0) {
    return res.status(400).json({ message: 'Tidak ada field yang bisa diubah. Kirim nama, no_hp, alamat, atau keahlian.' });
  }
  db.prepare('UPDATE ' + meta.table + ' SET ' + sets.join(', ') + ' WHERE ' + meta.idCol + ' = ?').run(...params, req.user.id);
  const row = db.prepare('SELECT * FROM ' + meta.table + ' WHERE ' + meta.idCol + ' = ?').get(req.user.id);
  if (!row) return res.status(404).json({ message: 'Akun tidak ditemukan.' });
  res.json({ message: 'Profil berhasil diperbarui.', user: { ...meta.pub(row), role: req.user.role } });
});

// POST /api/auth/change-password — ganti password akun yang sedang login.
// Body: { oldPassword, newPassword }. Password baru minimal 6 karakter.
// Password lama diverifikasi dengan bcrypt; kalau salah, ditolak (400).
app.post('/api/auth/change-password', authRequired, (req, res) => {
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

  const row = db.prepare('SELECT * FROM ' + meta.table + ' WHERE ' + meta.idCol + ' = ?').get(req.user.id);
  if (!row) return res.status(404).json({ message: 'Akun tidak ditemukan.' });
  if (!row.password || !bcrypt.compareSync(oldPassword, row.password)) {
    return res.status(400).json({ message: 'Password lama salah.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE ' + meta.table + ' SET password = ? WHERE ' + meta.idCol + ' = ?').run(hash, req.user.id);
  res.json({ message: 'Password berhasil diubah. Silakan login dengan password baru.' });
});

// ---------------------------------------------------------------------------
// USERS & TEKNISI (ADMIN)
// ---------------------------------------------------------------------------
// GET /api/users — admin lihat semua customer (User).
// Kolom dipilih eksplisit supaya password, reset_token,
// reset_token_expires, dan google_id TIDAK PERNAH ikut terkirim.
app.get('/api/users', authRequired, requireRole('admin'), (req, res) => {
  const rows = db.prepare('SELECT id_user, nama, email, username, no_hp, alamat FROM User ORDER BY id_user').all();
  res.json({ users: rows });
});

// GET /api/teknisi — admin lihat semua teknisi.
// Kolom dipilih eksplisit supaya password TIDAK PERNAH ikut terkirim.
app.get('/api/teknisi', authRequired, requireRole('admin'), (req, res) => {
  const rows = db.prepare('SELECT id_teknisi, nama, no_hp, keahlian, email, username FROM Teknisi ORDER BY id_teknisi').all();
  res.json({ teknisi: rows });
});

// ---------------------------------------------------------------------------
// KONSULTASI
// ---------------------------------------------------------------------------
// POST /api/konsultasi — customer bertanya lewat kanal chat.
// Body: { kanal: WhatsApp|Instagram|Messenger|Telepon, kontak, pesan }
app.post('/api/konsultasi', authRequired, requireRole('customer'), (req, res) => {
  const { kanal, kontak, pesan } = req.body || {};
  if (!kanal || !KANAL.includes(kanal)) {
    return res.status(400).json({ message: 'Kanal harus salah satu: ' + KANAL.join(', ') + '.' });
  }
  if (!pesan) return res.status(400).json({ message: 'Pesan konsultasi wajib diisi.' });
  const result = db.prepare(
    'INSERT INTO Konsultasi (id_user, kanal, kontak, pesan, tanggal, status) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, kanal, kontak || null, pesan, now(), 'Baru');
  const row = db.prepare('SELECT * FROM Konsultasi WHERE id_konsultasi = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Konsultasi berhasil dikirim.', konsultasi: row });
});

// GET /api/konsultasi — admin lihat semua, customer lihat miliknya.
app.get('/api/konsultasi', authRequired, requireRole('admin', 'customer'), (req, res) => {
  const rows = req.user.role === 'admin'
    ? db.prepare('SELECT * FROM Konsultasi ORDER BY tanggal DESC').all()
    : db.prepare('SELECT * FROM Konsultasi WHERE id_user = ? ORDER BY tanggal DESC').all(req.user.id);
  res.json({ konsultasi: rows });
});

// PATCH /api/konsultasi/:id/status — admin ubah status (mis. Dijawab/Selesai)
app.patch('/api/konsultasi/:id/status', authRequired, requireRole('admin'), (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ message: 'Status wajib diisi.' });
  const row = db.prepare('SELECT * FROM Konsultasi WHERE id_konsultasi = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Konsultasi tidak ditemukan.' });
  db.prepare('UPDATE Konsultasi SET status = ? WHERE id_konsultasi = ?').run(status, req.params.id);
  res.json({ message: 'Status konsultasi diperbarui.', konsultasi: { ...row, status } });
});

// ---------------------------------------------------------------------------
// PERANGKAT
// ---------------------------------------------------------------------------
// POST /api/perangkat — customer daftarkan perangkatnya.
// Body: { jenis, merek, model, no_seri }
app.post('/api/perangkat', authRequired, requireRole('customer'), (req, res) => {
  const { jenis, merek, model, no_seri } = req.body || {};
  if (!jenis) return res.status(400).json({ message: 'Jenis perangkat wajib diisi (mis. Laptop, HP, Printer).' });
  const result = db.prepare(
    'INSERT INTO Perangkat (id_user, jenis, merek, model, no_seri) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, jenis, merek || null, model || null, no_seri || null);
  const row = db.prepare('SELECT * FROM Perangkat WHERE id_perangkat = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Perangkat berhasil didaftarkan.', perangkat: row });
});

// GET /api/perangkat — perangkat milik customer yang login
app.get('/api/perangkat', authRequired, requireRole('customer', 'admin'), (req, res) => {
  const rows = req.user.role === 'admin'
    ? db.prepare('SELECT * FROM Perangkat ORDER BY id_perangkat DESC').all()
    : db.prepare('SELECT * FROM Perangkat WHERE id_user = ? ORDER BY id_perangkat DESC').all(req.user.id);
  res.json({ perangkat: rows });
});

// GET /api/perangkat/:id
app.get('/api/perangkat/:id', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM Perangkat WHERE id_perangkat = ?').get(req.params.id);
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
app.post('/api/tiket', authRequired, requireRole('customer'), (req, res) => {
  const { id_perangkat, keluhan } = req.body || {};
  if (!id_perangkat || !keluhan) {
    return res.status(400).json({ message: 'id_perangkat dan keluhan wajib diisi.' });
  }
  const perangkat = db.prepare('SELECT * FROM Perangkat WHERE id_perangkat = ?').get(id_perangkat);
  if (!perangkat) return res.status(404).json({ message: 'Perangkat tidak ditemukan.' });
  if (perangkat.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Perangkat ini bukan milik Anda.' });
  }
  const result = db.prepare(
    'INSERT INTO Tiket_Servis (id_user, id_perangkat, keluhan, tgl_masuk, status) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, id_perangkat, keluhan, now(), 'Dibuat');
  const id = result.lastInsertRowid;
  addRiwayat(id, 'Dibuat', 'Tiket dibuat oleh customer.');
  addNotifikasi(id, `Tiket servis #${id} dibuat: ${keluhan.slice(0, 80)}`);
  const row = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(id);
  res.status(201).json({ message: 'Tiket servis berhasil dibuat.', tiket: row });
});

// GET /api/tiket — customer: miliknya; teknisi: yang di-assign; admin: semua.
// Query opsional: ?status=Dibuat
app.get('/api/tiket', authRequired, (req, res) => {
  const { status } = req.query;
  let rows;
  if (req.user.role === 'admin') {
    rows = status
      ? db.prepare('SELECT * FROM Tiket_Servis WHERE status = ? ORDER BY tgl_masuk DESC').all(status)
      : db.prepare('SELECT * FROM Tiket_Servis ORDER BY tgl_masuk DESC').all();
  } else if (req.user.role === 'customer') {
    rows = status
      ? db.prepare('SELECT * FROM Tiket_Servis WHERE id_user = ? AND status = ? ORDER BY tgl_masuk DESC').all(req.user.id, status)
      : db.prepare('SELECT * FROM Tiket_Servis WHERE id_user = ? ORDER BY tgl_masuk DESC').all(req.user.id);
  } else {
    rows = status
      ? db.prepare('SELECT * FROM Tiket_Servis WHERE id_teknisi = ? AND status = ? ORDER BY tgl_masuk DESC').all(req.user.id, status)
      : db.prepare('SELECT * FROM Tiket_Servis WHERE id_teknisi = ? ORDER BY tgl_masuk DESC').all(req.user.id);
  }
  res.json({ tiket: rows });
});

// GET /api/tiket/:id — detail lengkap: estimasi, detail perbaikan, QC,
// riwayat status, pembayaran servis.
app.get('/api/tiket/:id', authRequired, (req, res) => {
  const tiket = getTiketOr404(req, res);
  if (!tiket) return;
  const estimasi = db.prepare('SELECT * FROM Estimasi WHERE id_tiket = ? ORDER BY id_estimasi DESC').all(tiket.id_tiket);
  const detail_perbaikan = db.prepare(
    `SELECT dp.*, sc.nama AS nama_suku_cadang, sc.harga AS harga_satuan
     FROM Detail_Perbaikan dp JOIN Suku_Cadang sc ON sc.id_suku_cadang = dp.id_suku_cadang
     WHERE dp.id_tiket = ?`
  ).all(tiket.id_tiket);
  const qc = db.prepare('SELECT * FROM Quality_Control WHERE id_tiket = ? ORDER BY tanggal DESC').all(tiket.id_tiket);
  const riwayat = db.prepare('SELECT * FROM Riwayat_Status WHERE id_tiket = ? ORDER BY tanggal ASC').all(tiket.id_tiket);
  const pembayaran = db.prepare('SELECT * FROM Pembayaran_Servis WHERE id_tiket = ? ORDER BY tanggal DESC').all(tiket.id_tiket);
  const perangkat = db.prepare('SELECT * FROM Perangkat WHERE id_perangkat = ?').get(tiket.id_perangkat);
  res.json({ tiket, perangkat, estimasi, detail_perbaikan, qc, riwayat_status: riwayat, pembayaran });
});

// PATCH /api/tiket/:id/assign — admin tugaskan teknisi.
// Body: { id_teknisi, id_admin? (default admin yang login) }
app.patch('/api/tiket/:id/assign', authRequired, requireRole('admin'), (req, res) => {
  const { id_teknisi, id_admin } = req.body || {};
  if (!id_teknisi) return res.status(400).json({ message: 'id_teknisi wajib diisi.' });
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  const teknisi = db.prepare('SELECT * FROM Teknisi WHERE id_teknisi = ?').get(id_teknisi);
  if (!teknisi) return res.status(404).json({ message: 'Teknisi tidak ditemukan.' });
  const adminId = id_admin || req.user.id;
  const statusBaru = tiket.status === 'Dibuat' ? 'Ditugaskan' : tiket.status;
  db.prepare('UPDATE Tiket_Servis SET id_teknisi = ?, id_admin = ?, status = ? WHERE id_tiket = ?')
    .run(id_teknisi, adminId, statusBaru, tiket.id_tiket);
  addRiwayat(tiket.id_tiket, statusBaru, `Tiket ditugaskan ke teknisi ${teknisi.nama}.`);
  addNotifikasi(tiket.id_tiket, `Tiket #${tiket.id_tiket} ditugaskan ke teknisi ${teknisi.nama}.`);
  const row = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(tiket.id_tiket);
  res.json({ message: 'Teknisi berhasil ditugaskan.', tiket: row });
});

// PATCH /api/tiket/:id/status — admin/teknisi ubah status.
// Teknisi hanya boleh ubah tiket yang di-assign ke dirinya.
// Kalau status 'Selesai', tgl_selesai otomatis diisi.
app.patch('/api/tiket/:id/status', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const { status, keterangan } = req.body || {};
  if (!status || !TIKET_STATUS.includes(status)) {
    return res.status(400).json({ message: 'Status harus salah satu: ' + TIKET_STATUS.join(', ') + '.' });
  }
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const tgl_selesai = status === 'Selesai' ? now() : tiket.tgl_selesai;
  db.prepare('UPDATE Tiket_Servis SET status = ?, tgl_selesai = ? WHERE id_tiket = ?')
    .run(status, tgl_selesai, tiket.id_tiket);
  addRiwayat(tiket.id_tiket, status, keterangan || `Status diubah menjadi ${status} oleh ${req.user.role}.`);
  addNotifikasi(tiket.id_tiket, `Status tiket #${tiket.id_tiket} berubah menjadi ${status}.`);
  const row = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(tiket.id_tiket);
  res.json({ message: 'Status tiket diperbarui.', tiket: row });
});

// ---------------------------------------------------------------------------
// ESTIMASI
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/estimasi — teknisi (yang di-assign) / admin buat estimasi.
// Body: { hasil_diagnosis, biaya, waktu_hari }
app.post('/api/tiket/:id/estimasi', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const { hasil_diagnosis, biaya, waktu_hari } = req.body || {};
  if (biaya === undefined || biaya === null || isNaN(Number(biaya)) || Number(biaya) < 0) {
    return res.status(400).json({ message: 'Biaya wajib diisi dan harus angka >= 0.' });
  }
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const existing = db.prepare('SELECT * FROM Estimasi WHERE id_tiket = ?').get(tiket.id_tiket);
  if (existing) return res.status(409).json({ message: 'Estimasi untuk tiket ini sudah ada.' });
  const result = db.prepare(
    'INSERT INTO Estimasi (id_tiket, hasil_diagnosis, biaya, waktu_hari, status_persetujuan) VALUES (?, ?, ?, ?, ?)'
  ).run(tiket.id_tiket, hasil_diagnosis || null, Number(biaya), waktu_hari || null, 'Menunggu');
  // Status tiket ikut berubah supaya customer tahu ada estimasi menunggu.
  if (tiket.status !== 'Menunggu Persetujuan') {
    db.prepare('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?').run('Menunggu Persetujuan', tiket.id_tiket);
    addRiwayat(tiket.id_tiket, 'Menunggu Persetujuan', 'Estimasi biaya dibuat, menunggu persetujuan customer.');
  }
  addNotifikasi(tiket.id_tiket, `Estimasi untuk tiket #${tiket.id_tiket} sudah dibuat: Rp${Number(biaya).toLocaleString('id-ID')}.`);
  const row = db.prepare('SELECT * FROM Estimasi WHERE id_estimasi = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Estimasi berhasil dibuat.', estimasi: row });
});

// GET /api/tiket/:id/estimasi
app.get('/api/tiket/:id/estimasi', authRequired, (req, res) => {
  const tiket = getTiketOr404(req, res);
  if (!tiket) return;
  const rows = db.prepare('SELECT * FROM Estimasi WHERE id_tiket = ? ORDER BY id_estimasi DESC').all(tiket.id_tiket);
  res.json({ estimasi: rows });
});

// PATCH /api/estimasi/:id/setuju — customer pemilik tiket menyetujui/menolak.
// Body: { persetujuan: 'Disetujui' | 'Ditolak' }
app.patch('/api/estimasi/:id/setuju', authRequired, requireRole('customer'), (req, res) => {
  const { persetujuan } = req.body || {};
  if (!['Disetujui', 'Ditolak'].includes(persetujuan)) {
    return res.status(400).json({ message: "Persetujuan harus 'Disetujui' atau 'Ditolak'." });
  }
  const estimasi = db.prepare('SELECT * FROM Estimasi WHERE id_estimasi = ?').get(req.params.id);
  if (!estimasi) return res.status(404).json({ message: 'Estimasi tidak ditemukan.' });
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(estimasi.id_tiket);
  if (!tiket || tiket.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Estimasi ini bukan milik Anda.' });
  }
  db.prepare('UPDATE Estimasi SET status_persetujuan = ? WHERE id_estimasi = ?').run(persetujuan, estimasi.id_estimasi);
  const statusTiket = persetujuan === 'Disetujui' ? 'Disetujui' : 'Ditolak';
  db.prepare('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?').run(statusTiket, tiket.id_tiket);
  addRiwayat(tiket.id_tiket, statusTiket, `Customer ${persetujuan === 'Disetujui' ? 'menyetujui' : 'menolak'} estimasi.`);
  addNotifikasi(tiket.id_tiket, `Estimasi tiket #${tiket.id_tiket} ${persetujuan === 'Disetujui' ? 'disetujui' : 'ditolak'} customer.`);
  const row = db.prepare('SELECT * FROM Estimasi WHERE id_estimasi = ?').get(estimasi.id_estimasi);
  res.json({ message: `Estimasi ${persetujuan === 'Disetujui' ? 'disetujui' : 'ditolak'}.`, estimasi: row });
});

// ---------------------------------------------------------------------------
// SUKU CADANG
// ---------------------------------------------------------------------------
app.get('/api/suku-cadang', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM Suku_Cadang ORDER BY id_suku_cadang').all();
  res.json({ suku_cadang: rows });
});

app.post('/api/suku-cadang', authRequired, requireRole('admin'), (req, res) => {
  const { nama, harga, stok } = req.body || {};
  if (!nama || harga === undefined || isNaN(Number(harga)) || Number(harga) < 0) {
    return res.status(400).json({ message: 'Nama dan harga (>= 0) wajib diisi.' });
  }
  if (stok !== undefined && (isNaN(Number(stok)) || Number(stok) < 0)) {
    return res.status(400).json({ message: 'Stok harus angka >= 0.' });
  }
  const result = db.prepare('INSERT INTO Suku_Cadang (nama, harga, stok) VALUES (?, ?, ?)')
    .run(nama, Number(harga), stok === undefined ? 0 : Number(stok));
  const row = db.prepare('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Suku cadang berhasil ditambahkan.', suku_cadang: row });
});

// PATCH /api/suku-cadang/:id/stok — admin. Body: { stok } (nilai akhir)
// atau { tambah } (delta, bisa negatif asal stok akhir >= 0).
app.patch('/api/suku-cadang/:id/stok', authRequired, requireRole('admin'), (req, res) => {
  const { stok, tambah } = req.body || {};
  const row = db.prepare('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  let baru;
  if (stok !== undefined) baru = Number(stok);
  else if (tambah !== undefined) baru = row.stok + Number(tambah);
  else return res.status(400).json({ message: 'Kirim { stok } atau { tambah }.' });
  if (isNaN(baru) || baru < 0) return res.status(400).json({ message: 'Stok akhir harus angka >= 0.' });
  db.prepare('UPDATE Suku_Cadang SET stok = ? WHERE id_suku_cadang = ?').run(baru, row.id_suku_cadang);
  res.json({ message: 'Stok diperbarui.', suku_cadang: { ...row, stok: baru } });
});

// POST /api/tiket/:id/detail-perbaikan — teknisi/admin pakai suku cadang.
// Body: { id_suku_cadang, jumlah }. subtotal = harga * jumlah, stok berkurang.
// Ditolak kalau stok kurang.
app.post('/api/tiket/:id/detail-perbaikan', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const { id_suku_cadang, jumlah } = req.body || {};
  if (!id_suku_cadang || !jumlah || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'id_suku_cadang dan jumlah (> 0) wajib diisi.' });
  }
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const suku = db.prepare('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?').get(id_suku_cadang);
  if (!suku) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  if (suku.stok < Number(jumlah)) {
    return res.status(400).json({ message: `Stok tidak cukup. Stok ${suku.nama} tinggal ${suku.stok}.` });
  }
  const subtotal = Number(suku.harga) * Number(jumlah);
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare('UPDATE Suku_Cadang SET stok = stok - ? WHERE id_suku_cadang = ?').run(Number(jumlah), id_suku_cadang);
    const existing = db.prepare('SELECT * FROM Detail_Perbaikan WHERE id_tiket = ? AND id_suku_cadang = ?')
      .get(tiket.id_tiket, id_suku_cadang);
    if (existing) {
      db.prepare('UPDATE Detail_Perbaikan SET jumlah = jumlah + ?, subtotal = subtotal + ? WHERE id_tiket = ? AND id_suku_cadang = ?')
        .run(Number(jumlah), subtotal, tiket.id_tiket, id_suku_cadang);
    } else {
      db.prepare('INSERT INTO Detail_Perbaikan (id_tiket, id_suku_cadang, jumlah, subtotal) VALUES (?, ?, ?, ?)')
        .run(tiket.id_tiket, id_suku_cadang, Number(jumlah), subtotal);
    }
    if (tiket.status === 'Disetujui' || tiket.status === 'Menunggu Persetujuan') {
      db.prepare('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?').run('Dalam Perbaikan', tiket.id_tiket);
      addRiwayat(tiket.id_tiket, 'Dalam Perbaikan', 'Perbaikan dimulai, suku cadang dipakai.');
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ message: 'Gagal menambah detail perbaikan: ' + err.message });
  }
  const row = db.prepare('SELECT * FROM Detail_Perbaikan WHERE id_tiket = ? AND id_suku_cadang = ?')
    .get(tiket.id_tiket, id_suku_cadang);
  res.status(201).json({ message: 'Suku cadang berhasil ditambahkan ke perbaikan.', detail_perbaikan: row });
});

// ---------------------------------------------------------------------------
// PENGADAAN
// ---------------------------------------------------------------------------
// POST /api/pengadaan — admin beli stok suku cadang / teknisi mengajukan penambahan stok; stok otomatis bertambah.
// Pengajuan teknisi dicatat dengan id_admin NULL (id teknisi bukan FK ke Admin, jadi tidak bisa diisi id teknisi).
// Body: { id_suku_cadang, supplier, jumlah, tanggal? (default hari ini) }
app.post('/api/pengadaan', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const { id_suku_cadang, supplier, jumlah, tanggal } = req.body || {};
  if (!id_suku_cadang || !jumlah || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'id_suku_cadang dan jumlah (> 0) wajib diisi.' });
  }
  const suku = db.prepare('SELECT * FROM Suku_Cadang WHERE id_suku_cadang = ?').get(id_suku_cadang);
  if (!suku) return res.status(404).json({ message: 'Suku cadang tidak ditemukan.' });
  const idAdmin = req.user.role === 'admin' ? req.user.id : null;
  try {
    db.exec('BEGIN IMMEDIATE');
    const result = db.prepare(
      'INSERT INTO Pengadaan (id_suku_cadang, id_admin, supplier, jumlah, tanggal) VALUES (?, ?, ?, ?, ?)'
    ).run(id_suku_cadang, idAdmin, supplier || null, Number(jumlah), tanggal || today());
    db.prepare('UPDATE Suku_Cadang SET stok = stok + ? WHERE id_suku_cadang = ?').run(Number(jumlah), id_suku_cadang);
    db.exec('COMMIT');
    const row = db.prepare('SELECT * FROM Pengadaan WHERE id_pengadaan = ?').get(result.lastInsertRowid);
    return res.status(201).json({ message: 'Pengadaan berhasil, stok bertambah.', pengadaan: row });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ message: 'Gagal pengadaan: ' + err.message });
  }
});

app.get('/api/pengadaan', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const rows = db.prepare('SELECT * FROM Pengadaan ORDER BY tanggal DESC, id_pengadaan DESC').all();
  res.json({ pengadaan: rows });
});

// ---------------------------------------------------------------------------
// QUALITY CONTROL
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/qc — teknisi/admin. Body: { hasil: Lulus|Tidak Lulus, catatan }
app.post('/api/tiket/:id/qc', authRequired, requireRole('admin', 'teknisi'), (req, res) => {
  const { hasil, catatan } = req.body || {};
  if (!['Lulus', 'Tidak Lulus'].includes(hasil)) {
    return res.status(400).json({ message: "Hasil harus 'Lulus' atau 'Tidak Lulus'." });
  }
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'teknisi' && tiket.id_teknisi !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini tidak ditugaskan ke Anda.' });
  }
  const result = db.prepare(
    'INSERT INTO Quality_Control (id_tiket, tanggal, hasil, catatan) VALUES (?, ?, ?, ?)'
  ).run(tiket.id_tiket, now(), hasil, catatan || null);
  if (hasil === 'Lulus' && tiket.status !== 'Selesai') {
    db.prepare('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?').run('Menunggu QC', tiket.id_tiket);
    addRiwayat(tiket.id_tiket, 'Menunggu QC', 'QC lulus, menunggu penyelesaian tiket.');
  } else if (hasil === 'Tidak Lulus') {
    db.prepare('UPDATE Tiket_Servis SET status = ? WHERE id_tiket = ?').run('Dalam Perbaikan', tiket.id_tiket);
    addRiwayat(tiket.id_tiket, 'Dalam Perbaikan', 'QC tidak lulus, perbaikan dilanjutkan.');
  }
  addNotifikasi(tiket.id_tiket, `QC tiket #${tiket.id_tiket}: ${hasil}.`);
  const row = db.prepare('SELECT * FROM Quality_Control WHERE id_qc = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Hasil QC berhasil dicatat.', qc: row });
});

app.get('/api/tiket/:id/qc', authRequired, (req, res) => {
  const tiket = getTiketOr404(req, res);
  if (!tiket) return;
  const rows = db.prepare('SELECT * FROM Quality_Control WHERE id_tiket = ? ORDER BY tanggal DESC').all(tiket.id_tiket);
  res.json({ qc: rows });
});

// ---------------------------------------------------------------------------
// PEMBAYARAN SERVIS
// ---------------------------------------------------------------------------
// POST /api/tiket/:id/bayar — customer pemilik / admin.
// Body: { metode, jumlah, status? }
app.post('/api/tiket/:id/bayar', authRequired, requireRole('customer', 'admin'), (req, res) => {
  const { metode, jumlah, status } = req.body || {};
  if (!metode || jumlah === undefined || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'Metode dan jumlah (> 0) wajib diisi.' });
  }
  const tiket = db.prepare('SELECT * FROM Tiket_Servis WHERE id_tiket = ?').get(req.params.id);
  if (!tiket) return res.status(404).json({ message: 'Tiket tidak ditemukan.' });
  if (req.user.role === 'customer' && tiket.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Tiket ini bukan milik Anda.' });
  }
  const result = db.prepare(
    'INSERT INTO Pembayaran_Servis (id_tiket, id_admin, metode, jumlah, tanggal, status) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(tiket.id_tiket, req.user.role === 'admin' ? req.user.id : null, metode, Number(jumlah), now(), status || 'Menunggu Verifikasi');
  addNotifikasi(tiket.id_tiket, `Pembayaran servis tiket #${tiket.id_tiket} Rp${Number(jumlah).toLocaleString('id-ID')} via ${metode}.`);
  const row = db.prepare('SELECT * FROM Pembayaran_Servis WHERE id_bayar_servis = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Pembayaran servis berhasil dicatat.', pembayaran: row });
});

app.get('/api/tiket/:id/bayar', authRequired, (req, res) => {
  const tiket = getTiketOr404(req, res);
  if (!tiket) return;
  const rows = db.prepare('SELECT * FROM Pembayaran_Servis WHERE id_tiket = ? ORDER BY tanggal DESC').all(tiket.id_tiket);
  res.json({ pembayaran: rows });
});

// ---------------------------------------------------------------------------
// PRODUK
// ---------------------------------------------------------------------------
app.get('/api/produk', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM Produk ORDER BY id_produk').all();
  res.json({ produk: rows });
});

app.post('/api/produk', authRequired, requireRole('admin'), (req, res) => {
  const { nama, kategori, harga, stok, deskripsi } = req.body || {};
  if (!nama || harga === undefined || isNaN(Number(harga)) || Number(harga) < 0) {
    return res.status(400).json({ message: 'Nama dan harga (>= 0) wajib diisi.' });
  }
  if (stok !== undefined && (isNaN(Number(stok)) || Number(stok) < 0)) {
    return res.status(400).json({ message: 'Stok harus angka >= 0.' });
  }
  const result = db.prepare('INSERT INTO Produk (nama, kategori, harga, stok, deskripsi) VALUES (?, ?, ?, ?, ?)')
    .run(nama, kategori || null, Number(harga), stok === undefined ? 0 : Number(stok), deskripsi || null);
  const row = db.prepare('SELECT * FROM Produk WHERE id_produk = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Produk berhasil ditambahkan.', produk: row });
});

app.get('/api/produk/:id', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM Produk WHERE id_produk = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Produk tidak ditemukan.' });
  res.json({ produk: row });
});

// ---------------------------------------------------------------------------
// TRANSAKSI (BELI PRODUK)
// ---------------------------------------------------------------------------
// POST /api/transaksi — customer. Body: { items: [{ id_produk, jumlah }] }
// Total dihitung dari harga produk di database (bukan dari input user),
// stok dicek dan dikurangi, Detail_Transaksi dibuat per item.
app.post('/api/transaksi', authRequired, requireRole('customer'), (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'items wajib diisi, contoh: [{ "id_produk": 1, "jumlah": 2 }].' });
  }
  try {
    db.exec('BEGIN IMMEDIATE');
    let total = 0;
    const lines = [];
    for (const item of items) {
      const id_produk = item.id_produk;
      const jumlah = Number(item.jumlah);
      if (!id_produk || !jumlah || jumlah <= 0) {
        throw Object.assign(new Error('Setiap item wajib punya id_produk dan jumlah (> 0).'), { status: 400 });
      }
      const produk = db.prepare('SELECT * FROM Produk WHERE id_produk = ?').get(id_produk);
      if (!produk) throw Object.assign(new Error(`Produk id ${id_produk} tidak ditemukan.`), { status: 404 });
      if (produk.stok < jumlah) {
        throw Object.assign(new Error(`Stok tidak cukup. Stok ${produk.nama} tinggal ${produk.stok}.`), { status: 400 });
      }
      const subtotal = Number(produk.harga) * jumlah;
      total += subtotal;
      lines.push({ id_produk, jumlah, harga: Number(produk.harga), subtotal });
    }
    const result = db.prepare(
      'INSERT INTO Transaksi (id_user, tanggal, total, status) VALUES (?, ?, ?, ?)'
    ).run(req.user.id, now(), total, 'Menunggu Pembayaran');
    const id_transaksi = result.lastInsertRowid;
    const insertDetail = db.prepare(
      'INSERT INTO Detail_Transaksi (id_transaksi, id_produk, jumlah, harga, subtotal) VALUES (?, ?, ?, ?, ?)'
    );
    const kurangStok = db.prepare('UPDATE Produk SET stok = stok - ? WHERE id_produk = ?');
    for (const line of lines) {
      insertDetail.run(id_transaksi, line.id_produk, line.jumlah, line.harga, line.subtotal);
      kurangStok.run(line.jumlah, line.id_produk);
    }
    db.exec('COMMIT');
    const row = db.prepare('SELECT * FROM Transaksi WHERE id_transaksi = ?').get(id_transaksi);
    return res.status(201).json({ message: 'Transaksi berhasil dibuat.', transaksi: row, detail: lines });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    if (err.status) return res.status(err.status).json({ message: err.message });
    return res.status(500).json({ message: 'Gagal membuat transaksi: ' + err.message });
  }
});

// GET /api/transaksi — customer: miliknya; admin: semua.
app.get('/api/transaksi', authRequired, requireRole('customer', 'admin'), (req, res) => {
  const rows = req.user.role === 'admin'
    ? db.prepare('SELECT * FROM Transaksi ORDER BY tanggal DESC').all()
    : db.prepare('SELECT * FROM Transaksi WHERE id_user = ? ORDER BY tanggal DESC').all(req.user.id);
  res.json({ transaksi: rows });
});

// GET /api/transaksi/:id — detail + pembayaran produk + pengiriman
app.get('/api/transaksi/:id', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM Transaksi WHERE id_transaksi = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  if (req.user.role === 'customer' && row.id_user !== req.user.id) {
    return res.status(403).json({ message: 'Transaksi ini bukan milik Anda.' });
  }
  if (req.user.role === 'teknisi') return res.status(403).json({ message: 'Teknisi tidak bisa melihat transaksi.' });
  const detail = db.prepare(
    `SELECT dt.*, p.nama AS nama_produk
     FROM Detail_Transaksi dt JOIN Produk p ON p.id_produk = dt.id_produk
     WHERE dt.id_transaksi = ?`
  ).all(row.id_transaksi);
  const pembayaran = db.prepare('SELECT * FROM Pembayaran_Produk WHERE id_transaksi = ? ORDER BY tanggal DESC').all(row.id_transaksi);
  const pengiriman = db.prepare('SELECT * FROM Pengiriman WHERE id_transaksi = ? ORDER BY id_pengiriman DESC').all(row.id_transaksi);
  res.json({ transaksi: row, detail, pembayaran, pengiriman });
});

// ---------------------------------------------------------------------------
// PEMBAYARAN PRODUK
// ---------------------------------------------------------------------------
// POST /api/transaksi/:id/bayar — customer pemilik.
// Body: { metode, jumlah, bukti_bayar? (nama file / URL bukti) }
app.post('/api/transaksi/:id/bayar', authRequired, requireRole('customer'), (req, res) => {
  const { metode, jumlah, bukti_bayar } = req.body || {};
  if (!metode || jumlah === undefined || isNaN(Number(jumlah)) || Number(jumlah) <= 0) {
    return res.status(400).json({ message: 'Metode dan jumlah (> 0) wajib diisi.' });
  }
  const trx = db.prepare('SELECT * FROM Transaksi WHERE id_transaksi = ?').get(req.params.id);
  if (!trx) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  if (trx.id_user !== req.user.id) return res.status(403).json({ message: 'Transaksi ini bukan milik Anda.' });
  const result = db.prepare(
    'INSERT INTO Pembayaran_Produk (id_transaksi, id_admin, metode, jumlah, bukti_bayar, tanggal, status_verifikasi) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(trx.id_transaksi, null, metode, Number(jumlah), bukti_bayar || null, now(), 'Menunggu');
  const row = db.prepare('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Pembayaran produk berhasil dicatat, menunggu verifikasi admin.', pembayaran: row });
});

// PATCH /api/bayar-produk/:id/verifikasi — admin.
// Body: { status_verifikasi: 'Terverifikasi' | 'Ditolak' }
app.patch('/api/bayar-produk/:id/verifikasi', authRequired, requireRole('admin'), (req, res) => {
  const { status_verifikasi } = req.body || {};
  if (!['Terverifikasi', 'Ditolak'].includes(status_verifikasi)) {
    return res.status(400).json({ message: "status_verifikasi harus 'Terverifikasi' atau 'Ditolak'." });
  }
  const row = db.prepare('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Pembayaran tidak ditemukan.' });
  db.prepare('UPDATE Pembayaran_Produk SET status_verifikasi = ?, id_admin = ? WHERE id_bayar_produk = ?')
    .run(status_verifikasi, req.user.id, row.id_bayar_produk);
  // Status transaksi ikut berubah supaya customer tahu hasilnya.
  const statusTrx = status_verifikasi === 'Terverifikasi' ? 'Terverifikasi' : 'Pembayaran Ditolak';
  db.prepare('UPDATE Transaksi SET status = ? WHERE id_transaksi = ?').run(statusTrx, row.id_transaksi);
  const updated = db.prepare('SELECT * FROM Pembayaran_Produk WHERE id_bayar_produk = ?').get(row.id_bayar_produk);
  res.json({ message: `Pembayaran ${status_verifikasi === 'Terverifikasi' ? 'terverifikasi' : 'ditolak'}.`, pembayaran: updated });
});

// ---------------------------------------------------------------------------
// PENGIRIMAN
// ---------------------------------------------------------------------------
// POST /api/transaksi/:id/pengiriman — admin.
// Body: { kurir, no_resi, alamat_kirim, tgl_kirim? (default hari ini) }
app.post('/api/transaksi/:id/pengiriman', authRequired, requireRole('admin'), (req, res) => {
  const { kurir, no_resi, alamat_kirim, tgl_kirim } = req.body || {};
  if (!kurir || !alamat_kirim) {
    return res.status(400).json({ message: 'Kurir dan alamat_kirim wajib diisi.' });
  }
  const trx = db.prepare('SELECT * FROM Transaksi WHERE id_transaksi = ?').get(req.params.id);
  if (!trx) return res.status(404).json({ message: 'Transaksi tidak ditemukan.' });
  const existing = db.prepare('SELECT * FROM Pengiriman WHERE id_transaksi = ?').get(trx.id_transaksi);
  if (existing) return res.status(409).json({ message: 'Pengiriman untuk transaksi ini sudah ada.' });
  const result = db.prepare(
    'INSERT INTO Pengiriman (id_transaksi, kurir, no_resi, alamat_kirim, tgl_kirim, status) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(trx.id_transaksi, kurir, no_resi || null, alamat_kirim, tgl_kirim || today(), 'Dikirim');
  const row = db.prepare('SELECT * FROM Pengiriman WHERE id_pengiriman = ?').get(result.lastInsertRowid);
  res.status(201).json({ message: 'Pengiriman berhasil dibuat.', pengiriman: row });
});

// PATCH /api/pengiriman/:id/status — admin.
// Body: { status } — kalau 'Diterima', tgl_terima otomatis diisi hari ini.
app.patch('/api/pengiriman/:id/status', authRequired, requireRole('admin'), (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ message: 'Status wajib diisi.' });
  const row = db.prepare('SELECT * FROM Pengiriman WHERE id_pengiriman = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Pengiriman tidak ditemukan.' });
  const tgl_terima = status === 'Diterima' ? today() : row.tgl_terima;
  db.prepare('UPDATE Pengiriman SET status = ?, tgl_terima = ? WHERE id_pengiriman = ?')
    .run(status, tgl_terima, row.id_pengiriman);
  const updated = db.prepare('SELECT * FROM Pengiriman WHERE id_pengiriman = ?').get(row.id_pengiriman);
  res.json({ message: 'Status pengiriman diperbarui.', pengiriman: updated });
});

// ---------------------------------------------------------------------------
// NOTIFIKASI
// ---------------------------------------------------------------------------
// GET /api/notifikasi — customer: notifikasi tiket miliknya;
// teknisi: tiket yang di-assign; admin: semua.
app.get('/api/notifikasi', authRequired, (req, res) => {
  let rows;
  if (req.user.role === 'admin') {
    rows = db.prepare('SELECT * FROM Notifikasi ORDER BY tanggal DESC LIMIT 50').all();
  } else if (req.user.role === 'customer') {
    rows = db.prepare(
      `SELECT n.* FROM Notifikasi n JOIN Tiket_Servis t ON t.id_tiket = n.id_tiket
       WHERE t.id_user = ? ORDER BY n.tanggal DESC LIMIT 50`
    ).all(req.user.id);
  } else {
    rows = db.prepare(
      `SELECT n.* FROM Notifikasi n JOIN Tiket_Servis t ON t.id_tiket = n.id_tiket
       WHERE t.id_teknisi = ? ORDER BY n.tanggal DESC LIMIT 50`
    ).all(req.user.id);
  }
  res.json({ notifikasi: rows });
});

// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).json({ message: 'Endpoint tidak ditemukan: ' + req.method + ' ' + req.path });
});

app.listen(PORT, () => {
  console.log(`ServiQo backend v2 jalan di http://localhost:${PORT}`);
  console.log(`Cek kesehatan: http://localhost:${PORT}/api/health`);
});
