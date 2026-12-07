// db.js — ServiQo v2, sesuai LRS/ERD (19 tabel)
// SQLite bawaan Node.js (node:sqlite, butuh Node 22+). Tidak perlu MySQL/XAMPP.
// File serviqo.db dibuat otomatis di folder ini saat server pertama jalan.
// Nama tabel dan kolom mengikuti LRS persis. ENUM MySQL diubah jadi TEXT CHECK,
// DECIMAL(12,2) jadi NUMERIC, DATETIME/DATE jadi TEXT (format ISO).
// PRAGMA foreign_keys = ON agar FOREIGN KEY benar-benar ditegakkan SQLite.
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new DatabaseSync(path.join(__dirname, 'serviqo.db'));
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS User (
    id_user INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    no_hp TEXT,
    alamat TEXT,
    -- PENYESUAIAN dari LRS: LRS User tidak punya kolom username, padahal
    -- register.html meminta username. Ditambahkan agar register jalan.
    username TEXT UNIQUE,
    -- PENYESUAIAN dari LRS: kolom token reset password.
    reset_token TEXT,
    reset_token_expires INTEGER,
    -- PENYESUAIAN: id akun Google untuk login/daftar lewat Google
    -- (endpoint POST /api/auth/google). CATATAN: kolom ini belum ada di
    -- diagram ERD/LRS v2 — perlu ditambahkan ke ERD/LRS pada revisi berikut.
    google_id TEXT UNIQUE
  );

  CREATE TABLE IF NOT EXISTS Admin (
    id_admin INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    -- PENYESUAIAN dari LRS: LRS Admin tidak punya kolom email, padahal
    -- login_admin.html menerima admin@serviqo.com. Ditambahkan (ERD/LRS v2).
    email TEXT UNIQUE,
    password TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS Teknisi (
    id_teknisi INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    no_hp TEXT,
    keahlian TEXT,
    -- PENYESUAIAN dari LRS: LRS Teknisi tidak punya email/username/password,
    -- padahal login_teknisi.html meminta email/username + password.
    email TEXT UNIQUE,
    username TEXT UNIQUE,
    password TEXT
  );

  CREATE TABLE IF NOT EXISTS Konsultasi (
    id_konsultasi INTEGER PRIMARY KEY AUTOINCREMENT,
    id_user INTEGER NOT NULL,
    kanal TEXT NOT NULL CHECK(kanal IN ('WhatsApp','Instagram','Messenger','Telepon')),
    kontak TEXT,
    pesan TEXT,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL DEFAULT 'Baru',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Perangkat (
    id_perangkat INTEGER PRIMARY KEY AUTOINCREMENT,
    id_user INTEGER NOT NULL,
    jenis TEXT NOT NULL,
    merek TEXT,
    model TEXT,
    no_seri TEXT,
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Tiket_Servis (
    id_tiket INTEGER PRIMARY KEY AUTOINCREMENT,
    id_user INTEGER NOT NULL,
    id_perangkat INTEGER NOT NULL,
    id_admin INTEGER,
    id_teknisi INTEGER,
    keluhan TEXT NOT NULL,
    tgl_masuk TEXT NOT NULL DEFAULT (datetime('now')),
    tgl_selesai TEXT,
    status TEXT NOT NULL DEFAULT 'Dibuat',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_perangkat) REFERENCES Perangkat(id_perangkat) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (id_teknisi) REFERENCES Teknisi(id_teknisi) ON DELETE SET NULL ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Estimasi (
    id_estimasi INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tiket INTEGER NOT NULL,
    hasil_diagnosis TEXT,
    biaya NUMERIC NOT NULL DEFAULT 0,
    waktu_hari INTEGER,
    status_persetujuan TEXT NOT NULL DEFAULT 'Menunggu',
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Suku_Cadang (
    id_suku_cadang INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    harga NUMERIC NOT NULL DEFAULT 0,
    stok INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS Detail_Perbaikan (
    id_tiket INTEGER NOT NULL,
    id_suku_cadang INTEGER NOT NULL,
    jumlah INTEGER NOT NULL,
    subtotal NUMERIC NOT NULL DEFAULT 0,
    PRIMARY KEY (id_tiket, id_suku_cadang),
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang) ON DELETE RESTRICT ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Pengadaan (
    id_pengadaan INTEGER PRIMARY KEY AUTOINCREMENT,
    id_suku_cadang INTEGER NOT NULL,
    id_admin INTEGER,
    supplier TEXT,
    jumlah INTEGER NOT NULL,
    tanggal TEXT NOT NULL,
    FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Quality_Control (
    id_qc INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tiket INTEGER NOT NULL,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    hasil TEXT NOT NULL CHECK(hasil IN ('Lulus','Tidak Lulus')),
    catatan TEXT,
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Riwayat_Status (
    id_riwayat INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tiket INTEGER NOT NULL,
    status TEXT NOT NULL,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    keterangan TEXT,
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Notifikasi (
    id_notifikasi INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tiket INTEGER NOT NULL,
    pesan TEXT NOT NULL,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Pembayaran_Servis (
    id_bayar_servis INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tiket INTEGER NOT NULL,
    id_admin INTEGER,
    metode TEXT NOT NULL,
    jumlah NUMERIC NOT NULL,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL DEFAULT 'Menunggu Verifikasi',
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Produk (
    id_produk INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    kategori TEXT,
    harga NUMERIC NOT NULL DEFAULT 0,
    stok INTEGER NOT NULL DEFAULT 0,
    deskripsi TEXT
  );

  CREATE TABLE IF NOT EXISTS Transaksi (
    id_transaksi INTEGER PRIMARY KEY AUTOINCREMENT,
    id_user INTEGER NOT NULL,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    total NUMERIC NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Menunggu Pembayaran',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Detail_Transaksi (
    id_transaksi INTEGER NOT NULL,
    id_produk INTEGER NOT NULL,
    jumlah INTEGER NOT NULL,
    harga NUMERIC NOT NULL,
    subtotal NUMERIC NOT NULL,
    PRIMARY KEY (id_transaksi, id_produk),
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_produk) REFERENCES Produk(id_produk) ON DELETE RESTRICT ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Pembayaran_Produk (
    id_bayar_produk INTEGER PRIMARY KEY AUTOINCREMENT,
    id_transaksi INTEGER NOT NULL,
    id_admin INTEGER,
    metode TEXT NOT NULL,
    jumlah NUMERIC NOT NULL,
    bukti_bayar TEXT,
    tanggal TEXT NOT NULL DEFAULT (datetime('now')),
    status_verifikasi TEXT NOT NULL DEFAULT 'Menunggu',
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  );

  CREATE TABLE IF NOT EXISTS Pengiriman (
    id_pengiriman INTEGER PRIMARY KEY AUTOINCREMENT,
    id_transaksi INTEGER NOT NULL,
    kurir TEXT,
    no_resi TEXT,
    alamat_kirim TEXT,
    tgl_kirim TEXT,
    tgl_terima TEXT,
    status TEXT NOT NULL DEFAULT 'Dikirim',
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE
  );
`);

// ---- Migrasi ringan untuk database lama (sudah dibuat sebelum kolom email ada) ----
// CREATE TABLE IF NOT EXISTS tidak menambah kolom ke tabel yang sudah ada.
// CATATAN SQLite: ALTER TABLE ADD COLUMN tidak boleh memakai UNIQUE, jadi
// kolom ditambah tanpa UNIQUE lalu dibuatkan UNIQUE INDEX terpisah.
try {
  const cols = db.prepare('PRAGMA table_info(Admin)').all().map((c) => c.name);
  if (!cols.includes('email')) {
    db.exec('ALTER TABLE Admin ADD COLUMN email TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_email ON Admin(email)');
  }
} catch (e) {
  console.warn('Migrasi Admin.email dilewati:', e.message);
}
// Migrasi yang sama untuk kolom User.google_id (login lewat Google).
try {
  const cols = db.prepare('PRAGMA table_info(User)').all().map((c) => c.name);
  if (!cols.includes('google_id')) {
    db.exec('ALTER TABLE User ADD COLUMN google_id TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_google_id ON User(google_id)');
  }
} catch (e) {
  console.warn('Migrasi User.google_id dilewati:', e.message);
}

// ---- Seed akun demo (password di-hash bcrypt, bukan plaintext) ----
const seedAdmin = db.prepare(
  'INSERT OR IGNORE INTO Admin (nama, username, email, password) VALUES (?, ?, ?, ?)'
);
seedAdmin.run('Admin ServiQo', 'adminserviqo', 'admin@serviqo.com', bcrypt.hashSync('admin123', 10));
// Admin yang sudah ada dari database lama tetap dapat email demo:
db.prepare("UPDATE Admin SET email = 'admin@serviqo.com' WHERE username = 'adminserviqo' AND (email IS NULL OR email = '')").run();

const seedUser = db.prepare(
  'INSERT OR IGNORE INTO User (nama, email, password, no_hp, alamat, username) VALUES (?, ?, ?, ?, ?, ?)'
);
seedUser.run('Customer Demo', 'customer@serviqo.com', bcrypt.hashSync('customer123', 10), '081234567890', 'Jakarta', 'customerserviqo');

const seedTeknisi = db.prepare(
  'INSERT OR IGNORE INTO Teknisi (nama, no_hp, keahlian, email, username, password) VALUES (?, ?, ?, ?, ?, ?)'
);
seedTeknisi.run('Teknisi ServiQo', '081298765432', 'Umum', 'teknisi@serviqo.com', 'teknisiserviqo', bcrypt.hashSync('teknisi123', 10));

// ---- Seed contoh produk & suku cadang (untuk tes alur beli/perbaikan) ----
const seedProduk = db.prepare(
  'INSERT OR IGNORE INTO Produk (id_produk, nama, kategori, harga, stok, deskripsi) VALUES (?, ?, ?, ?, ?, ?)'
);
seedProduk.run(1, 'Kabel Charger USB-C 1m', 'Aksesoris', 75000, 20, 'Kabel charger USB-C fast charging 1 meter.');
seedProduk.run(2, 'Baterai Laptop 11.1V', 'Suku Cadang', 450000, 10, 'Baterai laptop pengganti, kapasitas standar.');

const seedSuku = db.prepare(
  'INSERT OR IGNORE INTO Suku_Cadang (id_suku_cadang, nama, harga, stok) VALUES (?, ?, ?, ?)'
);
seedSuku.run(1, 'Layar LCD Laptop 14 inch', 850000, 5);
seedSuku.run(2, 'Keyboard Laptop', 250000, 8);

module.exports = db;
