-- ============================================================================
-- schema.sql — Database ServiQo (Project SM3 Kuliah)
-- Sumber: Peoject_LRS.pdf / Peoject_ERD.pdf — 19 tabel, nama tabel dan kolom
-- mengikuti LRS persis. File ini untuk MySQL / XAMPP (phpMyAdmin -> Import).
--
-- CARA PAKAI (XAMPP):
--   1. Jalankan Apache + MySQL di XAMPP.
--   2. Buka phpMyAdmin -> tab Import -> pilih file schema.sql -> Go.
--   3. Atau lewat terminal:  mysql -u root < schema.sql
--
-- CATATAN PENTING TENTANG PASSWORD SEED:
--   Kolom password di bawah ini diisi HASH BCRYPT PLACEHOLDER, BUKAN password
--   asli dan BUKAN hash yang valid. Placeholder ini HARUS diganti dengan hash
--   bcrypt asli sebelum dipakai login, contoh cara membuatnya (di Node):
--     node -e "console.log(require('bcryptjs').hashSync('admin123', 10))"
--   Backend Node di folder ini (db.js) SUDAH membuat hash bcrypt asli secara
--   otomatis saat pertama jalan, jadi untuk pemakaian dengan backend Node
--   kamu TIDAK perlu import seed password dari file ini — jalankan saja
--   `npm run dev` dan akun demo langsung bisa login.
--   Akun demo: Admin adminserviqo/admin123, User customer@serviqo.com /
--   customerserviqo/customer123, Teknisi teknisi@serviqo.com /
--   teknisiserviqo/teknisi123.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS serviqo
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;
USE serviqo;

-- ----------------------------------------------------------------------------
-- 1. User (pelanggan / customer)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS User (
  id_user   INT AUTO_INCREMENT PRIMARY KEY,
  nama      VARCHAR(100) NOT NULL,
  email     VARCHAR(100) NOT NULL UNIQUE,
  password  VARCHAR(255) NOT NULL,
  no_hp     VARCHAR(20),
  alamat    TEXT,
  -- PENYESUAIAN dari LRS: LRS User tidak punya kolom username, padahal
  -- register.html meminta username. Kolom ini ditambahkan agar register
  -- dan login (email ATAU username) bisa jalan.
  username  VARCHAR(50) UNIQUE,
  -- PENYESUAIAN dari LRS: kolom untuk token reset password (dipakai
  -- endpoint POST /api/auth/forgot-password dan /api/auth/reset-password).
  reset_token         VARCHAR(255),
  reset_token_expires BIGINT,
  -- PENYESUAIAN: id akun Google untuk login/daftar lewat Google
  -- (endpoint POST /api/auth/google). CATATAN: kolom ini belum ada di
  -- diagram ERD/LRS v2 — perlu ditambahkan ke ERD/LRS pada revisi berikut.
  google_id           VARCHAR(255) UNIQUE
);

-- ----------------------------------------------------------------------------
-- 2. Admin
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Admin (
  id_admin INT AUTO_INCREMENT PRIMARY KEY,
  nama     VARCHAR(100) NOT NULL,
  username VARCHAR(50) NOT NULL UNIQUE,
  email    VARCHAR(100) UNIQUE,
  password VARCHAR(255) NOT NULL
);

-- ----------------------------------------------------------------------------
-- 3. Teknisi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Teknisi (
  id_teknisi INT AUTO_INCREMENT PRIMARY KEY,
  nama       VARCHAR(100) NOT NULL,
  no_hp      VARCHAR(20),
  keahlian   VARCHAR(100),
  -- PENYESUAIAN dari LRS: LRS Teknisi tidak punya email/username/password,
  -- padahal login_teknisi.html meminta email/username + password.
  -- Kolom ini ditambahkan agar login teknisi bisa jalan.
  email      VARCHAR(100) UNIQUE,
  username   VARCHAR(50) UNIQUE,
  password   VARCHAR(255)
);

