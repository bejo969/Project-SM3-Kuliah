// db.js — ServiQo v2, sesuai LRS/ERD (19 tabel)
// MySQL (Laragon): database `serviqo`, host localhost:3306, user root,
// password kosong (default Laragon). Semua konfigurasi lewat env
// (lihat .env.example): DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
// Database dan semua tabel dibuat otomatis saat server pertama jalan;
// kolom yang kurang ditambah secara idempotent (cek information_schema
// dulu, lalu ALTER TABLE). Tidak ada lagi SQLite / file .db.
require('dotenv').config();
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const config = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'serviqo',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  // DATETIME/DATE dikembalikan sebagai string (bukan objek Date),
  // DECIMAL sebagai number, BIGINT sebagai number — sama seperti
  // perilaku SQLite sebelumnya, jadi format respons JSON tidak berubah.
  dateStrings: true,
  decimalNumbers: true,
  supportBigNumbers: true,
  bigNumberStrings: false,
};

// Pool dibuat langsung (lazy: koneksi baru dibuat saat query pertama).
const pool = mysql.createPool(config);

// ---- Helper query (bentuk hasil disamakan dengan API SQLite lama) ----
// get(sql, params) -> satu baris atau undefined
// all(sql, params) -> array baris
// run(sql, params) -> { lastInsertRowid, changes }
async function get(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows[0];
}

async function all(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

async function run(sql, params = []) {
  const [result] = await pool.execute(sql, params);
  return { lastInsertRowid: result.insertId, changes: result.affectedRows };
}

// Transaksi pada satu koneksi khusus (pool tidak bisa dipakai langsung
// karena tiap query pool bisa memakai koneksi yang berbeda).
// Pakai: await transaction(async (tx) => { await tx.run(...); ... })
async function transaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const tx = {
      get: async (sql, params = []) => {
        const [rows] = await conn.execute(sql, params);
        return rows[0];
      },
      all: async (sql, params = []) => {
        const [rows] = await conn.execute(sql, params);
        return rows;
      },
      run: async (sql, params = []) => {
        const [result] = await conn.execute(sql, params);
        return { lastInsertRowid: result.insertId, changes: result.affectedRows };
      },
    };
    const result = await fn(tx);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* abaikan */
    }
    throw err;
  } finally {
    conn.release();
  }
}

