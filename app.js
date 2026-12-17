'use strict';

/* EXTRAVA CARE — GitHub / Vercel | EC-26-MOBILE-SIMPLE-04 */
/* Frontend kompatibel dengan Apps Script EC-26-MOBILE-SIMPLE-04. */

// Sinkronkan atribut hidden bawaan HTML dengan class .hidden yang dipakai UI lama.
const initialVisibilityNodes = Array.from(document.querySelectorAll('[hidden]'));
const visibilityGuard = new MutationObserver(records => {
  for (const record of records) {
    const el = record.target;
    el.hidden = el.classList.contains('hidden');
  }
});
initialVisibilityNodes.forEach(el => visibilityGuard.observe(el, { attributes: true, attributeFilter: ['class'] }));

const API_ENDPOINT = '/api/bridge';
const SESSION_KEY = 'icudex_token_ec2';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formObject = f => Object.fromEntries(new FormData(f).entries());
const validPassword = v => typeof v === 'string' && v.length >= 10 && v.length <= 256 && /[A-Z]/.test(v) && /[a-z]/.test(v) && /[0-9]/.test(v);
const roleLabel = r => ({ admin: 'Administrator', nurse: 'Perawat', doctor: 'Dokter', pharmacy: 'Farmasi' })[r] || '—';
const initials = n => String(n || 'U').trim().split(/\s+/).slice(0, 2).map(x => x[0] || '').join('').toUpperCase();

function storedToken() {
  try { return sessionStorage.getItem(SESSION_KEY) || ''; }
  catch (_) { return ''; }
}
function saveToken(t) {
  try {
    if (t) sessionStorage.setItem(SESSION_KEY, t);
    else sessionStorage.removeItem(SESSION_KEY);
    // Bersihkan key lama saja; token aktif tidak pernah dipindahkan ke localStorage.
    localStorage.removeItem('icudex_token');
  } catch (_) { /* Storage mungkin dibatasi browser. */ }
}

let token = storedToken();
let currentUser = null;
let medicines = [];
let activityRows = [];
let discharges = [];
let registerOtpEmail = '';
let registerOtpRole = '';
let registerOtpName = '';
let resetOtpEmail = '';
let toastTimer = null;
let epoch = 0;
let loadSeq = 0;
let activePage = '';
let authBusy = false;
let dischargeRequestId = '';
let usersSeq = 0;
let activitySeq = 0;
let dischargeSeq = 0;
let medCalcRevision = 0;

const isAdmin = () => currentUser?.role === 'admin';
const allowed = () => !!currentUser && !currentUser.mustChangePassword;

function toast(message) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message || 'Selesai';
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 6500);
}
function setBusy(el, busy, label) {
  if (typeof el === 'string') el = $(el);
  if (!el) return;
  if (!el.dataset.normalText) el.dataset.normalText = el.textContent;
  el.disabled = !!busy;
  el.textContent = busy ? (label || 'Memproses...') : el.dataset.normalText;
}
function auditNotice(r) {
  return r?.auditWarning ? '\nPerhatian: log umum gagal ditulis; hubungi pengelola.' : '';
}
function errorMessage(e) { return e?.message || String(e || 'Terjadi kesalahan.'); }
function isSessionExpiredError(e) {
  return /Sesi (?:berakhir|tidak valid)|akun tidak aktif|silakan login kembali/i.test(errorMessage(e));
}

// Satu frontend mendukung dua jalur backend:
// 1) GitHub/Vercel -> /api/bridge (secret tetap di server Vercel).
// 2) Google Apps Script HtmlService -> google.script.run.rpc(action,args).
function isAppsScriptRuntime_() {
  return typeof google !== 'undefined' && !!google.script && !!google.script.run;
}
function callAppsScript_(action, args) {
  return new Promise((resolve, reject) => {
    try {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(error => reject(new Error(error && error.message ? error.message : 'Permintaan Google Apps Script gagal.')))
        .rpc(action, args);
    } catch (error) {
      reject(error);
    }
  });
}
async function callGs(action, args) {
  if (!Array.isArray(args)) throw Error('Parameter tidak valid.');
  const start = epoch;
  let controller = null;
  let timeout;
  try {
    if (isAppsScriptRuntime_()) {
      const data = await callAppsScript_(action, args);
      if (start !== epoch) throw Error('Permintaan dibatalkan karena sesi berubah.');
      return data;
    }

    controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 25000);
    const response = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ action, args }),
      signal: controller.signal,
      redirect: 'error'
    });
    let payload;
    try { payload = await response.json(); }
    catch (_) {
      if (controller.signal.aborted) throw _;
      throw Error('Respons server bukan JSON. Periksa deployment Vercel dan Google Apps Script.');
    }
    if (start !== epoch) throw Error('Permintaan dibatalkan karena sesi berubah.');
    if (!response.ok || payload?.success !== true) throw Error(payload?.error || 'Permintaan server gagal (HTTP ' + response.status + ').');
    return payload.data;
  } catch (err) {
    if (start !== epoch) throw Error('Permintaan dibatalkan karena sesi berubah.');
    if (controller && controller.signal.aborted) throw Error('Respons melebihi 25 detik. Operasi server mungkin masih berjalan; periksa hasil sebelum mengulang.');
    if (currentUser && isSessionExpiredError(err)) clearSession();
    throw err;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
function reportError(err) {
  if (!/Permintaan dibatalkan karena sesi berubah/.test(errorMessage(err))) toast(errorMessage(err));
}
function showAuth(which) {
  ['login', 'register', 'invite', 'forgot'].forEach(name => {
    const el = $(name + 'Panel');
    if (el) el.classList.toggle('hidden', name !== which);
  });
}
function toggleOtp(id, visible) {
  const el = $(id);
  if (!el) return;
  el.classList.toggle('hidden', !visible);
  el.querySelectorAll('input').forEach(input => { input.disabled = !visible; });
}
function setProfileMenu(open) {
  const menu = $('profileDropdown');
  const button = $('profileMenuToggle');
  if (!menu || !button) return;
  menu.classList.toggle('hidden', !open);
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function showLogin() {
  setProfileMenu(false);
  $('appScreen').classList.add('hidden');
  $('loginScreen').classList.remove('hidden');
  showAuth('login');
}
function closeModal() {
  $('modalBackdrop').classList.add('hidden');
  $('modalBody').replaceChildren();
}
function clearPrint() {
  $('printArea').replaceChildren();
  $('printArea').classList.remove('ready');
}
function clearSession() {
  epoch++;
  loadSeq++;
  usersSeq++;
  activitySeq++;
  dischargeSeq++;
  token = '';
  saveToken('');
  currentUser = null;
  medicines = [];
  activityRows = [];
  discharges = [];
  activePage = '';
  dischargeRequestId = '';
  medCalcRevision++;
  setProfileMenu(false);
  closeModal();
  clearPrint();

  [
    'medicineList', 'accountList', 'activityList', 'dischargeList', 'medCalcResult',
    'userName', 'userEmail', 'userRole', 'dashboardUser', 'dashboardEmail', 'dashboardRole',
    'medicineCount', 'dischargeDoctor'
  ].forEach(id => { const el = $(id); if (el) el.replaceChildren(); });
  [
    'totalDatabase', 'totalVerified', 'totalPending', 'totalMedicines',
    'dischargeTotal', 'dischargeOpen', 'dischargeAction', 'dischargeDone'
  ].forEach(id => { const el = $(id); if (el) el.textContent = '—'; });

  document.querySelectorAll('form').forEach(form => form.reset());
  document.querySelectorAll('input[type=password], .field-wrap input').forEach(input => {
    input.value = '';
    input.type = 'password';
  });
  document.querySelectorAll('.toggle-password').forEach(button => { button.textContent = 'Lihat'; });
  document.querySelectorAll('.admin-only').forEach(el => el.classList.add('hidden'));

  registerOtpEmail = '';
  registerOtpRole = '';
  registerOtpName = '';
  resetOtpEmail = '';
  toggleOtp('registerOtpArea', false);
  toggleOtp('forgotOtpArea', false);

  $('restoreButton').classList.add('hidden');
  $('dischargeCreate').classList.add('hidden');
  $('medCalcResult').classList.add('hidden');
  $('medCalcSafetyConfirm').checked = false;
  $('medCalcMedicine').value = '';
  $('medCalcForm').classList.add('hidden');
  $('medCalcFields').replaceChildren();
  $('medCalcMedicineStatus').textContent = 'Pilih obat untuk menampilkan formulir perhitungan.';
  $('userAvatar').textContent = 'U';
  $('dashboardAvatar').textContent = 'U';
  $('medicineSearch').value = '';
  $('medicineStatus').value = '';
  $('activitySearch').value = '';
  $('dischargeSearch').value = '';
  $('dischargeStatus').value = '';
  showLogin();
}
function setIdentity() {
  if (!currentUser) return;
  const name = currentUser.name || currentUser.email || 'Pengguna';
  const email = currentUser.email || '—';
  const role = roleLabel(currentUser.role);
  const avatar = initials(name);

  $('userName').textContent = name;
  $('userEmail').textContent = email;
  $('userRole').textContent = role;
  $('userAvatar').textContent = avatar;
  $('dashboardUser').textContent = name;
  $('dashboardEmail').textContent = email;
  $('dashboardRole').textContent = role;
  $('dashboardAvatar').textContent = avatar;

  document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', !isAdmin() || !allowed()));
  $('medicineReadOnlyNotice').classList.toggle('hidden', isAdmin());
  document.querySelectorAll('.nav-button[data-page]').forEach(el => {
    el.disabled = !allowed() && el.dataset.page !== 'password';
  });
  $('forcedPasswordNotice').classList.toggle('hidden', allowed());
}
function openApp() {
  $('loginScreen').classList.add('hidden');
  $('appScreen').classList.remove('hidden');
  setIdentity();
  showPage(allowed() ? 'dashboard' : 'password');
}
async function restoreSession() {
  if (!token) { showLogin(); return; }
  const requestEpoch = epoch;
  try {
    const user = await callGs('getCurrentUser', [token]);
    if (requestEpoch !== epoch) return;
    if (!user || !user.email) throw Error('Sesi tidak valid.');
    currentUser = user;
    openApp();
  } catch (err) {
    if (requestEpoch !== epoch) return;
    if (isSessionExpiredError(err)) clearSession();
    else {
      $('restoreButton').classList.remove('hidden');
      reportError(err);
    }
  }
}
function applyAppData(data) {
  if (!data?.user) throw Error('Sesi tidak valid.');
  currentUser = data.user;
  setIdentity();
  medicines = data.medicines || [];
  $('totalDatabase').textContent = data.totalDatabase ?? medicines.length;
  $('totalVerified').textContent = data.totalVerified ?? 0;
  $('totalPending').textContent = data.totalPending ?? 0;
  $('totalMedicines').textContent = data.totalAccessible ?? medicines.length;
  renderMedicines();
  renderMedicationCalculator();
}
async function loadData() {
  const seq = ++loadSeq;
  try {
    const data = await callGs('getAppData', [token]);
    if (seq !== loadSeq) return;
    applyAppData(data);
  } catch (err) {
    if (seq === loadSeq) reportError(err);
  }
}
function showPage(page) {
  if (page === 'calculator') page = 'medicines';
  if (!currentUser) return;
  if (!allowed() && page !== 'password') {
    toast('Ganti password sementara terlebih dahulu.');
    return;
  }
  if (page === 'profile') {
    showPage('dashboard');
    const profile = $('dashboardProfileCard');
    if (profile) profile.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (['accounts', 'activity'].includes(page) && !isAdmin()) {
    toast('Akses khusus administrator.');
    return;
  }
  const target = $('page-' + page);
  if (!target) return;
  setProfileMenu(false);
  activePage = page;
  closeModal();
  clearPrint();
  document.querySelectorAll('main>.page-section').forEach(section => section.classList.toggle('hidden', section !== target));
  document.querySelectorAll('.nav-button[data-page]').forEach(nav => nav.classList.toggle('active', nav.dataset.page === page));
  if (page === 'dashboard' || page === 'medicines') loadData();
  if (page === 'accounts') loadUsers();
  if (page === 'activity') loadActivity();
  if (page === 'discharge') loadDischarges();
}
async function submitForm(event, handler, label) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type=submit]');
  if (button?.disabled) return;
  setBusy(button, true, label);
  try { await handler(formObject(form), form); }
  catch (err) { reportError(err); }
  finally { setBusy(button, false); }
}
async function clickBusy(el, handler, label) {
  if (!el || el.disabled) return;
  setBusy(el, true, label);
  try { await handler(); }
  catch (err) { reportError(err); }
  finally { setBusy(el, false); }
}
function showModal(title, html) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modalBackdrop').classList.remove('hidden');
  $('closeModalButton').focus();
}

