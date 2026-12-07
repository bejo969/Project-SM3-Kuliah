/* ServiQo — helper bersama semua halaman (jangan ubah URL API / key storage).
   Dipakai halaman dashboard & fitur: cek token, panggil API, logout, pil status. */
const API = 'http://localhost:3000';

function getToken() { return localStorage.getItem('serviqo_token'); }
function getUser() {
  try { return JSON.parse(localStorage.getItem('serviqo_user') || 'null'); }
  catch (e) { return null; }
}
function logout(loginPage) {
  localStorage.removeItem('serviqo_token');
  localStorage.removeItem('serviqo_user');
  window.location.href = loginPage;
}
function requireAuth(loginPage) {
  const token = getToken();
  if (!token) { window.location.href = loginPage; return null; }
  return token;
}
async function api(path, options) {
  const opts = options || {};
  opts.headers = Object.assign({ 'Authorization': 'Bearer ' + getToken() }, opts.headers || {});
  if (opts.body && typeof opts.body !== 'string') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(API + path, opts);
  const data = await res.json().catch(function () { return {}; });
  if (res.status === 401) { throw new Error('unauthorized'); }
  if (!res.ok) { throw new Error(data.message || ('Gagal memuat data (' + res.status + ')')); }
  return data;
}
function handleUnauthorized(loginPage) {
  localStorage.removeItem('serviqo_token');
  localStorage.removeItem('serviqo_user');
  window.location.href = loginPage;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmtRp(n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); }
function fmtDate(s) { return s ? String(s).slice(0, 10) : '-'; }
/* Pil status sesuai Figma: setiap status penting punya warna sendiri supaya
   mudah dibedakan — Diagnosis ungu, Dalam Perbaikan biru, Menunggu QC teal,
   Menunggu Suku Cadang oranye; kuning = Menunggu persetujuan, hijau =
   Selesai/Aktif/Tersedia/Lulus QC, merah = Tidak Tersedia/Tolak. */
function statusPill(status) {
  const s = String(status || '-');
  let cls = 'pill-gray';
  if (s === 'Diagnosis') cls = 'pill-purple';
  else if (s === 'Menunggu QC') cls = 'pill-teal';
  else if (['Dalam Perbaikan', 'Ditugaskan', 'Dibuat'].indexOf(s) !== -1) cls = 'pill-blue';
  else if (['Menunggu Persetujuan', 'Menunggu', 'Menunggu Pembayaran', 'Menunggu Verifikasi', 'Baru'].indexOf(s) !== -1) cls = 'pill-yellow';
  else if (['Selesai', 'Aktif', 'Tersedia', 'Lulus', 'Lulus QC', 'Disetujui', 'Terverifikasi', 'Dibayar', 'Diterima', 'Dijawab'].indexOf(s) !== -1) cls = 'pill-green';
  else if (s === 'Menunggu Suku Cadang') cls = 'pill-orange';
  else if (['Tidak Tersedia', 'Tidak Lulus', 'Ditolak', 'Dibatalkan', 'Pembayaran Ditolak'].indexOf(s) !== -1) cls = 'pill-red';
  return '<span class="pill ' + cls + '">' + esc(s) + '</span>';
}
function emptyState(icon, text) {
  return '<div class="empty"><div class="big">' + icon + '</div><div>' + esc(text) + '</div></div>';
}
/* Isi nama + peran di topbar dari /api/auth/me. Panggil setelah DOM siap. */
async function fillTopbar(loginPage, roleLabel) {
  try {
    const me = await api('/api/auth/me');
    const u = me.user;
    const nameEl = document.getElementById('topbarName');
    const roleEl = document.getElementById('topbarRole');
    const avEl = document.getElementById('topbarAvatar');
    if (nameEl) nameEl.textContent = u.nama || '-';
    if (roleEl) roleEl.textContent = roleLabel || u.role || '';
    if (avEl) avEl.textContent = String(u.nama || '?').trim().charAt(0).toUpperCase();
    return u;
  } catch (err) {
    if (err.message === 'unauthorized') handleUnauthorized(loginPage);
    throw err;
  }
}