// ---- DDL 19 tabel (sama persis dengan schema.sql, sintaks MySQL) ----
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS User (
    id_user INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    no_hp VARCHAR(20),
    alamat TEXT,
    username VARCHAR(50) UNIQUE,
    reset_token VARCHAR(255),
    reset_token_expires BIGINT,
    google_id VARCHAR(255) UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS Admin (
    id_admin INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) UNIQUE,
    password VARCHAR(255) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS Teknisi (
    id_teknisi INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    no_hp VARCHAR(20),
    keahlian VARCHAR(100),
    email VARCHAR(100) UNIQUE,
    username VARCHAR(50) UNIQUE,
    password VARCHAR(255)
  )`,
  `CREATE TABLE IF NOT EXISTS Konsultasi (
    id_konsultasi INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    kanal ENUM('WhatsApp','Instagram','Messenger','Telepon') NOT NULL,
    kontak VARCHAR(100),
    pesan TEXT,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(30) NOT NULL DEFAULT 'Baru',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Perangkat (
    id_perangkat INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    jenis VARCHAR(50) NOT NULL,
    merek VARCHAR(50),
    model VARCHAR(50),
    no_seri VARCHAR(50),
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Tiket_Servis (
    id_tiket INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    id_perangkat INT NOT NULL,
    id_admin INT NULL,
    id_teknisi INT NULL,
    keluhan TEXT NOT NULL,
    tgl_masuk DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tgl_selesai DATETIME NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'Dibuat',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_perangkat) REFERENCES Perangkat(id_perangkat) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (id_teknisi) REFERENCES Teknisi(id_teknisi) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Estimasi (
    id_estimasi INT AUTO_INCREMENT PRIMARY KEY,
    id_tiket INT NOT NULL,
    hasil_diagnosis TEXT,
    biaya DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    waktu_hari INT,
    status_persetujuan VARCHAR(20) NOT NULL DEFAULT 'Menunggu',
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Suku_Cadang (
    id_suku_cadang INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    harga DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    stok INT NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS Detail_Perbaikan (
    id_tiket INT NOT NULL,
    id_suku_cadang INT NOT NULL,
    jumlah INT NOT NULL,
    subtotal DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    PRIMARY KEY (id_tiket, id_suku_cadang),
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Pengadaan (
    id_pengadaan INT AUTO_INCREMENT PRIMARY KEY,
    id_suku_cadang INT NOT NULL,
    id_admin INT NULL,
    supplier VARCHAR(100),
    jumlah INT NOT NULL,
    tanggal DATE NOT NULL,
    FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Quality_Control (
    id_qc INT AUTO_INCREMENT PRIMARY KEY,
    id_tiket INT NOT NULL,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    hasil ENUM('Lulus','Tidak Lulus') NOT NULL,
    catatan TEXT,
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Riwayat_Status (
    id_riwayat INT AUTO_INCREMENT PRIMARY KEY,
    id_tiket INT NOT NULL,
    status VARCHAR(30) NOT NULL,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    keterangan TEXT,
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Notifikasi (
    id_notifikasi INT AUTO_INCREMENT PRIMARY KEY,
    id_tiket INT NOT NULL,
    pesan TEXT NOT NULL,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Pembayaran_Servis (
    id_bayar_servis INT AUTO_INCREMENT PRIMARY KEY,
    id_tiket INT NOT NULL,
    id_admin INT NULL,
    metode VARCHAR(30) NOT NULL,
    jumlah DECIMAL(12,2) NOT NULL,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(20) NOT NULL DEFAULT 'Menunggu Verifikasi',
    FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Produk (
    id_produk INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    kategori VARCHAR(50),
    harga DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    stok INT NOT NULL DEFAULT 0,
    deskripsi TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS Transaksi (
    id_transaksi INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    status VARCHAR(20) NOT NULL DEFAULT 'Menunggu Pembayaran',
    FOREIGN KEY (id_user) REFERENCES User(id_user) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Detail_Transaksi (
    id_transaksi INT NOT NULL,
    id_produk INT NOT NULL,
    jumlah INT NOT NULL,
    harga DECIMAL(12,2) NOT NULL,
    subtotal DECIMAL(12,2) NOT NULL,
    PRIMARY KEY (id_transaksi, id_produk),
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_produk) REFERENCES Produk(id_produk) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Pembayaran_Produk (
    id_bayar_produk INT AUTO_INCREMENT PRIMARY KEY,
    id_transaksi INT NOT NULL,
    id_admin INT NULL,
    metode VARCHAR(30) NOT NULL,
    jumlah DECIMAL(12,2) NOT NULL,
    bukti_bayar VARCHAR(255),
    tanggal DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status_verifikasi VARCHAR(20) NOT NULL DEFAULT 'Menunggu',
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (id_admin) REFERENCES Admin(id_admin) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS Pengiriman (
    id_pengiriman INT AUTO_INCREMENT PRIMARY KEY,
    id_transaksi INT NOT NULL,
    kurir VARCHAR(50),
    no_resi VARCHAR(50),
    alamat_kirim TEXT,
    tgl_kirim DATE,
    tgl_terima DATE NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'Dikirim',
    FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
];

// ---- Migrasi ringan untuk database lama ----
// MySQL tidak mendukung ADD COLUMN IF NOT EXISTS, jadi cek dulu ke
// information_schema.columns, baru ALTER TABLE kalau kolom belum ada.
// UNIQUE INDEX dibuat terpisah dengan pengecekan yang sama.
async function ensureColumn(table, column, definition, uniqueIndexName) {
  const [rows] = await pool.execute(
    'SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
    [config.database, table, column]
  );
  if (rows[0].n === 0) {
    await pool.execute(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
  }
  if (uniqueIndexName) {
    const [idx] = await pool.execute(
      'SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? AND index_name = ?',
      [config.database, table, uniqueIndexName]
    );
    if (idx[0].n === 0) {
      await pool.execute(`CREATE UNIQUE INDEX \`${uniqueIndexName}\` ON \`${table}\` (\`${column}\`)`);
    }
  }
}

// ---- Seed akun demo (password di-hash bcrypt, bukan plaintext) ----
async function seed() {
  await pool.execute(
    'INSERT IGNORE INTO Admin (nama, username, email, password) VALUES (?, ?, ?, ?)',
    ['Admin ServiQo', 'adminserviqo', 'admin@serviqo.com', bcrypt.hashSync('123', 10)]
  );
  // Admin yang sudah ada dari database lama tetap dapat email demo:
  await pool.execute(
    "UPDATE Admin SET email = 'admin@serviqo.com' WHERE username = 'adminserviqo' AND (email IS NULL OR email = '')"
  );

  await pool.execute(
    'INSERT IGNORE INTO User (nama, email, password, no_hp, alamat, username) VALUES (?, ?, ?, ?, ?, ?)',
    ['Customer', 'customer@serviqo.com', bcrypt.hashSync('123', 10), '081234567890', 'Jakarta', 'customerserviqo']
  );

  await pool.execute(
    'INSERT IGNORE INTO Teknisi (nama, no_hp, keahlian, email, username, password) VALUES (?, ?, ?, ?, ?, ?)',
    ['Teknisi ServiQo', '081298765432', 'Umum', 'teknisi@serviqo.com', 'teknisiserviqo', bcrypt.hashSync('123', 10)]
  );

  // Seed contoh produk & suku cadang (untuk tes alur beli/perbaikan).
  await pool.execute(
    'INSERT IGNORE INTO Produk (id_produk, nama, kategori, harga, stok, deskripsi) VALUES (?, ?, ?, ?, ?, ?)',
    [1, 'Kabel Charger USB-C 1m', 'Aksesoris', 75000, 20, 'Kabel charger USB-C fast charging 1 meter.']
  );
  await pool.execute(
    'INSERT IGNORE INTO Produk (id_produk, nama, kategori, harga, stok, deskripsi) VALUES (?, ?, ?, ?, ?, ?)',
    [2, 'Baterai Laptop 11.1V', 'Suku Cadang', 450000, 10, 'Baterai laptop pengganti, kapasitas standar.']
  );
  await pool.execute(
    'INSERT IGNORE INTO Suku_Cadang (id_suku_cadang, nama, harga, stok) VALUES (?, ?, ?, ?)',
    [1, 'Layar LCD Laptop 14 inch', 850000, 5]
  );
  await pool.execute(
    'INSERT IGNORE INTO Suku_Cadang (id_suku_cadang, nama, harga, stok) VALUES (?, ?, ?, ?)',
    [2, 'Keyboard Laptop', 250000, 8]
  );
}

// ---- Inisialisasi: buat database, tabel, migrasi, seed ----
// Dipanggil sekali dari server.js sebelum app.listen.
async function init() {
  // 1. Buat database kalau belum ada (koneksi tanpa nama database).
  const bootstrap = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
  });
  try {
    await bootstrap.execute(
      `CREATE DATABASE IF NOT EXISTS \`${config.database}\` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await bootstrap.end();
  }
  // 2. Buat semua tabel (berurutan supaya FOREIGN KEY tidak gagal).
  for (const sql of CREATE_TABLES) {
    await pool.execute(sql);
  }
  // 3. Migrasi kolom untuk database lama.
  await ensureColumn('Admin', 'email', 'email VARCHAR(100) UNIQUE', 'idx_admin_email');
  await ensureColumn('User', 'google_id', 'google_id VARCHAR(255) UNIQUE', 'idx_user_google_id');
  // 4. Seed akun demo + contoh produk/suku cadang.
  await seed();
}

module.exports = { pool, get, all, run, transaction, init, config };
