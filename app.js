'use strict';

/* EXTRAVA CARE — GitHub / Vercel | EC-25-FULL-REPLACE-02 */
/* Frontend kompatibel dengan Apps Script EC-25-FULL-REPLACE-02. */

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
const roleLabel = r => ({ admin: 'Administrator', nurse: 'Perawat', doctor: 'Dokter' })[r] || '—';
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
let calcRevision = 0;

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

// Semua permintaan web menuju endpoint Vercel. Secret Apps Script hanya berada di server Vercel.
async function callGs(action, args) {
  if (!Array.isArray(args)) throw Error('Parameter tidak valid.');
  const start = epoch;
  const controller = new AbortController();
  let timeout;
  try {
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
    if (controller.signal.aborted) throw Error('Respons melebihi 25 detik. Operasi server mungkin masih berjalan; periksa hasil sebelum mengulang.');
    if (currentUser && isSessionExpiredError(err)) clearSession();
    throw err;
  } finally {
    clearTimeout(timeout);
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
  setProfileMenu(false);
  closeModal();
  clearPrint();

  [
    'medicineList', 'accountList', 'activityList', 'dischargeList', 'calcResult',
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
  $('calcResult').classList.add('hidden');
  $('userAvatar').textContent = 'U';
  $('dashboardAvatar').textContent = 'U';
  $('medicineSearch').value = '';
  $('medicineStatus').value = '';
  $('activitySearch').value = '';
  $('dischargeSearch').value = '';
  $('dischargeStatus').value = '';
  $('calcMode').value = 'pump_rate';
  renderCalc();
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
function isMiloz(medicine) {
  return String(medicine.id).toUpperCase() === 'OB003' || String(medicine.name).trim().toLowerCase() === 'miloz';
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
    const miloz = isMiloz(medicine);
    const buttons = isAdmin() ? `<div class="actions">
      <button class="smallbtn secondary" data-action="edit-med" data-id="${id}">Edit</button>
      ${medicine.status !== 'Terverifikasi' && !miloz ? `<button class="smallbtn success" data-action="verify-med" data-id="${id}" ${complete ? '' : 'disabled'}>Verifikasi</button>` : ''}
      ${!miloz ? `<button class="smallbtn danger" data-action="reject-med" data-id="${id}">Tolak</button>` : ''}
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
      ${miloz ? '<p class="status-help">Miloz belum dikonfirmasi; jangan digunakan sebagai referensi klinis.</p>' : ''}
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
$('medicineForm').onsubmit = event => submitForm(event, async (data, form) => {
  if (!isAdmin() || !allowed()) return;
  if (Object.values(data).some(value => !String(value).trim())) throw Error('Lengkapi seluruh kolom obat.');
  const result = await callGs('addMedicine', [token, data]);
  form.reset();
  toast(result.message);
  await loadData();
}, 'Menyimpan...');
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
  if (!medicine || isMiloz(medicine)) return;
  if (status === 'Terverifikasi' && !medicineComplete(medicine)) {
    toast('Lengkapi informasi obat dahulu.');
    return;
  }
  showModal(status === 'Terverifikasi' ? 'Catatan pemeriksaan verifikasi' : 'Alasan penolakan obat', `<form id="verifyMedicineForm">
    <p>Obat: <b>${esc(medicine.name)}</b> (${esc(medicine.id)})</p>
    ${status === 'Terverifikasi' ? '<div class="notice">Verifikasi hanya jika Anda ditugaskan dan berwenang memeriksa informasi obat berdasarkan sumber resmi. Kelengkapan kolom saja tidak membuktikan kebenaran klinis.</div><label><input style="width:auto" type="checkbox" required> Saya telah memeriksa sumber dan memiliki kewenangan verifikasi.</label>' : ''}
    <label>Catatan pemeriksaan (minimal 5 karakter)<textarea name="note" rows="4" minlength="5" maxlength="1500" required></textarea></label>
    <div class="actions"><button type="submit" class="${status === 'Terverifikasi' ? 'success' : 'danger'}">Konfirmasi</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div>
  </form>`);
  $('cancelModalButton').onclick = closeModal;
  $('verifyMedicineForm').onsubmit = event => submitForm(event, async data => {
    const result = await callGs('verifyMedicine', [token, id, status, data.note]);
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

/* KALKULATOR — empat mode aritmetika; bukan rekomendasi klinis. */
function calculateArithmetic_(mode, values) {
  values = values || {};
  const n = key => typeof values[key] === 'number' || (typeof values[key] === 'string' && values[key].trim() !== '') ? Number(values[key]) : NaN;
  const valid = (number, max) => Number.isFinite(number) && number >= 0.00000001 && number <= max;
  let result;
  if (mode === 'pump_rate') {
    const volume = n('volumeMl'), hours = n('durationHours');
    if (!valid(volume, 1000000) || !valid(hours, 10000)) throw Error('Volume atau durasi tidak valid.');
    result = { mode, volumeMl: volume, durationHours: hours, mlPerHour: volume / hours, formula: 'Volume (mL) ÷ durasi (jam)', substitution: volume + ' ÷ ' + hours };
  } else if (mode === 'drops_per_minute') {
    const volume = n('volumeMl'), hours = n('durationHours'), factor = n('dropFactor');
    if (!valid(volume, 1000000) || !valid(hours, 10000) || !Number.isInteger(factor) || factor < 1 || factor > 200) throw Error('Volume, durasi atau faktor tetes tidak valid. Faktor tetes harus bilangan bulat sesuai label alat.');
    const exact = volume * factor / (hours * 60);
    result = { mode, volumeMl: volume, durationHours: hours, dropFactor: factor, dropsPerMinute: exact, formula: '(Volume × faktor tetes) ÷ (durasi jam × 60)', substitution: '(' + volume + ' × ' + factor + ') ÷ (' + hours + ' × 60)', lowDropRate: exact < 1 };
  } else if (mode === 'duration') {
    const volume = n('volumeMl'), rate = n('rateMlHour');
    if (!valid(volume, 1000000) || !valid(rate, 100000)) throw Error('Volume atau laju tidak valid.');
    result = { mode, volumeMl: volume, rateMlHour: rate, durationHours: volume / rate, formula: 'Volume (mL) ÷ laju (mL/jam)', substitution: volume + ' ÷ ' + rate };
  } else if (mode === 'unit_conversion') {
    const value = n('value'), from = String(values.from || ''), to = String(values.to || '');
    const factors = { mL: 1, L: 1000, mcg: 0.001, mg: 1, g: 1000 };
    const groups = [['mL', 'L'], ['mcg', 'mg', 'g']];
    if (!Number.isFinite(value) || value < 0 || value > 1e12 || !groups.some(group => group.includes(from) && group.includes(to))) throw Error('Nilai atau pasangan satuan tidak valid. Massa tidak dapat dikonversi langsung ke volume.');
    result = { mode, value, from, to, convertedValue: value * factors[from] / factors[to], formula: 'Nilai × faktor asal ÷ faktor tujuan (satuan sejenis)', substitution: value + ' × ' + factors[from] + ' ÷ ' + factors[to] };
  } else throw Error('Jenis perhitungan tidak dikenal.');
  if (Object.values(result).some(value => typeof value === 'number' && !Number.isFinite(value))) throw Error('Hasil di luar batas angka.');
  result.success = true;
  result.warning = 'Aritmetika saja, bukan rekomendasi dosis atau pengaturan alat. Verifikasi instruksi klinis dan SOP. Tampilan menggunakan angka signifikan; hasil kecil tidak dibulatkan menjadi nol.';
  return result;
}
function numberField(name, label, max, min = '0.00000001', step = 'any') {
  return `<label>${esc(label)}<input name="${name}" type="number" step="${step}" min="${min}" ${max ? 'max="' + max + '"' : ''} required></label>`;
}
function formatCalcNumber(value) {
  return Number(value).toLocaleString('id-ID', { maximumSignificantDigits: 10, useGrouping: false });
}
function showCalcResult(result, confirmed) {
  const mode = result.mode;
  const output = mode === 'pump_rate' ? `${formatCalcNumber(result.mlPerHour)} mL/jam`
    : mode === 'drops_per_minute' ? `${formatCalcNumber(result.dropsPerMinute)} tetes/menit`
      : mode === 'duration' ? `${formatCalcNumber(result.durationHours)} jam`
        : `${formatCalcNumber(result.convertedValue)} ${result.to}`;
  const low = result.lowDropRate ? '<div class="notice">Hasil kurang dari 1 tetes/menit, bukan nol. Jangan gunakan angka ini untuk mengatur alat; verifikasi metode dan instruksi klinis.</div>' : '';
  $('calcResult').innerHTML = `<b>${confirmed ? (result.auditWarning ? 'Hasil server — audit gagal dicatat' : 'Hasil server — dicatat ke audit') : 'Pratinjau aritmetika — belum dicatat'}</b><br><strong>${esc(output)}</strong><p><b>Rumus:</b> ${esc(result.formula)}<br><b>Substitusi:</b> ${esc(result.substitution)}</p>${low}<p class="inline-note">${esc(result.warning)}</p>`;
  $('calcResult').classList.remove('hidden');
}
function previewCalculation() {
  calcRevision++;
  const box = $('calcResult');
  const form = $('calcForm');
  box.classList.add('hidden');
  box.replaceChildren();
  if (!form.checkValidity()) return;
  try { showCalcResult(calculateArithmetic_($('calcMode').value, formObject(form)), false); }
  catch (err) { box.textContent = errorMessage(err); box.classList.remove('hidden'); }
}
function renderCalc() {
  const mode = $('calcMode').value;
  const volume = numberField('volumeMl', 'Total volume (mL)', 1000000);
  const hours = numberField('durationHours', 'Durasi (jam)', 10000);
  const units = '<option>mL</option><option>L</option><option>mcg</option><option>mg</option><option>g</option>';
  $('calcFields').innerHTML = mode === 'pump_rate' ? volume + hours
    : mode === 'drops_per_minute' ? volume + hours + numberField('dropFactor', 'Faktor tetes sesuai label alat (tetes/mL)', 200, '1', '1')
      : mode === 'duration' ? volume + numberField('rateMlHour', 'Laju (mL/jam)', 100000)
        : numberField('value', 'Nilai', 1e12, '0') + `<label>Dari<select name="from">${units}</select></label><label>Ke<select name="to">${units}</select></label>`;
  previewCalculation();
}
$('calcMode').onchange = renderCalc;
$('calcForm').oninput = previewCalculation;
$('calcForm').onchange = previewCalculation;
$('calcForm').onsubmit = event => submitForm(event, async data => {
  const mode = $('calcMode').value;
  const revision = calcRevision;
  const expected = calculateArithmetic_(mode, data);
  const result = await callGs('calculateInfusion', [token, mode, data]);
  if (revision !== calcRevision || $('calcMode').value !== mode) return;
  const key = ({ pump_rate: 'mlPerHour', drops_per_minute: 'dropsPerMinute', duration: 'durationHours', unit_conversion: 'convertedValue' })[mode];
  if (result?.mode !== mode || !Number.isFinite(result[key]) || Math.abs(result[key] - expected[key]) > Math.max(Number.MIN_VALUE, Math.abs(expected[key]) * 1e-12)) throw Error('Hasil server berbeda dari pratinjau. Periksa versi backend; jangan gunakan hasil.');
  showCalcResult(result, true);
}, 'Memeriksa...');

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
    admin: 'Administrator: lihat pengajuan dan setujui administrasi saat status Menunggu Admin. Untuk membuat pengajuan baru, buat atau aktifkan akun Perawat dan Dokter, lalu login sebagai Perawat.',
    nurse: 'Perawat: masukkan nama atau kode pasien, pilih unit dan dokter aktif, simpan draft, lalu buka Detail & tracking untuk mengajukan kepada dokter.',
    doctor: 'Dokter: buka pengajuan yang ditugaskan kepada Anda saat status Menunggu Dokter. Catat persetujuan atau kembalikan kepada perawat.'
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
    doctors.forEach(doctor => select.add(new Option(doctor.name + ' (' + doctor.email + ')', doctor.email)));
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
function renderDischarges() {
  $('dischargeTotal').textContent = discharges.length;
  $('dischargeOpen').textContent = discharges.filter(item => item.status !== 'Selesai').length;
  $('dischargeAction').textContent = discharges.filter(item => item.actions?.length).length;
  $('dischargeDone').textContent = discharges.filter(item => item.status === 'Selesai').length;
  const query = $('dischargeSearch').value.trim().toLowerCase();
  const status = $('dischargeStatus').value;
  const list = discharges.filter(item => (!status || item.status === status) && [item.id, item.patientIdentifier, item.patientCode, item.unit, item.status].join(' ').toLowerCase().includes(query));
  $('dischargeList').innerHTML = list.length ? list.map(item => {
    const patientIdentifier = item.patientIdentifier || item.patientCode || 'Pengajuan administrasi';
    return `<article class="medcard"><span class="badge ${statusClass(item.status)}">${esc(item.status)}</span><h3>${esc(patientIdentifier)}</h3><p><b>Unit:</b> ${esc(item.unit)}</p><p><b>ID:</b> ${esc(item.id)}</p><p><b>Diperbarui:</b> ${esc(formatDate(item.updatedAt))}</p><p>${item.actions?.length ? 'Tersedia tindakan sesuai role Anda.' : 'Menunggu tahap berikutnya atau sudah selesai.'}</p><button class="smallbtn" data-action="detail-discharge" data-id="${esc(item.id)}">Detail & tracking</button></article>`;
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
  const result = await callGs('createDischarge', [token, data]);
  dischargeRequestId = '';
  form.reset();
  toast(result.message + auditNotice(result) + ' Buka Detail & tracking untuk mengajukan ke dokter.');
  await loadDischarges();
}, 'Menyimpan draft...');
async function openDischarge(id, button) {
  await clickBusy(button, async () => {
    const discharge = await callGs('getDischarge', [token, id]);
    if (activePage !== 'discharge') return;
    renderDischargeDetail(discharge);
  }, 'Memuat...');
}
function timelineHtml(discharge) {
  return (discharge.timeline || []).map(event => `<article><b>${esc(event.status)}</b><br><small>${esc(formatDate(event.time))} • ${esc(roleLabel(event.role))} • ${esc(event.actor)}</small><p>${esc(event.note)}</p></article>`).join('');
}
function renderDischargeDetail(discharge) {
  const patientIdentifier = discharge.patientIdentifier || discharge.patientCode || '';
  const actionForm = discharge.actions?.length ? `<form id="transitionForm">
    <label>Tindakan<select name="action" required>${discharge.actions.map(action => `<option value="${esc(action.key)}">${esc(action.label)}</option>`).join('')}</select></label>
    <label>Catatan administratif (minimal 5 karakter)<textarea name="note" required minlength="5" maxlength="300" rows="3" placeholder="Catatan proses administrasi; tanpa rincian klinis."></textarea></label>
    <label style="display:flex;gap:8px;align-items:start"><input name="confirm" type="checkbox" required style="width:auto;margin-top:3px">Saya memahami persetujuan administrasi bukan izin klinis kepulangan pasien.</label>
    <button type="submit">Konfirmasi tindakan</button>
  </form>` : '';
  showModal('Detail & tracking pasien pulang', `<div class="notice notice-blue">Persetujuan administrasi bukan izin klinis kepulangan pasien.</div>
    <p><b>ID:</b> ${esc(discharge.id)}</p>
    ${patientIdentifier ? `<p><b>Nama Pasien / Kode Pasien:</b> ${esc(patientIdentifier)}</p>` : ''}
    <p><b>Unit:</b> ${esc(discharge.unit)}<br><b>Perawat:</b> ${esc(discharge.owner)}<br><b>Dokter:</b> ${esc(discharge.doctor)}</p>
    <p><span class="badge ${statusClass(discharge.status)}">${esc(discharge.status)}</span></p>
    <h3>Riwayat proses</h3><div class="timeline">${timelineHtml(discharge)}</div>
    ${actionForm}
    ${discharge.status === 'Selesai' ? '<div class="actions"><button id="printDischargeButton">Cetak / Simpan PDF</button></div>' : ''}`);
  const form = $('transitionForm');
  if (form) form.onsubmit = event => submitForm(event, async data => {
    const result = await callGs('transitionDischarge', [token, discharge.id, data.action, discharge.version, data.note]);
    closeModal();
    toast(result.message + auditNotice(result));
    await loadDischarges();
  }, 'Menyimpan tindakan...');

  const printButton = $('printDischargeButton');
  if (printButton) printButton.onclick = () => clickBusy(printButton, async () => {
    const summary = await callGs('getDischargeSummary', [token, discharge.id]);
    if (activePage !== 'discharge') return;
    const patient = summary.patientIdentifier || summary.patientCode || '';
    const print = $('printArea');
    print.innerHTML = `<h1>EXTRAVA CARE</h1><h2>Ringkasan administrasi pasien pulang</h2>
      <p><strong>${esc(summary.warning)}</strong></p>
      <p>ID: ${esc(summary.id)}<br>${patient ? 'Nama Pasien / Kode Pasien: ' + esc(patient) + '<br>' : ''}Unit: ${esc(summary.unit)}<br>Status: ${esc(summary.status)}<br>Dicetak: ${esc(formatDate(summary.generatedAt))}</p>
      <table><thead><tr><th>Waktu / petugas</th><th>Status</th><th>Catatan</th></tr></thead><tbody>${summary.timeline.map(event => `<tr><td>${esc(formatDate(event.time))}<br>${esc(roleLabel(event.role))}<br>${esc(event.actor)}</td><td>${esc(event.status)}</td><td>${esc(event.note)}</td></tr>`).join('')}</tbody></table>
      <p>Dokumen administrasi internal. Bukan surat pulang, rekam medis, atau persetujuan klinis resmi.</p>`;
    print.classList.add('ready');
    window.print();
  }, 'Menyiapkan ringkasan...');
}
window.addEventListener('afterprint', clearPrint);

// Inisialisasi awal setelah semua elemen dan handler tersedia.
renderCalc();
restoreSession();