$('closeModalButton').onclick = closeModal;
$('modalBackdrop').onclick = event => { if (event.target === $('modalBackdrop')) closeModal(); };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeModal();
    setProfileMenu(false);
  }
});
$('profileMenuToggle').onclick = () => setProfileMenu($('profileDropdown').classList.contains('hidden'));
document.addEventListener('click', event => {
  if (!event.target.closest('#profileMenuWrap')) setProfileMenu(false);
  const toggle = event.target.closest('.toggle-password');
  if (toggle) {
    const input = $(toggle.dataset.target);
    if (input) {
      input.type = input.type === 'password' ? 'text' : 'password';
      toggle.textContent = input.type === 'password' ? 'Lihat' : 'Sembunyi';
    }
    return;
  }
  const auth = event.target.closest('[data-auth]');
  if (auth) {
    if (!authBusy) showAuth(auth.dataset.auth);
    return;
  }
  const nav = event.target.closest('[data-page],[data-goto]');
  if (nav) {
    showPage(nav.dataset.page || nav.dataset.goto);
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) return;
  const { action, id, email } = actionButton.dataset;
  if (action === 'edit-med') openMedicineModal(id);
  if (action === 'verify-med') openVerifyModal(id, 'Terverifikasi');
  if (action === 'reject-med') openVerifyModal(id, 'Ditolak');
  if (action === 'activate-user') changeUserStatus(email, 'Aktif', actionButton);
  if (action === 'disable-user') changeUserStatus(email, 'Nonaktif', actionButton);
  if (action === 'reject-user') changeUserStatus(email, 'Ditolak', actionButton);
  if (action === 'reset-user') openResetUserModal(email);
  if (action === 'detail-discharge') openDischarge(id, actionButton);
});
$('restoreButton').onclick = restoreSession;

/* AUTENTIKASI, OTP, DAN PASSWORD */
$('loginForm').onsubmit = event => submitForm(event, async () => {
  if (authBusy) return;
  authBusy = true;
  try {
    const result = await callGs('loginUser', [
      $('loginEmail').value.trim().toLowerCase(),
      $('loginPassword').value
    ]);
    if (!result?.token || !result?.user) throw Error('Respons login tidak valid.');
    epoch++;
    token = result.token;
    saveToken(token);
    currentUser = result.user;
    currentUser.mustChangePassword = !!result.mustChangePassword;
    $('loginPassword').value = '';
    openApp();
    if (result.auditWarning) toast('Login berhasil, tetapi log gagal ditulis.');
  } finally { authBusy = false; }
}, 'Memeriksa akun...');

$('registerOtpButton').onclick = () => clickBusy($('registerOtpButton'), async () => {
  const form = $('registerForm');
  const data = formObject(form);
  if (!form.elements.email.reportValidity() || !form.elements.name.reportValidity()) return;
  if (!validPassword(data.password)) throw Error('Password harus 10 karakter atau lebih, huruf besar, kecil, dan angka.');
  const result = await callGs('requestRegistrationOtp', [data.email.trim().toLowerCase(), data.name.trim(), data.role]);
  registerOtpEmail = data.email.trim().toLowerCase();
  registerOtpRole = data.role;
  registerOtpName = data.name.trim();
  toggleOtp('registerOtpArea', true);
  toast(result.message);
  $('registerOtpButton').dataset.normalText = 'Kirim ulang kode verifikasi';
}, 'Mengirim OTP...');
$('registerForm').onsubmit = event => submitForm(event, async (data, form) => {
  const email = data.email.trim().toLowerCase();
  if (email !== registerOtpEmail || data.role !== registerOtpRole || data.name.trim() !== registerOtpName) throw Error('Nama, role, atau Gmail berubah. Minta OTP baru.');
  if (!validPassword(data.password) || !/^\d{6}$/.test(data.otp || '')) throw Error('Password atau OTP tidak valid.');
  const result = await callGs('verifyRegistrationOtp', [email, data.otp, data.password]);
  form.reset();
  registerOtpEmail = '';
  registerOtpRole = '';
  registerOtpName = '';
  toggleOtp('registerOtpArea', false);
  $('loginEmail').value = email;
  showAuth('login');
  toast(result.message);
}, 'Memverifikasi...');

$('inviteOtpButton').onclick = () => clickBusy($('inviteOtpButton'), async () => {
  const form = $('inviteForm');
  if (!form.elements.email.reportValidity()) return;
  const result = await callGs('requestInvitationOtp', [form.elements.email.value.trim().toLowerCase()]);
  toast(result.message);
}, 'Mengirim OTP...');
$('inviteForm').onsubmit = event => submitForm(event, async (data, form) => {
  const email = data.email.trim().toLowerCase();
  if (!/^\d{6}$/.test(data.otp || '')) throw Error('OTP harus enam digit.');
  const result = await callGs('verifyRegistrationOtp', [email, data.otp, '']);
  form.reset();
  $('loginEmail').value = email;
  showAuth('login');
  toast(result.message);
}, 'Memverifikasi...');

$('forgotOtpButton').onclick = () => clickBusy($('forgotOtpButton'), async () => {
  const form = $('forgotForm');
  if (!form.elements.email.reportValidity()) return;
  const email = form.elements.email.value.trim().toLowerCase();
  const result = await callGs('requestPasswordResetOtp', [email]);
  resetOtpEmail = email;
  toggleOtp('forgotOtpArea', true);
  toast(result.message);
  $('forgotOtpButton').dataset.normalText = 'Kirim ulang kode pemulihan';
}, 'Mengirim OTP...');
$('forgotForm').onsubmit = event => submitForm(event, async (data, form) => {
  const email = data.email.trim().toLowerCase();
  if (email !== resetOtpEmail) throw Error('Minta OTP untuk Gmail yang sedang digunakan.');
  if (data.password !== data.confirm || !validPassword(data.password) || !/^\d{6}$/.test(data.otp || '')) throw Error('OTP, password, atau konfirmasi tidak valid.');
  const result = await callGs('confirmPasswordReset', [email, data.otp, data.password]);
  form.reset();
  resetOtpEmail = '';
  toggleOtp('forgotOtpArea', false);
  $('loginEmail').value = email;
  showAuth('login');
  toast(result.message);
}, 'Menyimpan...');
$('passwordForm').onsubmit = event => submitForm(event, async data => {
  if (data.newPassword !== data.confirmPassword || !validPassword(data.newPassword)) throw Error('Password baru atau konfirmasi tidak valid.');
  const result = await callGs('changePassword', [token, data.oldPassword, data.newPassword]);
  clearSession();
  toast(result.message);
}, 'Menyimpan...');

async function logoutFromApp() {
  setProfileMenu(false);
  if (!confirm('Keluar dari Extrava Care?')) return;
  const oldToken = token;
  clearSession();
  const loggedOutEpoch = epoch;
  try {
    if (oldToken) await callGs('logoutUser', [oldToken]);
    if (epoch === loggedOutEpoch) toast('Anda telah keluar.');
  } catch (_) {
    if (epoch === loggedOutEpoch) toast('Keluar di perangkat ini. Pencabutan sesi server belum terkonfirmasi; sesi akan kedaluwarsa.');
  }
}
$('logoutButton').onclick = logoutFromApp;
$('profileLogoutButton').onclick = logoutFromApp;