-- ----------------------------------------------------------------------------
-- 4. Konsultasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Konsultasi (
  id_konsultasi INT AUTO_INCREMENT PRIMARY KEY,
  id_user       INT NOT NULL,
  kanal         ENUM('WhatsApp','Instagram','Messenger','Telepon') NOT NULL,
  kontak        VARCHAR(100),
  pesan         TEXT,
  tanggal       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status        VARCHAR(30) NOT NULL DEFAULT 'Baru',
  FOREIGN KEY (id_user) REFERENCES User(id_user)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 5. Perangkat
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Perangkat (
  id_perangkat INT AUTO_INCREMENT PRIMARY KEY,
  id_user      INT NOT NULL,
  jenis        VARCHAR(50) NOT NULL,
  merek        VARCHAR(50),
  model        VARCHAR(50),
  no_seri      VARCHAR(50),
  FOREIGN KEY (id_user) REFERENCES User(id_user)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 6. Tiket_Servis
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Tiket_Servis (
  id_tiket    INT AUTO_INCREMENT PRIMARY KEY,
  id_user     INT NOT NULL,
  id_perangkat INT NOT NULL,
  id_admin    INT NULL,
  id_teknisi  INT NULL,
  keluhan     TEXT NOT NULL,
  tgl_masuk   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tgl_selesai DATETIME NULL,
  status      VARCHAR(30) NOT NULL DEFAULT 'Dibuat',
  FOREIGN KEY (id_user) REFERENCES User(id_user)
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (id_perangkat) REFERENCES Perangkat(id_perangkat)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (id_admin) REFERENCES Admin(id_admin)
    ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY (id_teknisi) REFERENCES Teknisi(id_teknisi)
    ON DELETE SET NULL ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 7. Estimasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Estimasi (
  id_estimasi        INT AUTO_INCREMENT PRIMARY KEY,
  id_tiket           INT NOT NULL,
  hasil_diagnosis    TEXT,
  biaya              DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  waktu_hari         INT,
  status_persetujuan VARCHAR(20) NOT NULL DEFAULT 'Menunggu',
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 8. Suku_Cadang
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Suku_Cadang (
  id_suku_cadang INT AUTO_INCREMENT PRIMARY KEY,
  nama           VARCHAR(100) NOT NULL,
  harga          DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  stok           INT NOT NULL DEFAULT 0
);

-- ----------------------------------------------------------------------------
-- 9. Detail_Perbaikan (composite PK)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Detail_Perbaikan (
  id_tiket       INT NOT NULL,
  id_suku_cadang INT NOT NULL,
  jumlah         INT NOT NULL,
  subtotal       DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id_tiket, id_suku_cadang),
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 10. Pengadaan
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Pengadaan (
  id_pengadaan   INT AUTO_INCREMENT PRIMARY KEY,
  id_suku_cadang INT NOT NULL,
  id_admin       INT NULL,
  supplier       VARCHAR(100),
  jumlah         INT NOT NULL,
  tanggal        DATE NOT NULL,
  FOREIGN KEY (id_suku_cadang) REFERENCES Suku_Cadang(id_suku_cadang)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (id_admin) REFERENCES Admin(id_admin)
    ON DELETE SET NULL ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 11. Quality_Control
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Quality_Control (
  id_qc    INT AUTO_INCREMENT PRIMARY KEY,
  id_tiket INT NOT NULL,
  tanggal  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  hasil    ENUM('Lulus','Tidak Lulus') NOT NULL,
  catatan  TEXT,
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 12. Riwayat_Status
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Riwayat_Status (
  id_riwayat INT AUTO_INCREMENT PRIMARY KEY,
  id_tiket   INT NOT NULL,
  status     VARCHAR(30) NOT NULL,
  tanggal    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  keterangan TEXT,
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 13. Notifikasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Notifikasi (
  id_notifikasi INT AUTO_INCREMENT PRIMARY KEY,
  id_tiket      INT NOT NULL,
  pesan         TEXT NOT NULL,
  tanggal       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 14. Pembayaran_Servis
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Pembayaran_Servis (
  id_bayar_servis INT AUTO_INCREMENT PRIMARY KEY,
  id_tiket        INT NOT NULL,
  id_admin        INT NULL,
  metode          VARCHAR(30) NOT NULL,
  jumlah          DECIMAL(12,2) NOT NULL,
  tanggal         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status          VARCHAR(20) NOT NULL DEFAULT 'Menunggu Verifikasi',
  FOREIGN KEY (id_tiket) REFERENCES Tiket_Servis(id_tiket)
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (id_admin) REFERENCES Admin(id_admin)
    ON DELETE SET NULL ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 15. Produk
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Produk (
  id_produk INT AUTO_INCREMENT PRIMARY KEY,
  nama      VARCHAR(100) NOT NULL,
  kategori  VARCHAR(50),
  harga     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  stok      INT NOT NULL DEFAULT 0,
  deskripsi TEXT
);

-- ----------------------------------------------------------------------------
-- 16. Transaksi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Transaksi (
  id_transaksi INT AUTO_INCREMENT PRIMARY KEY,
  id_user      INT NOT NULL,
  tanggal      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  total        DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  status       VARCHAR(20) NOT NULL DEFAULT 'Menunggu Pembayaran',
  FOREIGN KEY (id_user) REFERENCES User(id_user)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 17. Detail_Transaksi (composite PK)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Detail_Transaksi (
  id_transaksi INT NOT NULL,
  id_produk    INT NOT NULL,
  jumlah       INT NOT NULL,
  harga        DECIMAL(12,2) NOT NULL,
  subtotal     DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (id_transaksi, id_produk),
  FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi)
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (id_produk) REFERENCES Produk(id_produk)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 18. Pembayaran_Produk
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Pembayaran_Produk (
  id_bayar_produk INT AUTO_INCREMENT PRIMARY KEY,
  id_transaksi    INT NOT NULL,
  id_admin        INT NULL,
  metode          VARCHAR(30) NOT NULL,
  jumlah          DECIMAL(12,2) NOT NULL,
  bukti_bayar     VARCHAR(255),
  tanggal         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status_verifikasi VARCHAR(20) NOT NULL DEFAULT 'Menunggu',
  FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi)
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (id_admin) REFERENCES Admin(id_admin)
    ON DELETE SET NULL ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 19. Pengiriman
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Pengiriman (
  id_pengiriman INT AUTO_INCREMENT PRIMARY KEY,
  id_transaksi  INT NOT NULL,
  kurir         VARCHAR(50),
  no_resi       VARCHAR(50),
  alamat_kirim  TEXT,
  tgl_kirim     DATE,
  tgl_terima    DATE NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'Dikirim',
  FOREIGN KEY (id_transaksi) REFERENCES Transaksi(id_transaksi)
    ON DELETE CASCADE ON UPDATE CASCADE
);

-- ============================================================================
-- SEED DATA
-- Password di bawah ini adalah HASH BCRYPT PLACEHOLDER — BUKAN hash valid dan
-- BUKAN password plaintext. Jangan pakai seed ini untuk login sebelum hash
-- diganti dengan hash bcrypt asli. Backend Node (db.js) membuat hash asli
-- otomatis, jadi cara paling mudah: jalankan backend, jangan andalkan seed
-- di file ini untuk login.
--   Admin   : username 'adminserviqo'   / password 'admin123'
--   User    : email 'customer@serviqo.com', username 'customerserviqo' / 'customer123'
--   Teknisi : email 'teknisi@serviqo.com', username 'teknisiserviqo' / 'teknisi123'
-- ============================================================================
INSERT INTO Admin (id_admin, nama, username, email, password) VALUES
  (1, 'Admin ServiQo', 'adminserviqo', 'admin@serviqo.com', '$2b$10$PLACEHOLDERGANTIDENGANHASHBCRYPTASLIADMIN1234567890')
ON DUPLICATE KEY UPDATE nama = VALUES(nama), email = VALUES(email);

INSERT INTO User (id_user, nama, email, password, no_hp, alamat, username) VALUES
  (1, 'Customer Demo', 'customer@serviqo.com', '$2b$10$PLACEHOLDERGANTIDENGANHASHBCRYPTASLICUSTOMER123456', '081234567890', 'Jakarta', 'customerserviqo')
ON DUPLICATE KEY UPDATE nama = VALUES(nama);

INSERT INTO Teknisi (id_teknisi, nama, no_hp, keahlian, email, username, password) VALUES
  (1, 'Teknisi ServiQo', '081298765432', 'Umum', 'teknisi@serviqo.com', 'teknisiserviqo', '$2b$10$PLACEHOLDERGANTIDENGANHASHBCRYPTASLITEKNISI123456')
ON DUPLICATE KEY UPDATE nama = VALUES(nama);

-- Produk contoh (dipakai untuk tes alur beli produk)
INSERT INTO Produk (id_produk, nama, kategori, harga, stok, deskripsi) VALUES
  (1, 'Kabel Charger USB-C 1m', 'Aksesoris', 75000.00, 20, 'Kabel charger USB-C fast charging 1 meter.'),
  (2, 'Baterai Laptop 11.1V', 'Suku Cadang', 450000.00, 10, 'Baterai laptop pengganti, kapasitas standar.')
ON DUPLICATE KEY UPDATE nama = VALUES(nama);

-- Suku cadang contoh (dipakai untuk tes detail perbaikan)
INSERT INTO Suku_Cadang (id_suku_cadang, nama, harga, stok) VALUES
  (1, 'Layar LCD Laptop 14 inch', 850000.00, 5),
  (2, 'Keyboard Laptop', 250000.00, 8)
ON DUPLICATE KEY UPDATE nama = VALUES(nama);