/* DATABASE OBAT ICU — seluruh role membaca; hanya administrator mengelola. */
function medicineFieldIncomplete(value) {
  const text = String(value ?? '').trim();
  return !text || /^(?:[-–—]+|n\/?a|tbd|tidak (?:ada|tersedia|diketahui)|belum(?:\b.*)?|informasi(?: klinis| obat)?(?: dan referensi)? (?:perlu|belum) dilengkapi.*|identitas obat (?:wajib|belum|perlu) dikonfirmasi.*)$/i.test(text);
}
function medicineComplete(medicine) {
  if (Array.isArray(medicine.missingFields)) return medicine.missingFields.length === 0;
  return ['name', 'category', 'generic', 'description', 'concentration', 'reference'].every(key => !medicineFieldIncomplete(medicine[key]));
}
function statusClass(status) {
  return ['Terverifikasi', 'Aktif', 'Selesai', 'Disetujui Admin', 'Disetujui Dokter'].includes(status)
    ? 'green'
    : ['Ditolak', 'Nonaktif', 'Dikembalikan'].includes(status) ? 'red' : 'orange';
}
function renderMedicines() {
  const query = $('medicineSearch').value.toLowerCase().trim();
  const status = $('medicineStatus').value;
  const list = medicines.filter(medicine =>
    (!status || medicine.status === status) &&
    [medicine.name, medicine.category, medicine.generic, medicine.id].join(' ').toLowerCase().includes(query)
  );
  $('medicineCount').textContent = list.length + ' data';
  $('medicineList').innerHTML = list.length ? list.map(medicine => {
    const complete = medicineComplete(medicine);
    const id = esc(medicine.id);
    const buttons = isAdmin() ? `<div class="actions">
      <button class="smallbtn secondary" data-action="edit-med" data-id="${id}">Edit</button>
      ${medicine.status !== 'Terverifikasi' ? `<button class="smallbtn success" data-action="verify-med" data-id="${id}" ${complete ? '' : 'disabled'}>Verifikasi</button>` : ''}
      <button class="smallbtn danger" data-action="reject-med" data-id="${id}">Tolak</button>
    </div>` : '';
    return `<article class="medcard">
      <span class="badge">${esc(medicine.category || 'Tanpa kategori')}</span>
      <h3>${esc(medicine.name)}</h3>
      <small>ID: ${id}</small>
      <p>${esc(medicine.description || 'Informasi belum dilengkapi.')}</p>
      <p><b>Generik:</b> ${esc(medicine.generic || 'Belum diisi')}</p>
      <p><b>Konsentrasi:</b> ${esc(medicine.concentration || 'Belum diisi')}</p>
      <p><b>Referensi:</b> ${esc(medicine.reference || 'Belum tersedia')}</p>
      <div class="actions"><span class="badge ${statusClass(medicine.status)}">${esc(medicine.status || 'Belum ditentukan')}</span><span class="badge ${complete ? 'green' : 'orange'}">${complete ? 'Informasi lengkap' : 'Informasi belum lengkap'}</span></div>
      ${!complete ? '<p class="status-help">Belum layak dijadikan referensi klinis. Lengkapi dari sumber resmi, lalu verifikasi ulang.</p>' : ''}
      ${medicine.verificationNote ? `<p><b>Catatan:</b> ${esc(medicine.verificationNote)}</p>` : ''}
      ${buttons}
    </article>`;
  }).join('') : '<div class="empty">Obat tidak ditemukan atau belum tersedia untuk role Anda.</div>';
}
$('medicineSearch').oninput = renderMedicines;
$('medicineStatus').onchange = renderMedicines;
$('reloadDashboard').onclick = () => clickBusy($('reloadDashboard'), loadData);
$('reloadMedicines').onclick = () => clickBusy($('reloadMedicines'), loadData);
function openMedicineModal(id) {
  if (!isAdmin() || !allowed()) return;
  const medicine = medicines.find(item => String(item.id) === id);
  if (!medicine) return;
  showModal('Edit informasi obat', `<form id="medicineModalForm" class="formgrid">
    <label>Nama obat<input name="name" value="${esc(medicine.name)}" required maxlength="160"></label>
    <label>Kategori<input name="category" value="${esc(medicine.category)}" required maxlength="120"></label>
    <label>Generik<input name="generic" value="${esc(medicine.generic)}" maxlength="200"></label>
    <label>Konsentrasi<input name="concentration" value="${esc(medicine.concentration)}" maxlength="300"></label>
    <label class="full">Deskripsi<textarea name="description" rows="4" maxlength="6000">${esc(medicine.description)}</textarea></label>
    <label class="full">Referensi<input name="reference" value="${esc(medicine.reference)}" maxlength="2000"></label>
    <div class="full notice notice-blue">Mengisi kolom kosong atau mengubah data memerlukan pemeriksaan ulang. Gunakan informasi dari formularium/label produk dan rujukan yang dapat diperiksa.</div>
    <div class="actions full"><button type="submit">Simpan perubahan</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div>
  </form>`);
  $('cancelModalButton').onclick = closeModal;
  $('medicineModalForm').onsubmit = event => submitForm(event, async data => {
    const result = await callGs('updateMedicine', [token, medicine.id, data]);
    closeModal();
    toast(result.message);
    await loadData();
  }, 'Menyimpan...');
}
function openVerifyModal(id, status) {
  if (!isAdmin() || !allowed()) return;
  const medicine = medicines.find(item => String(item.id) === id);
  if (!medicine) return;
  if (status === 'Terverifikasi' && !medicineComplete(medicine)) {
    toast('Lengkapi informasi obat dahulu.');
    return;
  }
  showModal(status === 'Terverifikasi' ? 'Pemeriksaan dan verifikasi obat' : 'Alasan penolakan obat', `<form id="verifyMedicineForm">
    <p>Obat: <b>${esc(medicine.name)}</b> (${esc(medicine.id)})</p>
    ${status === 'Terverifikasi' ? `
      <div class="notice notice-blue">Verifikasi ini hanya boleh dicatat setelah dokter/apoteker yang berwenang memeriksa data terhadap label produk, formularium, dan SOP rumah sakit. Administrator mencatat hasil pemeriksaan; kelengkapan kolom saja tidak membuktikan kebenaran klinis.</div>
      <label>Nama dokter/apoteker pemeriksa<input name="reviewer" maxlength="120" required placeholder="Nama petugas klinis yang memeriksa"></label>
      <label>Referensi resmi<input name="reference" maxlength="300" required placeholder="Nama SOP, formularium, atau label produk"></label>
      <label><input style="width:auto" type="checkbox" required> Saya mencatat verifikasi berdasarkan pemeriksaan petugas klinis yang berwenang.</label>` : ''}
    <label>${status === 'Terverifikasi' ? 'Catatan pemeriksaan' : 'Alasan penolakan'}<textarea name="note" rows="4" minlength="5" maxlength="900" required></textarea></label>
    <div class="actions"><button type="submit" class="${status === 'Terverifikasi' ? 'success' : 'danger'}">Konfirmasi</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div>
  </form>`);
  $('cancelModalButton').onclick = closeModal;
  $('verifyMedicineForm').onsubmit = event => submitForm(event, async data => {
    const note = status === 'Terverifikasi'
      ? `Pemeriksa: ${String(data.reviewer || '').trim()} | Referensi: ${String(data.reference || '').trim()} | Catatan: ${String(data.note || '').trim()}`
      : data.note;
    const result = await callGs('verifyMedicine', [token, id, status, note]);
    closeModal();
    toast(result.message);
    await loadData();
  }, 'Menyimpan...');
}

/* PENGELOLAAN AKUN */
$('accountForm').onsubmit = event => submitForm(event, async (data, form) => {
  if (!isAdmin() || !allowed()) return;
  if (!validPassword(data.password)) throw Error('Password sementara belum memenuhi ketentuan.');
  const result = await callGs('createUser', [token, data]);
  form.reset();
  toast(result.message);
  await loadUsers();
}, 'Membuat akun...');
async function loadUsers() {
  if (!isAdmin() || !allowed()) return;
  const seq = ++usersSeq;
  const box = $('accountList');
  box.textContent = 'Memuat data...';
  try {
    const users = await callGs('getUsers', [token]);
    if (seq !== usersSeq) return;
    box.innerHTML = users.length ? `<table><thead><tr><th>Nama / Email</th><th>Role</th><th>Verifikasi</th><th>Status</th><th>Login terakhir</th><th>Aksi</th></tr></thead><tbody>${users.map(user => {
      const email = esc(user.email);
      const own = user.email === currentUser.email;
      return `<tr><td><b>${esc(user.name)}</b><br><small>${email}</small></td><td>${esc(roleLabel(user.role))}</td><td><span class="badge ${user.emailVerified ? 'green' : 'orange'}">${user.emailVerified ? 'Terverifikasi' : 'Belum verifikasi'}</span></td><td><span class="badge ${statusClass(user.status)}">${esc(user.status)}</span>${user.mustChangePassword ? '<br><small>Wajib ganti password</small>' : ''}</td><td>${esc(formatDate(user.lastLogin))}</td><td><div class="actions">${!own && user.emailVerified && user.status !== 'Aktif' ? `<button class="smallbtn success" data-action="activate-user" data-email="${email}">Aktifkan</button>` : ''}${!own && user.status === 'Aktif' ? `<button class="smallbtn danger" data-action="disable-user" data-email="${email}">Nonaktifkan</button>` : ''}${!own && user.status === 'Menunggu Persetujuan' ? `<button class="smallbtn danger" data-action="reject-user" data-email="${email}">Tolak</button>` : ''}${!own ? `<button class="smallbtn secondary" data-action="reset-user" data-email="${email}">Reset password</button>` : ''}</div></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty">Belum ada pengguna.</div>';
  } catch (err) {
    if (seq === usersSeq && currentUser) box.textContent = errorMessage(err);
    reportError(err);
  }
}
async function changeUserStatus(email, status, button) {
  if (!isAdmin() || !allowed() || !confirm('Ubah status akun ' + email + ' menjadi ' + status + '?')) return;
  await clickBusy(button, async () => {
    const result = await callGs('setUserStatus', [token, email, status]);
    toast(result.message);
    await loadUsers();
  });
}
function openResetUserModal(email) {
  if (!isAdmin() || !allowed()) return;
  showModal('Reset password pengguna', `<form id="resetUserForm"><p>Reset password untuk <b>${esc(email)}</b>.</p><label>Password sementara baru<input name="password" type="password" minlength="10" maxlength="256" autocomplete="new-password" required></label><p class="inline-note">Semua sesi pengguna akan dicabut. Pengguna wajib mengganti password.</p><div class="actions"><button type="submit">Reset password</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div></form>`);
  $('cancelModalButton').onclick = closeModal;
  $('resetUserForm').onsubmit = event => submitForm(event, async data => {
    if (!validPassword(data.password)) throw Error('Password belum memenuhi ketentuan.');
    const result = await callGs('resetUserPassword', [token, email, data.password]);
    closeModal();
    toast(result.message);
    await loadUsers();
  }, 'Menyimpan...');
}
$('reloadUsers').onclick = () => clickBusy($('reloadUsers'), loadUsers);

/* RIWAYAT AKTIVITAS */
function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
}
async function loadActivity() {
  if (!isAdmin() || !allowed()) return;
  const seq = ++activitySeq;
  $('activityList').textContent = 'Memuat aktivitas...';
  try {
    const rows = await callGs('getActivity', [token, { limit: 500 }]);
    if (seq !== activitySeq) return;
    activityRows = rows || [];
    renderActivity();
  } catch (err) {
    if (seq === activitySeq && currentUser) $('activityList').textContent = errorMessage(err);
    reportError(err);
  }
}
function renderActivity() {
  const query = $('activitySearch').value.toLowerCase().trim();
  const rows = activityRows.filter(item => [item.email, item.activity, item.detail].join(' ').toLowerCase().includes(query));
  $('activityList').innerHTML = rows.length ? `<table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aktivitas</th><th>Detail</th></tr></thead><tbody>${rows.map(item => `<tr><td>${esc(formatDate(item.time))}</td><td>${esc(item.email)}</td><td>${esc(item.activity)}</td><td>${esc(item.detail)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Tidak ada aktivitas yang cocok.</div>';
}
$('activitySearch').oninput = renderActivity;
$('reloadActivity').onclick = () => clickBusy($('reloadActivity'), loadActivity);

/* KALKULATOR OBAT ICU — formulir khusus per obat, aritmetika berbasis input klinis. */
/* Pemetaan 10 item katalog. OB003 kini Dobutamine; OB010 memakai kalkulasi volume campuran tanpa durasi. */
const MED_CALC_CONFIG = {
  OB001: { name: 'Nicardipine', type: 'weight_rate', label: 'Dosis berbasis berat badan (mikro/nano per kg/menit)' },
  OB002: { name: 'Norepinephrine', type: 'weight_rate', label: 'Dosis berbasis berat badan (mikro/nano per kg/menit)' },
  OB003: { name: 'Dobutamine', type: 'weight_rate', label: 'Dosis yang diminta (mcg/kg/menit) + berat badan + total sediaan + total campuran → mL/jam' },
  OB004: { name: 'Morphine', type: 'dose_rate', label: 'Dosis per jam' },
  OB005: { name: 'Amiodarone', type: 'rate_duration', label: 'Dosis per menit dan durasi' },
  OB006: { name: 'Epinephrine', type: 'weight_rate', label: 'Dosis berbasis berat badan (mikro/nano per kg/menit)' },
  OB007: { name: 'Phenytoin', type: 'total_dose_minutes', label: 'Dosis total dan waktu pemberian' },
  OB008: { name: 'Phenobarbital', type: 'total_dose_minutes', label: 'Dosis total dan waktu pemberian' },
  OB009: { name: 'Heparin', type: 'heparin_units', label: 'Unit berbasis berat badan dan durasi' },
  OB010: { name: 'Furosemide', type: 'requested_dose_mix', label: 'Dosis yang diminta + total sediaan + total campuran → volume sesuai dosis (tanpa durasi)' }
};

function positiveField_(values, key, label, max) {
  const raw = values[key];
  const value = raw === '' || raw == null ? NaN : Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > max) throw Error(label + ' harus lebih dari 0 dan tidak melebihi ' + max + '.');
  return value;
}
function safeDiluent_(finalVolume, drugVolume) {
  if (drugVolume > finalVolume + 1e-9) throw Error('Volume obat yang ditarik melebihi volume akhir. Periksa dosis, kekuatan sediaan, dan volume akhir.');
  return Math.max(0, finalVolume - drugVolume);
}
function calculateMedicationArithmetic_(medicineId, values) {
  const config = MED_CALC_CONFIG[String(medicineId)];
  if (!config) throw Error('Template perhitungan obat tidak tersedia.');
  if (config.type === 'locked') throw Error('Template kalkulator untuk obat ini belum tersedia.');
  const steps = [];
  let result = { success: true, medicineId: String(medicineId), medicineName: config.name, formulaType: config.type };
  if (config.type === 'weight_rate') {
    const doseInput = positiveField_(values, 'doseMcgKgMin', 'Dosis yang diminta', 100000000);
    const doseScale = String(values.doseScale || 'mcg');
    if (!['mcg', 'ng'].includes(doseScale)) throw Error('Pilih satuan dosis mikro atau nano.');
    if (config.name === 'Dobutamine' && doseScale !== 'mcg') throw Error('Dobutamine pada template ini menggunakan satuan mcg/kg/menit sesuai referensi customer.');
    const dose = doseScale === 'ng' ? doseInput / 1000 : doseInput;
    const weight = positiveField_(values, 'weightKg', 'Berat badan (kg)', 500);
    const ampMg = positiveField_(values, 'ampouleDrugMg', 'Total dosis ampul/vial (mg)', 1000000);
    const ampMl = positiveField_(values, 'ampouleVolumeMl', 'Sediaan ampul/vial (mL)', 10000);
    const ampCount = positiveField_(values, 'ampouleCount', 'Jumlah ampul', 1000);
    if (!Number.isInteger(ampCount)) throw Error('Jumlah ampul harus bilangan bulat.');
    const finalVolume = positiveField_(values, 'finalVolumeMl', 'Total isi campuran (mL)', 100000);
    const totalDrugMg = ampMg * ampCount;
    const drawVolume = ampMl * ampCount;
    const diluent = safeDiluent_(finalVolume, drawVolume);
    const concentration = totalDrugMg * 1000 / finalVolume;
    const hourlyNeed = dose * weight * 60;
    const rate = hourlyNeed / concentration;
    result = Object.assign(result, { totalDrugMg, drawVolumeMl: drawVolume, diluentVolumeMl: diluent, mlPerHour: rate, concentration, concentrationUnit: 'mcg/mL', dosePerHour: hourlyNeed, dosePerHourUnit: 'mcg/jam', finalVolumeMl: finalVolume });
    steps.push({ label: 'Total dosis ampul/vial', formula: 'Jumlah total obat pada ampul/vial yang digunakan', value: `${formatCalcNumber(totalDrugMg)} mg` });
    steps.push({ label: 'Sediaan ampul/vial', formula: 'Volume total larutan obat yang digunakan', value: `${formatCalcNumber(drawVolume)} mL` });
    steps.push({ label: 'Volume pengencer', formula: 'Total isi campuran − sediaan ampul/vial', value: `${formatCalcNumber(finalVolume)} − ${formatCalcNumber(drawVolume)} = ${formatCalcNumber(diluent)} mL` });
    steps.push({ label: 'Konsentrasi akhir', formula: '(Total obat (mg) × 1.000) ÷ total isi campuran (mL)', value: `(${formatCalcNumber(totalDrugMg)} × 1.000) ÷ ${formatCalcNumber(finalVolume)} = ${formatCalcNumber(concentration)} mcg/mL` });
    if (doseScale === 'ng') steps.push({ label: 'Konversi satuan dosis', formula: 'Dosis (ng/kg/menit) ÷ 1.000', value: `${formatCalcNumber(doseInput)} ÷ 1.000 = ${formatCalcNumber(dose)} mcg/kg/menit` });
    steps.push({ label: 'Kebutuhan obat per jam', formula: 'Dosis (mcg/kg/menit) × BB (kg) × 60', value: `${formatCalcNumber(dose)} × ${formatCalcNumber(weight)} × 60 = ${formatCalcNumber(hourlyNeed)} mcg/jam` });
    steps.push({ label: 'Kecepatan pompa', formula: 'Kebutuhan per jam ÷ konsentrasi akhir', value: `${formatCalcNumber(hourlyNeed)} ÷ ${formatCalcNumber(concentration)} = ${formatCalcNumber(rate)} mL/jam` });
    result.formula = 'mL/jam = (dosis × berat badan × 60) ÷ konsentrasi akhir';
  } else if (config.type === 'dose_rate') {
    const dose = positiveField_(values, 'dosePerHour', 'Dosis per jam', 1000000);
    const unit = String(values.doseUnit || '');
    if (!['mg/jam', 'mcg/jam'].includes(unit)) throw Error('Pilih satuan dosis per jam yang benar.');
    const doseMgHour = unit === 'mcg/jam' ? dose / 1000 : dose;
    const ampMg = positiveField_(values, 'ampouleDrugMg', 'Total dosis ampul/vial (mg)', 1000000);
    const ampMl = positiveField_(values, 'ampouleVolumeMl', 'Sediaan ampul/vial (mL)', 10000);
    const ampCount = positiveField_(values, 'ampouleCount', 'Jumlah ampul', 1000);
    if (!Number.isInteger(ampCount)) throw Error('Jumlah ampul harus bilangan bulat.');
    const finalVolume = positiveField_(values, 'finalVolumeMl', 'Total isi campuran (mL)', 100000);
    const totalDrugMg = ampMg * ampCount;
    const drawVolume = ampMl * ampCount;
    const diluent = safeDiluent_(finalVolume, drawVolume);
    const concentration = totalDrugMg / finalVolume;
    const rate = doseMgHour / concentration;
    result = Object.assign(result, { totalDrugMg, drawVolumeMl: drawVolume, diluentVolumeMl: diluent, mlPerHour: rate, concentration, concentrationUnit: 'mg/mL', finalVolumeMl: finalVolume });
    steps.push({ label: 'Konversi dosis', formula: unit === 'mcg/jam' ? 'Dosis (mcg/jam) ÷ 1.000' : 'Dosis sudah dalam mg/jam', value: `${formatCalcNumber(doseMgHour)} mg/jam` });
    steps.push({ label: 'Total dosis ampul/vial', formula: 'Jumlah total obat pada ampul/vial yang digunakan', value: `${formatCalcNumber(totalDrugMg)} mg` });
    steps.push({ label: 'Sediaan ampul/vial', formula: 'Volume total larutan obat yang digunakan', value: `${formatCalcNumber(drawVolume)} mL` });
    steps.push({ label: 'Volume pengencer', formula: 'Total isi campuran − sediaan ampul/vial', value: `${formatCalcNumber(finalVolume)} − ${formatCalcNumber(drawVolume)} = ${formatCalcNumber(diluent)} mL` });
    steps.push({ label: 'Konsentrasi akhir', formula: 'Total obat (mg) ÷ total isi campuran (mL)', value: `${formatCalcNumber(totalDrugMg)} ÷ ${formatCalcNumber(finalVolume)} = ${formatCalcNumber(concentration)} mg/mL` });
    steps.push({ label: 'Kecepatan pompa', formula: 'Dosis (mg/jam) ÷ konsentrasi (mg/mL)', value: `${formatCalcNumber(doseMgHour)} ÷ ${formatCalcNumber(concentration)} = ${formatCalcNumber(rate)} mL/jam` });
    result.formula = 'mL/jam = dosis (mg/jam) ÷ konsentrasi (mg/mL)';
  } else if (config.type === 'rate_duration') {
    const doseMgMin = positiveField_(values, 'doseMgMin', 'Dosis (mg/menit)', 100000);
    const duration = positiveField_(values, 'durationHours', 'Durasi (jam)', 10000);
    const ampMg = positiveField_(values, 'ampouleDrugMg', 'Total dosis ampul/vial (mg)', 1000000);
    const ampMl = positiveField_(values, 'ampouleVolumeMl', 'Sediaan ampul/vial (mL)', 10000);
    const finalVolume = positiveField_(values, 'finalVolumeMl', 'Total isi campuran (mL)', 100000);
    const totalDose = doseMgMin * 60 * duration;
    const stockConc = ampMg / ampMl;
    const draw = totalDose / stockConc;
    const diluent = safeDiluent_(finalVolume, draw);
    const rate = finalVolume / duration;
    result = Object.assign(result, { totalDoseMg: totalDose, drawVolumeMl: draw, diluentVolumeMl: diluent, mlPerHour: rate, finalVolumeMl: finalVolume });
    steps.push({ label: 'Total dosis selama infus', formula: 'Dosis (mg/menit) × 60 × durasi (jam)', value: `${formatCalcNumber(doseMgMin)} × 60 × ${formatCalcNumber(duration)} = ${formatCalcNumber(totalDose)} mg` });
    steps.push({ label: 'Konsentrasi sediaan', formula: 'Total dosis ampul/vial (mg) ÷ total volume sediaan (mL)', value: `${formatCalcNumber(ampMg)} ÷ ${formatCalcNumber(ampMl)} = ${formatCalcNumber(stockConc)} mg/mL` });
    steps.push({ label: 'Volume obat yang dibutuhkan', formula: 'Total dosis (mg) ÷ konsentrasi sediaan (mg/mL)', value: `${formatCalcNumber(totalDose)} ÷ ${formatCalcNumber(stockConc)} = ${formatCalcNumber(draw)} mL` });
    steps.push({ label: 'Volume pengencer', formula: 'Volume akhir − volume obat', value: `${formatCalcNumber(finalVolume)} − ${formatCalcNumber(draw)} = ${formatCalcNumber(diluent)} mL` });
    steps.push({ label: 'Kecepatan pompa', formula: 'Total isi campuran (mL) ÷ durasi (jam)', value: `${formatCalcNumber(finalVolume)} ÷ ${formatCalcNumber(duration)} = ${formatCalcNumber(rate)} mL/jam` });
    result.formula = 'Total dosis = dosis per menit × 60 × durasi; mL/jam = volume akhir ÷ durasi';
  } else if (config.type === 'total_dose_minutes' || config.type === 'total_dose_hours') {
    const totalDose = positiveField_(values, 'totalDoseMg', 'Dosis total (mg)', 1000000);
    const ampMg = positiveField_(values, 'ampouleDrugMg', 'Total dosis ampul/vial (mg)', 1000000);
    const ampMl = positiveField_(values, 'ampouleVolumeMl', 'Sediaan ampul/vial (mL)', 10000);
    const finalVolume = positiveField_(values, 'finalVolumeMl', 'Total isi campuran (mL)', 100000);
    const duration = config.type === 'total_dose_minutes'
      ? positiveField_(values, 'durationMinutes', 'Durasi (menit)', 100000)
      : positiveField_(values, 'durationHours', 'Durasi (jam)', 10000);
    const durationHours = config.type === 'total_dose_minutes' ? duration / 60 : duration;
    const stockConc = ampMg / ampMl;
    const draw = totalDose / stockConc;
    const diluent = safeDiluent_(finalVolume, draw);
    const rate = finalVolume / durationHours;
    result = Object.assign(result, { drawVolumeMl: draw, diluentVolumeMl: diluent, mlPerHour: rate, finalVolumeMl: finalVolume, durationHours });
    steps.push({ label: 'Konsentrasi sediaan', formula: 'Total dosis ampul/vial (mg) ÷ total volume sediaan (mL)', value: `${formatCalcNumber(ampMg)} ÷ ${formatCalcNumber(ampMl)} = ${formatCalcNumber(stockConc)} mg/mL` });
    steps.push({ label: 'Volume obat yang dibutuhkan', formula: 'Dosis total (mg) ÷ konsentrasi sediaan (mg/mL)', value: `${formatCalcNumber(totalDose)} ÷ ${formatCalcNumber(stockConc)} = ${formatCalcNumber(draw)} mL` });
    steps.push({ label: 'Volume pengencer', formula: 'Volume akhir − volume obat', value: `${formatCalcNumber(finalVolume)} − ${formatCalcNumber(draw)} = ${formatCalcNumber(diluent)} mL` });
    steps.push({ label: 'Konversi durasi', formula: config.type === 'total_dose_minutes' ? 'Durasi (menit) ÷ 60' : 'Durasi sudah dalam jam', value: `${formatCalcNumber(duration)} ${config.type === 'total_dose_minutes' ? 'menit' : 'jam'} = ${formatCalcNumber(durationHours)} jam` });
    steps.push({ label: 'Kecepatan pompa', formula: 'Total isi campuran (mL) ÷ durasi (jam)', value: `${formatCalcNumber(finalVolume)} ÷ ${formatCalcNumber(durationHours)} = ${formatCalcNumber(rate)} mL/jam` });
    result.formula = 'Volume obat = dosis total ÷ konsentrasi sediaan; mL/jam = volume akhir ÷ durasi';
  } else if (config.type === 'requested_dose_mix') {
    const requestedDose = positiveField_(values, 'requestedDoseMg', 'Dosis yang diminta (mg)', 1000000);
    const totalDrug = positiveField_(values, 'totalDrugMg', 'Total sediaan (mg)', 1000000);
    const totalMixture = positiveField_(values, 'totalMixtureMl', 'Total campuran (mL)', 100000);
    if (requestedDose > totalDrug) throw Error('Dosis yang diminta melebihi total sediaan (mg). Periksa kembali input.');
    const concentration = totalDrug / totalMixture;
    const doseVolume = requestedDose / concentration;
    if (!Number.isFinite(doseVolume) || doseVolume <= 0 || doseVolume > totalMixture + 1e-9) throw Error('Volume sesuai dosis tidak valid.');
    result = Object.assign(result, {
      requestedDoseMg: requestedDose,
      totalDrugMg: totalDrug,
      totalMixtureMl: totalMixture,
      concentration,
      concentrationUnit: 'mg/mL',
      doseVolumeMl: doseVolume,
      outputValue: doseVolume,
      outputUnit: 'mL',
      outputLabel: 'VOLUME SESUAI DOSIS YANG DIMINTA'
    });
    steps.push({ label: 'Konsentrasi campuran', formula: 'Total sediaan (mg) ÷ total campuran (mL)', value: `${formatCalcNumber(totalDrug)} ÷ ${formatCalcNumber(totalMixture)} = ${formatCalcNumber(concentration)} mg/mL` });
    steps.push({ label: 'Volume sesuai dosis yang diminta', formula: '(Dosis yang diminta (mg) ÷ total sediaan (mg)) × total campuran (mL)', value: `(${formatCalcNumber(requestedDose)} ÷ ${formatCalcNumber(totalDrug)}) × ${formatCalcNumber(totalMixture)} = ${formatCalcNumber(doseVolume)} mL` });
    result.formula = 'Volume sesuai dosis (mL) = (dosis yang diminta (mg) ÷ total sediaan (mg)) × total campuran (mL). Tidak menggunakan input durasi.';
} else if (config.type === 'heparin_units') {
    const basis = String(values.doseBasis || '');
    const duration = positiveField_(values, 'durationHours', 'Durasi (jam)', 10000);
    let totalUnits = 0, unitFormula = '', unitValue = '';
    if (basis === 'total_units') {
      totalUnits = positiveField_(values, 'totalDoseUnits', 'Total unit yang diminta', 1000000000);
      unitFormula = 'Total unit yang diminta'; unitValue = `${formatCalcNumber(totalUnits)} unit`;
    } else if (basis === 'per_kg_total' || basis === 'per_kg_hour') {
      const dose = positiveField_(values, 'doseUnitsPerKg', 'Dosis (unit/kg)', 100000000);
      const weight = positiveField_(values, 'weightKg', 'Berat badan (kg)', 500);
      totalUnits = dose * weight * (basis === 'per_kg_hour' ? duration : 1);
      unitFormula = basis === 'per_kg_hour' ? 'Dosis (unit/kg/jam) × BB (kg) × durasi (jam)' : 'Dosis total (unit/kg) × BB (kg)';
      unitValue = basis === 'per_kg_hour' ? `${formatCalcNumber(dose)} × ${formatCalcNumber(weight)} × ${formatCalcNumber(duration)} = ${formatCalcNumber(totalUnits)} unit` : `${formatCalcNumber(dose)} × ${formatCalcNumber(weight)} = ${formatCalcNumber(totalUnits)} unit`;
    } else throw Error('Pilih dasar dosis Heparin yang sesuai dengan instruksi.');
    const vialUnits = positiveField_(values, 'vialUnits', 'Kandungan heparin per vial (unit)', 1000000000);
    const vialMl = positiveField_(values, 'vialVolumeMl', 'Volume per vial (mL)', 10000);
    const finalVolume = positiveField_(values, 'finalVolumeMl', 'Total isi campuran (mL)', 100000);
    const stockConc = vialUnits / vialMl;
    const draw = totalUnits / stockConc;
    const diluent = safeDiluent_(finalVolume, draw);
    const rate = finalVolume / duration;
    result = Object.assign(result, { totalUnits, drawVolumeMl: draw, diluentVolumeMl: diluent, mlPerHour: rate, finalVolumeMl: finalVolume });
    steps.push({ label: 'Total unit yang dimasukkan', formula: unitFormula, value: unitValue });
    steps.push({ label: 'Konsentrasi sediaan', formula: 'Kandungan vial (unit) ÷ volume vial (mL)', value: `${formatCalcNumber(vialUnits)} ÷ ${formatCalcNumber(vialMl)} = ${formatCalcNumber(stockConc)} unit/mL` });
    steps.push({ label: 'Volume obat yang dibutuhkan', formula: 'Total unit ÷ konsentrasi (unit/mL)', value: `${formatCalcNumber(totalUnits)} ÷ ${formatCalcNumber(stockConc)} = ${formatCalcNumber(draw)} mL` });
    steps.push({ label: 'Volume pengencer', formula: 'Volume akhir − volume obat', value: `${formatCalcNumber(finalVolume)} − ${formatCalcNumber(draw)} = ${formatCalcNumber(diluent)} mL` });
    steps.push({ label: 'Kecepatan pompa', formula: 'Total isi campuran (mL) ÷ durasi (jam)', value: `${formatCalcNumber(finalVolume)} ÷ ${formatCalcNumber(duration)} = ${formatCalcNumber(rate)} mL/jam` });
    result.formula = 'Total unit mengikuti dasar dosis yang dipilih; mL/jam = volume akhir ÷ durasi';
  } else throw Error('Jenis perhitungan belum didukung.');
  const finalOutput = Number.isFinite(result.outputValue) ? result.outputValue : result.mlPerHour;
  if (!Number.isFinite(finalOutput) || finalOutput <= 0) throw Error('Hasil perhitungan tidak valid.');
  result.steps = steps;
  result.warning = 'Hasil aritmetika berdasarkan input. Bukan rekomendasi dosis. Pastikan rumus, satuan, sediaan, kompatibilitas pelarut, batas konsentrasi, dan pengaturan alat telah disahkan serta diperiksa tenaga kesehatan berwenang.';
  return result;
}
function formatCalcNumber(value) {
  return Number(value).toLocaleString('id-ID', { maximumSignificantDigits: 10, useGrouping: false });
}
function medicationField_(name, label, max, unit, hint) {
  return `<label class="calc-field">${esc(label)}${unit ? ` <span class="medcalc-unit">(${esc(unit)})</span>` : ''}<input name="${esc(name)}" type="number" inputmode="decimal" min="0.00000001" max="${max}" step="any" required>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
}
function medicationSelect_(name, label, options) {
  return `<label class="calc-field">${esc(label)}<select name="${esc(name)}" required><option value="">Pilih...</option>${options.map(x => `<option value="${esc(x.value)}">${esc(x.label)}</option>`).join('')}</select></label>`;
}
function medicationDoseUnitSwitch_() {
  return `<fieldset class="dose-unit-switch full"><legend>Satuan dosis input</legend>
    <label class="unit-choice"><input type="radio" name="doseScale" value="mcg" checked><span>MIKRO <b>mcg</b></span></label>
    <label class="unit-choice"><input type="radio" name="doseScale" value="ng"><span>NANO <b>ng</b></span></label>
  </fieldset>`;
}
function medicationStockFields_(unit = 'mg', name = 'obat') {
  if (unit === 'unit') {
    return medicationField_('vialUnits', 'Total unit seluruh vial', 1000000000, 'unit', `Jumlah total unit ${name} dari seluruh vial yang dipakai.`) +
      medicationField_('vialVolumeMl', 'Total volume seluruh vial', 10000, 'mL', 'Jumlah volume larutan dari seluruh vial tersebut.');
  }
  return medicationField_('ampouleDrugMg', 'Total dosis ampul/vial', 1000000, 'mg', 'Jumlah kandungan obat dari seluruh ampul/vial yang dipakai.') +
    medicationField_('ampouleVolumeMl', 'Sediaan ampul/vial', 10000, 'mL', 'Jumlah volume larutan dari seluruh ampul/vial tersebut.');
}
function medicationFinalVolumeField_() {
  return medicationField_('finalVolumeMl', 'Total isi campuran', 100000, 'mL', 'Masukkan volume akhir di syringe setelah obat dan pengencer dicampur.');
}
function renderMedicationCalculator() {
  const select = $('medCalcMedicine');
  if (!select) return;
  const previous = select.value;
  const available = medicines.filter(m => MED_CALC_CONFIG[String(m.id)]);
  select.innerHTML = '<option value="">Pilih obat ICU...</option>' + available.map(m => `<option value="${esc(m.id)}">${esc(m.name)}${m.status === 'Terverifikasi' ? '' : ' — perlu verifikasi'}</option>`).join('');
  if (available.some(m => String(m.id) === previous)) select.value = previous;
  const id = select.value;
  const config = MED_CALC_CONFIG[id];
  const form = $('medCalcForm'), fields = $('medCalcFields'), result = $('medCalcResult');
  const submitButton = $('medCalcSubmit');
  result.classList.add('hidden'); result.replaceChildren();
  $('medCalcSafetyConfirm').checked = false;
  if (!config) {
    form.classList.add('hidden'); fields.replaceChildren(); form.dataset.medicineId = '';
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Pilih obat'; }
    $('medCalcMedicineStatus').textContent = available.length ? 'Pilih obat untuk membuka formulir perhitungan cepat.' : 'Daftar obat belum berhasil dimuat. Tekan Muat Ulang.';
    return;
  }
  const med = available.find(m => String(m.id) === id);
  const dbStatus = med?.status || 'Belum diketahui';
  const verified = dbStatus === 'Terverifikasi';
  $('medCalcMedicineStatus').innerHTML = `<div class="medcalc-status-row"><b>${esc(med?.name || config.name)}</b><span class="badge ${statusClass(dbStatus)}">${esc(dbStatus)}</span></div><small>${esc(config.label)} · ${verified ? 'Tetap cocokkan dengan instruksi dan SOP.' : 'Hanya pratinjau aritmetika sampai data dan rumus disahkan.'}</small>`;
  if (submitButton) { submitButton.disabled = !verified; submitButton.textContent = verified ? 'Simpan hasil terverifikasi' : 'Menunggu verifikasi obat'; }
  if (config.type === 'locked') {
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Kalkulator belum tersedia'; }
    form.classList.add('hidden');
    fields.replaceChildren();
    $('medCalcMedicineStatus').innerHTML += '<div class="notice notice-red" style="margin-top:10px"><b>Kalkulator belum tersedia.</b> Template obat ini belum disiapkan.</div>';
    form.dataset.medicineId = id;
    return;
  }
  if (form.dataset.medicineId === id && fields.children.length) return;

  const stock = medicationStockFields_('mg', config.name);
  const finalVolume = medicationFinalVolumeField_();
  let html = '';
  if (config.type === 'weight_rate') {
    const doseField = config.name === 'Dobutamine'
      ? medicationField_('doseMcgKgMin', 'Dosis yang diminta', 100000000, 'mcg/kg/menit')
      : medicationDoseUnitSwitch_() + medicationField_('doseMcgKgMin', 'Dosis yang diminta', 100000000, 'per kg/menit');
    html = doseField +
      medicationField_('weightKg', 'Berat badan', 500, 'kg') +
      stock + finalVolume +
      '<input type="hidden" name="ampouleCount" value="1">';
  } else if (config.type === 'dose_rate') {
    html = medicationField_('dosePerHour', 'Dosis yang diminta', 1000000, 'nilai per jam') +
      medicationSelect_('doseUnit', 'Satuan dosis', [{value:'mg/jam',label:'mg/jam'},{value:'mcg/jam',label:'mcg/jam'}]) +
      stock + finalVolume +
      '<input type="hidden" name="ampouleCount" value="1">';
  } else if (config.type === 'rate_duration') {
    html = medicationField_('doseMgMin', 'Dosis yang diminta', 100000, 'mg/menit') +
      medicationField_('durationHours', 'Durasi pemberian', 10000, 'jam') +
      stock + finalVolume;
  } else if (config.type === 'total_dose_minutes') {
    html = medicationField_('totalDoseMg', 'Dosis yang diminta', 1000000, 'mg') +
      stock + finalVolume +
      medicationField_('durationMinutes', 'Durasi pemberian', 100000, 'menit');
  } else if (config.type === 'requested_dose_mix') {
    html = medicationField_('requestedDoseMg', 'Dosis yang diminta', 1000000, 'mg') +
      medicationField_('totalDrugMg', 'Total sediaan', 1000000, 'mg', 'Jumlah kandungan obat dari seluruh ampul/vial yang digunakan.') +
      medicationField_('totalMixtureMl', 'Total campuran', 100000, 'mL', 'Masukkan volume total akhir campuran setelah sediaan dicampurkan. Tidak perlu memasukkan durasi pemberian.');
  } else if (config.type === 'heparin_units') {
    html = medicationSelect_('doseBasis', 'Dasar dosis yang diminta', [
      {value:'total_units',label:'Total unit yang diminta'},
      {value:'per_kg_total',label:'Unit/kg (total)'},
      {value:'per_kg_hour',label:'Unit/kg/jam'}
    ]) +
      '<div id="heparinDoseFields" class="full medcalc-fields"></div>' +
      medicationField_('durationHours', 'Durasi infus', 10000, 'jam') +
      medicationStockFields_('unit', 'Heparin') + finalVolume;
  }
  fields.innerHTML = html;
  form.dataset.medicineId = id;
  form.classList.remove('hidden');
  form.reset();
  if (config.type === 'heparin_units') {
    const basisSelect = fields.querySelector('[name="doseBasis"]');
    if (basisSelect) basisSelect.onchange = () => { renderHeparinDoseFields_(); previewMedicationCalculation_(); };
    renderHeparinDoseFields_();
  }
  result.classList.add('hidden');
}
function renderHeparinDoseFields_() {
  const target = $('heparinDoseFields');
  const basis = $('medCalcFields').querySelector('[name="doseBasis"]')?.value || '';
  if (!target) return;
  if (basis === 'total_units') target.innerHTML = medicationField_('totalDoseUnits', 'Total unit yang diminta', 1000000000, 'unit');
  else if (basis === 'per_kg_total' || basis === 'per_kg_hour') target.innerHTML = medicationField_('doseUnitsPerKg', 'Dosis yang diminta', 100000000, basis === 'per_kg_hour' ? 'unit/kg/jam' : 'unit/kg') + medicationField_('weightKg', 'Berat badan', 500, 'kg');
  else target.replaceChildren();
}
function showMedicationResult_(result, confirmed) {
  const box = $('medCalcResult');
  const verified = result.medicineStatus === 'Terverifikasi';
  const status = confirmed
    ? (result.auditWarning ? 'Dihitung server · audit umum gagal dicatat' : 'Hasil hitung tersimpan pada audit')
    : (verified ? 'Pratinjau hitung otomatis' : 'Pratinjau saja · belum diverifikasi');
  const extra = [];
  if (Number.isFinite(result.totalDoseMg)) extra.push(['Total dosis', `${formatCalcNumber(result.totalDoseMg)} mg`]);
  if (Number.isFinite(result.requestedDoseMg)) extra.push(['Dosis yang diminta', `${formatCalcNumber(result.requestedDoseMg)} mg`]);
  if (Number.isFinite(result.totalDrugMg)) extra.push(['Total sediaan', `${formatCalcNumber(result.totalDrugMg)} mg`]);
  if (Number.isFinite(result.totalMixtureMl)) extra.push(['Total campuran', `${formatCalcNumber(result.totalMixtureMl)} mL`]);
  if (Number.isFinite(result.doseVolumeMl)) extra.push(['Volume sesuai dosis', `${formatCalcNumber(result.doseVolumeMl)} mL`]);
  if (Number.isFinite(result.totalUnits)) extra.push(['Total unit', `${formatCalcNumber(result.totalUnits)} unit`]);
  if (Number.isFinite(result.drawVolumeMl)) extra.push(['Volume obat diambil', `${formatCalcNumber(result.drawVolumeMl)} mL`]);
  if (Number.isFinite(result.diluentVolumeMl)) extra.push(['Volume pengencer', `${formatCalcNumber(result.diluentVolumeMl)} mL`]);
  if (Number.isFinite(result.concentration)) extra.push(['Konsentrasi akhir', `${formatCalcNumber(result.concentration)} ${result.concentrationUnit || ''}`]);
  const summary = extra.map(([label, value]) => `<div class="calc-summary-item"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('');
  const steps = (result.steps || []).map((step, i) => `<li><b>${i + 1}. ${esc(step.label)}</b><span>${esc(step.formula)}</span><strong>${esc(step.value)}</strong></li>`).join('');
  const dbWarning = result.medicineStatus && result.medicineStatus !== 'Terverifikasi'
    ? `<div class="notice notice-red"><b>Status obat: ${esc(result.medicineStatus)}.</b> Angka ini hanya pratinjau aritmetika. Jangan gunakan untuk menyiapkan atau memberikan obat sampai identitas, sediaan, rumus, dan SOP disahkan petugas klinis berwenang.</div>` : '';
  box.innerHTML = `${dbWarning}
    <div class="medcalc-result-head"><div><span class="medcalc-kicker">${esc(result.medicineName || 'Obat ICU')}</span><h3>${esc(status)}</h3></div><span class="medcalc-check" aria-hidden="true">✓</span></div>
    <div class="medcalc-output"><span>${esc(result.outputLabel || 'KECEPATAN SYRINGE PUMP')}</span><strong>${esc(formatCalcNumber(Number.isFinite(result.outputValue) ? result.outputValue : result.mlPerHour))} <small>${esc(result.outputUnit || 'mL/jam')}</small></strong></div>
    ${summary ? `<div class="calc-summary-grid">${summary}</div>` : ''}
    <details class="calc-details"><summary>Lihat rumus dan rincian perhitungan</summary><p><b>Rumus utama:</b> ${esc(result.formula || '')}</p><ol class="medcalc-steps">${steps}</ol></details>
    <div class="notice notice-blue calc-safety">${esc(result.warning || 'Hasil hanya perhitungan aritmetika. Cocokkan dengan instruksi, label sediaan, dan SOP rumah sakit.')}</div>`;
  box.classList.remove('hidden');
}
function previewMedicationCalculation_() {
  medCalcRevision++;
  const box = $('medCalcResult'), form = $('medCalcForm');
  box.classList.add('hidden'); box.replaceChildren();
  if (!form || form.classList.contains('hidden') || !form.checkValidity()) return;
  try {
    const id = $('medCalcMedicine').value;
    const medicine = medicines.find(item => String(item.id) === String(id));
    const preview = calculateMedicationArithmetic_(id, formObject(form));
    preview.medicineName = medicine?.name || preview.medicineName;
    preview.medicineStatus = medicine?.status || 'Perlu Verifikasi';
    showMedicationResult_(preview, false);
  } catch (err) { box.textContent = errorMessage(err); box.classList.remove('hidden'); }
}
$('medCalcMedicine').onchange = () => { medCalcRevision++; renderMedicationCalculator(); };
$('medCalcForm').oninput = previewMedicationCalculation_;
$('medCalcForm').onchange = previewMedicationCalculation_;
$('medCalcReset').onclick = () => { $('medCalcForm').reset(); $('medCalcSafetyConfirm').checked = false; $('medCalcResult').classList.add('hidden'); $('medCalcResult').replaceChildren(); };
$('medCalcForm').onsubmit = event => submitForm(event, async data => {
  if (!allowed()) throw Error('Sesi pengguna tidak aktif.');
  if (!$('medCalcSafetyConfirm').checked) throw Error('Konfirmasi bahwa dosis yang diminta, satuan, sediaan, dan volume campuran telah diperiksa.');
  const id = $('medCalcMedicine').value;
  const medicine = medicines.find(item => String(item.id) === String(id));
  if (!medicine || medicine.status !== 'Terverifikasi') throw Error('Obat masih Perlu Verifikasi. Hasil hanya pratinjau dan belum dapat disimpan atau digunakan untuk pelayanan.');
  const revision = medCalcRevision;
  const expected = calculateMedicationArithmetic_(id, data);
  const result = await callGs('calculateMedication', [token, id, data]);
  if (revision !== medCalcRevision || $('medCalcMedicine').value !== id) return;
  const expectedValue = Number.isFinite(expected.outputValue) ? expected.outputValue : expected.mlPerHour;
  const serverValue = Number.isFinite(result?.outputValue) ? result.outputValue : result?.mlPerHour;
  if (result?.medicineId !== id || !Number.isFinite(serverValue) || Math.abs(serverValue - expectedValue) > Math.max(Number.MIN_VALUE, Math.abs(expectedValue) * 1e-12)) throw Error('Hasil server berbeda dari pratinjau. Jangan gunakan hasil; periksa versi frontend/backend.');
  showMedicationResult_(result, true);
}, 'Memeriksa perhitungan...');

/* PASIEN PULANG — akses berdasarkan role dan penugasan. */
function requestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}
async function loadDischarges() {
  if (!allowed()) return;
  const seq = ++dischargeSeq;
  const box = $('dischargeList');
  box.textContent = 'Memuat pengajuan...';
  $('dischargeCreate').classList.add('hidden');
  $('dischargeGuide').textContent = ({
    admin: 'Administrator: periksa kelengkapan administrasi. Nama/kode pasien dapat dilihat untuk pencocokan internal; keputusan klinis tetap oleh DPJP.',
    nurse: 'Perawat: masukkan nama atau kode pasien, pilih nama DPJP, ajukan, lalu berikan edukasi pulang setelah tahap Farmasi selesai.',
    doctor: 'DPJP: konfirmasi pasien boleh pulang sesuai penilaian klinis, atau kembalikan pengajuan kepada perawat.',
    pharmacy: 'Farmasi: selesaikan resep dan konfirmasi obat telah diserahkan/diambil.'
  })[currentUser.role] || 'Gunakan modul sesuai kewenangan akun.';
  try {
    const rows = await callGs('listDischarges', [token]);
    if (seq !== dischargeSeq) return;
    discharges = rows || [];
    renderDischarges();
  } catch (err) {
    if (seq === dischargeSeq && currentUser) {
      discharges = [];
      ['dischargeTotal', 'dischargeOpen', 'dischargeAction', 'dischargeDone'].forEach(id => { $(id).textContent = '—'; });
      box.textContent = errorMessage(err);
    }
    reportError(err);
    return;
  }
  if (currentUser?.role !== 'nurse') return;
  try {
    const doctors = await callGs('getDischargeDoctors', [token]);
    if (seq !== dischargeSeq) return;
    const select = $('dischargeDoctor');
    const previous = select.value;
    select.replaceChildren(new Option('Pilih dokter aktif', ''));
    doctors.forEach(doctor => select.add(new Option(doctor.name, doctor.email)));
    if (doctors.some(doctor => doctor.email === previous)) select.value = previous;
    $('dischargeCreate').classList.remove('hidden');
    $('doctorAvailability').textContent = doctors.length
      ? 'Dokter aktif tersedia. Pilih dokter yang ditugaskan untuk pengajuan ini.'
      : 'Belum ada dokter aktif yang sudah verifikasi Gmail dan mengganti password sementara. Hubungi administrator.';
    $('saveDischargeButton').disabled = !doctors.length;
  } catch (err) {
    if (seq === dischargeSeq) {
      $('dischargeCreate').classList.add('hidden');
      $('doctorAvailability').textContent = errorMessage(err);
    }
    reportError(err);
  }
}
const DISCHARGE_STEP_LABELS = [
  'Boleh pulang dari DPJP',
  'Resep selesai di Farmasi',
  'Administrasi selesai',
  'Boleh ambil obat di Farmasi',
  'Penjelasan pulang Perawat'
];
function dischargeProgress_(item) {
  if (Array.isArray(item.progress) && item.progress.length === 5) return item.progress.map(Boolean);
  const status = item.status;
  if (status === 'Selesai') return [true, true, true, true, true];
  return [
    ['Disetujui Dokter','Menunggu Farmasi Resep','Menunggu Admin','Disetujui Admin','Menunggu Farmasi Pengambilan','Menunggu Edukasi Perawat'].includes(status),
    ['Menunggu Admin','Disetujui Admin','Menunggu Farmasi Pengambilan','Menunggu Edukasi Perawat'].includes(status),
    ['Disetujui Admin','Menunggu Farmasi Pengambilan','Menunggu Edukasi Perawat'].includes(status),
    status === 'Menunggu Edukasi Perawat',
    false
  ];
}
function dischargeStatusLabel_(status) {
  return ({
    Draft:'Belum diajukan',
    'Menunggu Dokter':'Menunggu DPJP',
    'Disetujui Dokter':'DPJP menyetujui',
    'Menunggu Farmasi Resep':'Menunggu resep Farmasi',
    'Menunggu Admin':'Menunggu administrasi',
    'Disetujui Admin':'Administrasi selesai',
    'Menunggu Farmasi Pengambilan':'Menunggu pengambilan obat',
    'Menunggu Edukasi Perawat':'Menunggu edukasi perawat',
    Dikembalikan:'Perlu perbaikan',
    Selesai:'Selesai'
  })[status] || status || 'Dalam proses';
}
function dischargeProgressHtml_(progress, compact = false) {
  const done = progress || [false,false,false,false,false];
  const activeIndex = done.findIndex(v => !v);
  if (compact) {
    return `<div class="discharge-progress-compact" aria-label="Progres ${done.filter(Boolean).length} dari 5 tahap">${done.map((v,i)=>`<span class="${v?'done':i===activeIndex?'current':''}" title="${esc(DISCHARGE_STEP_LABELS[i])}">${v?'✓':i+1}</span>`).join('')}</div>`;
  }
  return `<ol class="discharge-steps">${DISCHARGE_STEP_LABELS.map((label,i)=>`<li class="${done[i]?'done':i===activeIndex?'current':''}"><span class="step-mark">${done[i]?'✓':i+1}</span><span class="step-copy"><b>${esc(label)}</b><small>${done[i]?'Selesai':i===activeIndex?'Tahap saat ini':'Menunggu tahap sebelumnya'}</small></span></li>`).join('')}</ol>`;
}
function renderDischarges() {
  $('dischargeTotal').textContent = discharges.length;
  $('dischargeOpen').textContent = discharges.filter(item => item.status !== 'Selesai').length;
  $('dischargeAction').textContent = discharges.filter(item => item.actions?.length).length;
  $('dischargeDone').textContent = discharges.filter(item => item.status === 'Selesai').length;
  const query = $('dischargeSearch').value.trim().toLowerCase();
  const filter = $('dischargeStatus').value;
  const list = discharges.filter(item => {
    const searchable = [item.id, item.patientIdentifier, item.patientCode, item.unit, item.doctorName, dischargeStatusLabel_(item.status)].join(' ').toLowerCase();
    if (query && !searchable.includes(query)) return false;
    if (filter === 'action' && !item.actions?.length) return false;
    if (filter === 'progress' && (item.status === 'Selesai' || item.actions?.length)) return false;
    if (filter === 'done' && item.status !== 'Selesai') return false;
    return true;
  });
  $('dischargeList').innerHTML = list.length ? list.map(item => {
    const patientIdentifier = item.patientIdentifier || item.patientCode || 'Pengajuan pasien pulang';
    const progress = dischargeProgress_(item);
    const returned = item.status === 'Dikembalikan';
    return `<article class="discharge-card">
      <div class="discharge-card-top"><span class="badge ${statusClass(item.status)}">${esc(dischargeStatusLabel_(item.status))}</span><small>${esc(item.unit || 'Unit')}</small></div>
      <h3>${esc(patientIdentifier)}</h3>
      <p class="discharge-id">DPJP: ${esc(item.doctorName || 'Belum ditentukan')} · ID: ${esc(item.id)}</p>
      ${dischargeProgressHtml_(progress, true)}
      ${returned ? '<p class="discharge-returned">Pengajuan perlu diperbaiki oleh Perawat.</p>' : ''}
      <div class="discharge-card-bottom"><small>Diperbarui ${esc(formatDate(item.updatedAt))}</small><button class="smallbtn" data-action="detail-discharge" data-id="${esc(item.id)}">Lihat progres</button></div>
    </article>`;
  }).join('') : '<div class="empty">Belum ada pengajuan yang cocok.</div>';
}
$('dischargeSearch').oninput = renderDischarges;
$('dischargeStatus').onchange = renderDischarges;
$('reloadDischarges').onclick = () => clickBusy($('reloadDischarges'), loadDischarges);
$('resetDischargeDraft').onclick = async () => {
  if (dischargeRequestId && !confirm('Jika permintaan sebelumnya timeout, periksa daftar pengajuan sebelum membuat draft baru. Reset formulir?')) return;
  dischargeRequestId = '';
  $('dischargeForm').reset();
  await loadDischarges();
};
$('dischargeForm').onsubmit = event => submitForm(event, async (data, form) => {
  if (currentUser?.role !== 'nurse' || !allowed()) return;
  const patientIdentifier = String(data.patientIdentifier || '').trim().replace(/\s+/g, ' ');
  if (!patientIdentifier || patientIdentifier.length > 100) throw Error('Masukkan nama pasien atau kode pasien (maksimal 100 karakter).');
  data.patientIdentifier = patientIdentifier;
  if (!dischargeRequestId) dischargeRequestId = requestId();
  data.requestId = dischargeRequestId;
  const created = await callGs('createDischarge', [token, data]);
  dischargeRequestId = '';
  form.reset();
  let message = created.message || 'Pengajuan tersimpan.';
  try {
    const detail = await callGs('getDischarge', [token, created.id]);
    if (detail.actions?.some(action => action.key === 'submit')) {
      const submitted = await callGs('transitionDischarge', [token, created.id, 'submit', detail.version, 'Pengajuan diteruskan kepada DPJP.']);
      message = submitted.message || 'Pengajuan berhasil diteruskan kepada DPJP.';
    }
  } catch (submitError) {
    message += ' Draft tersimpan, tetapi belum berhasil diajukan otomatis. Buka progres untuk melanjutkan.';
  }
  toast(message + auditNotice(created));
  await loadDischarges();
}, 'Mengajukan ke DPJP...');
async function openDischarge(id, button) {
  await clickBusy(button, async () => {
    const discharge = await callGs('getDischarge', [token, id]);
    if (activePage !== 'discharge') return;
    renderDischargeDetail(discharge);
  }, 'Memuat...');
}
function timelineHtml(discharge) {
  return (discharge.timeline || []).map(event => `<article><b>${esc(dischargeStatusLabel_(event.status))}</b><br><small>${esc(formatDate(event.time))} • ${esc(roleLabel(event.role))}</small><p>${esc(event.note)}</p></article>`).join('');
}
function dischargeActionCopy_(key) {
  return ({
    submit: ['Ajukan ke DPJP', 'Pengajuan akan diteruskan kepada DPJP.'],
    doctorApprove: ['DPJP menyatakan boleh pulang', 'Pastikan keputusan pulang telah dibuat oleh DPJP berdasarkan penilaian klinis.'],
    doctorReturn: ['Kembalikan ke Perawat', 'Pengajuan akan dikembalikan kepada Perawat untuk diperbaiki.'],
    nurseReady: ['Teruskan ke Farmasi', 'Pengajuan akan diteruskan ke Farmasi untuk penyelesaian resep.'],
    pharmacyRxComplete: ['Resep selesai di Farmasi', 'Konfirmasi bahwa proses resep telah selesai di Farmasi.'],
    pharmacyReturn: ['Kembalikan ke Perawat', 'Pengajuan akan dikembalikan kepada Perawat untuk diperbaiki.'],
    adminApprove: ['Administrasi selesai', 'Konfirmasi bahwa pemeriksaan administrasi telah selesai. Ini bukan izin klinis kepulangan.'],
    adminReturn: ['Kembalikan untuk perbaikan', 'Pengajuan akan dikembalikan untuk perbaikan administrasi.'],
    pharmacyDispense: ['Obat sudah diambil', 'Konfirmasi obat telah diserahkan/diambil di Farmasi.'],
    finalize: ['Edukasi pulang selesai', 'Konfirmasi bahwa Perawat telah memberikan penjelasan pulang.'],
    finalizeLegacy: ['Selesaikan proses', 'Konfirmasi proses administrasi pasien pulang telah selesai.']
  })[key] || ['Konfirmasi tahap', 'Pastikan tahap ini telah selesai.'];
}
function dischargeActionNote_(key) {
  return ({
    submit:'Pengajuan diteruskan kepada DPJP.',
    doctorApprove:'DPJP menyatakan pasien boleh pulang sesuai penilaian klinis.',
    nurseReady:'Pengajuan diteruskan ke Farmasi.',
    pharmacyRxComplete:'Penyelesaian resep telah dikonfirmasi oleh Farmasi.',
    adminApprove:'Pemeriksaan administrasi telah selesai; bukan izin klinis kepulangan.',
    pharmacyDispense:'Obat telah diserahkan/diambil di Farmasi.',
    finalize:'Perawat telah memberikan penjelasan pulang kepada pasien/keluarga.',
    finalizeLegacy:'Proses pasien pulang telah difinalisasi oleh Perawat.'
  })[key] || '';
}
function renderDischargeDetail(discharge) {
  const patientIdentifier = discharge.patientIdentifier || discharge.patientCode || '';
  const progress = dischargeProgress_(discharge);
  const actions = discharge.actions || [];
  const actionButtons = actions.map(action => {
    const copy = dischargeActionCopy_(action.key);
    const isReturn = /Return/.test(action.key);
    return `<button type="button" class="${isReturn?'secondary':'success'} discharge-action-button" data-discharge-action="${esc(action.key)}">${esc(copy[0])}</button>`;
  }).join('');
  const returnNotice = discharge.status === 'Dikembalikan'
    ? '<div class="notice notice-red">Pengajuan dikembalikan. Perawat dapat memperbaiki dan mengajukan kembali.</div>' : '';
  showModal('Progres Pasien Pulang', `
    ${returnNotice}
    <div class="discharge-detail-header"><div><span class="muted">Nama / kode pasien</span><h3>${esc(patientIdentifier || 'Pengajuan pasien pulang')}</h3></div><span class="badge ${statusClass(discharge.status)}">${esc(dischargeStatusLabel_(discharge.status))}</span></div>
    <div class="discharge-meta"><span><small>Unit</small><b>${esc(discharge.unit)}</b></span><span><small>DPJP</small><b>${esc(discharge.doctorName || 'Tidak tersedia')}</b></span><span><small>ID proses</small><b>${esc(discharge.id)}</b></span></div>
    <h4 class="section-mini-title">Lima tahap pasien pulang</h4>
    ${dischargeProgressHtml_(progress, false)}
    ${actions.length ? `<div class="discharge-action-panel"><h4>Tindakan Anda</h4><p class="muted">Pilih satu tindakan setelah tahap terkait benar-benar selesai.</p><div class="actions discharge-actions">${actionButtons}</div></div>` : '<div class="notice notice-blue">Belum ada tindakan untuk akun Anda. Proses sedang menunggu petugas pada tahap berikutnya.</div>'}
    <details class="discharge-history"><summary>Lihat riwayat proses</summary><div class="timeline">${timelineHtml(discharge)}</div></details>
    ${discharge.status === 'Selesai' ? '<div class="actions"><button id="printDischargeButton" type="button">Cetak ringkasan / PDF</button></div>' : ''}
    <p class="status-help">Persetujuan administrasi bukan izin klinis kepulangan. Keputusan pulang tetap oleh DPJP.</p>`);
  $('modalBody').querySelectorAll('[data-discharge-action]').forEach(button => {
    button.onclick = () => clickBusy(button, async () => {
      const key = button.dataset.dischargeAction;
      const copy = dischargeActionCopy_(key);
      if (!confirm(copy[1])) return;
      let note = dischargeActionNote_(key);
      if (/Return/.test(key)) {
        note = String(prompt('Tuliskan alasan pengembalian (minimal 5 karakter).') || '').trim();
        if (note.length < 5) throw Error('Alasan pengembalian minimal 5 karakter.');
        if (note.length > 300) throw Error('Alasan maksimal 300 karakter.');
      }
      const result = await callGs('transitionDischarge', [token, discharge.id, key, discharge.version, note || 'Tahap dikonfirmasi sesuai alur pasien pulang.']);
      closeModal();
      toast(result.message + auditNotice(result));
      await loadDischarges();
    }, 'Memproses...');
  });

  const printButton = $('printDischargeButton');
  if (printButton) printButton.onclick = () => clickBusy(printButton, async () => {
    const summary = await callGs('getDischargeSummary', [token, discharge.id]);
    if (activePage !== 'discharge') return;
    const patient = summary.patientIdentifier || summary.patientCode || '';
    const print = $('printArea');
    print.innerHTML = `<h1>EXTRAVA CARE</h1><h2>Ringkasan administrasi pasien pulang</h2>
      <p><strong>${esc(summary.warning)}</strong></p>
      <p>ID: ${esc(summary.id)}<br>${patient ? 'Nama Pasien / Kode Pasien: ' + esc(patient) + '<br>' : ''}Unit: ${esc(summary.unit)}<br>DPJP: ${esc(summary.doctorName || '—')}<br>Status: ${esc(dischargeStatusLabel_(summary.status))}<br>Dicetak: ${esc(formatDate(summary.generatedAt))}</p>
      <table><thead><tr><th>Waktu / petugas</th><th>Status</th><th>Catatan</th></tr></thead><tbody>${summary.timeline.map(event => `<tr><td>${esc(formatDate(event.time))}<br>${esc(roleLabel(event.role))}</td><td>${esc(dischargeStatusLabel_(event.status))}</td><td>${esc(event.note)}</td></tr>`).join('')}</tbody></table>
      <p>Dokumen administrasi internal. Bukan surat pulang, rekam medis, atau persetujuan klinis resmi.</p>`;
    print.classList.add('ready');
    window.print();
  }, 'Menyiapkan ringkasan...');
}
window.addEventListener('afterprint', clearPrint);

// Inisialisasi awal setelah semua elemen dan handler tersedia.
restoreSession();
