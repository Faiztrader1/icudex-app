'use strict';
// Native hidden fallback: maintain the existing class-based UI visibility.
const initialVisibilityNodes = Array.from(document.querySelectorAll('[hidden]'));
const visibilityGuard = new MutationObserver(records => {
  for (const record of records) {
    const el = record.target;
    el.hidden = el.classList.contains('hidden');
  }
});
initialVisibilityNodes.forEach(el => visibilityGuard.observe(el,{attributes:true,attributeFilter:['class']}));

const API_ENDPOINT='/api/bridge';
const SESSION_KEY='icudex_token_ec2';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formObject=f=>Object.fromEntries(new FormData(f).entries());
const validPassword=v=>typeof v==='string'&&v.length>=10&&v.length<=256&&/[A-Z]/.test(v)&&/[a-z]/.test(v)&&/[0-9]/.test(v);
const roleLabel=r=>({admin:'Administrator',nurse:'Perawat',doctor:'Dokter'})[r]||'—';
const initials=n=>String(n||'U').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase();
function storedToken(){try{return sessionStorage.getItem(SESSION_KEY)||'';}catch(e){return '';}}
function saveToken(t){try{if(t)sessionStorage.setItem(SESSION_KEY,t);else sessionStorage.removeItem(SESSION_KEY);localStorage.removeItem('icudex_token');}catch(e){}}
let token=storedToken(),currentUser=null,medicines=[],activityRows=[],discharges=[],registerOtpEmail='',registerOtpRole='',registerOtpName='',resetOtpEmail='',toastTimer=null;
let epoch=0,loadSeq=0,activePage='',authBusy=false,dischargeRequestId='';
const isAdmin=()=>currentUser?.role==='admin';
const allowed=()=>!!currentUser&&!currentUser.mustChangePassword;
function toast(message){const el=$('toast');el.textContent=message||'Selesai';el.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display='none',6500);}
function setBusy(el,busy,label){if(typeof el==='string')el=$(el);if(!el)return;if(!el.dataset.normalText)el.dataset.normalText=el.textContent;el.disabled=busy;el.textContent=busy?(label||'Memproses...'):el.dataset.normalText;}
function auditNotice(r){return r?.auditWarning?'\nPerhatian: log umum gagal ditulis; hubungi pengelola.':'';}
function errorMessage(e){return e?.message||String(e||'Terjadi kesalahan.');}
// Vercel only: the GAS secret and URL never enter this browser bundle.
async function callGs(action,args){
  if(!Array.isArray(args))throw Error('Parameter tidak valid.');
  const start=epoch,controller=new AbortController();
  let timeout;
  try{
    timeout=setTimeout(()=>controller.abort(),25000);
    const r=await fetch(API_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify({action,args}),signal:controller.signal,redirect:'error'});
    let x;try{x=await r.json();}catch(e){if(controller.signal.aborted)throw e;throw Error('Respons server bukan JSON. Periksa deployment Vercel dan GAS.');}
    if(start!==epoch)throw Error('Permintaan dibatalkan karena sesi berubah.');
    if(!r.ok||x?.success!==true)throw Error(x?.error||'Permintaan server gagal (HTTP '+r.status+').');
    return x.data;
  }catch(e){
    if(start!==epoch)throw Error('Permintaan dibatalkan karena sesi berubah.');
    if(controller.signal.aborted)throw Error('Respons melebihi 25 detik. Operasi server mungkin masih berjalan; periksa hasil sebelum mengulang.');
    if(currentUser&&/Sesi berakhir|Sesi tidak valid|Silakan login kembali/i.test(errorMessage(e)))clearSession();
    throw e;
  }finally{clearTimeout(timeout);}
}
function reportError(e){if(!/Permintaan dibatalkan karena sesi berubah/.test(errorMessage(e)))toast(errorMessage(e));}
function showAuth(which){['login','register','invite','forgot'].forEach(n=>$(n+'Panel').classList.toggle('hidden',n!==which));}
function toggleOtp(id,visible){const el=$(id);el.classList.toggle('hidden',!visible);el.querySelectorAll('input').forEach(i=>i.disabled=!visible);}
function showLogin(){$('appScreen').classList.add('hidden');$('loginScreen').classList.remove('hidden');showAuth('login');}
function closeModal(){$('modalBackdrop').classList.add('hidden');$('modalBody').replaceChildren();}
function clearPrint(){$('printArea').replaceChildren();$('printArea').classList.remove('ready');}
function clearSession(){
  epoch++;loadSeq++;token='';saveToken('');currentUser=null;medicines=[];activityRows=[];discharges=[];activePage='';dischargeRequestId='';
  closeModal();clearPrint();
  ['medicineList','accountList','activityList','dischargeList','calcResult','userName','userRole','dashboardUser','dashboardRole','medicineCount','dischargeDoctor'].forEach(id=>$(id).replaceChildren());
  ['totalDatabase','totalVerified','totalPending','totalMedicines','dischargeTotal','dischargeOpen','dischargeAction','dischargeDone'].forEach(id=>$(id).textContent='—');
  document.querySelectorAll('form').forEach(f=>f.reset());
  document.querySelectorAll('input[type=password],.field-wrap input').forEach(i=>{i.value='';i.type='password';});
  document.querySelectorAll('.toggle-password').forEach(b=>b.textContent='Lihat');
  document.querySelectorAll('.admin-only').forEach(el=>el.classList.add('hidden'));
  registerOtpEmail='';registerOtpRole='';registerOtpName='';resetOtpEmail='';toggleOtp('registerOtpArea',false);toggleOtp('forgotOtpArea',false);
  $('restoreButton').classList.add('hidden');$('dischargeCreate').classList.add('hidden');$('calcResult').classList.add('hidden');$('userAvatar').textContent='U';
  $('medicineSearch').value='';$('medicineStatus').value='';$('activitySearch').value='';$('dischargeSearch').value='';$('dischargeStatus').value='';
  $('calcMode').value='pump_rate';renderCalc();
  showLogin();
}
function setIdentity(){
  $('userName').textContent=currentUser.name||currentUser.email;$('userRole').textContent=roleLabel(currentUser.role);$('userAvatar').textContent=initials(currentUser.name||currentUser.email);
  $('dashboardUser').textContent=currentUser.name||currentUser.email;$('dashboardRole').textContent=roleLabel(currentUser.role);
  document.querySelectorAll('.admin-only').forEach(el=>el.classList.toggle('hidden',!isAdmin()||!allowed()));
  document.querySelectorAll('.nav-button[data-page]').forEach(el=>{el.disabled=!allowed()&&el.dataset.page!=='password';});
  $('forcedPasswordNotice').classList.toggle('hidden',allowed());
}
function openApp(){
  $('loginScreen').classList.add('hidden');$('appScreen').classList.remove('hidden');setIdentity();
  showPage(allowed()?'dashboard':'password');
}
async function restoreSession(){
  if(!token){showLogin();return;}
  const e=epoch;
  try{const u=await callGs('getCurrentUser',[token]);if(e!==epoch)return;if(!u||!u.email)throw Error('Sesi tidak valid.');currentUser=u;openApp();}
  catch(err){if(e!==epoch)return;if(/Sesi berakhir|Sesi tidak valid|akun tidak aktif/i.test(errorMessage(err)))clearSession();else{$('restoreButton').classList.remove('hidden');reportError(err);}}
}
function applyAppData(d){
  if(!d?.user)throw Error('Sesi tidak valid.');currentUser=d.user;setIdentity();medicines=d.medicines||[];
  $('totalDatabase').textContent=d.totalDatabase??medicines.length;$('totalVerified').textContent=d.totalVerified??0;$('totalPending').textContent=d.totalPending??0;$('totalMedicines').textContent=d.totalAccessible??medicines.length;
  renderMedicines();
}
async function loadData(){
  const seq=++loadSeq;
  try{const d=await callGs('getAppData',[token]);if(seq!==loadSeq)return;applyAppData(d);}
  catch(err){if(seq===loadSeq)reportError(err);}
}
function showPage(page){
  if(!currentUser)return;
  if(!allowed()&&page!=='password'){toast('Ganti password sementara terlebih dahulu.');return;}
  if(['accounts','activity'].includes(page)&&!isAdmin()){toast('Akses khusus administrator.');return;}
  const target=$('page-'+page);if(!target)return;
  activePage=page;closeModal();clearPrint();
  document.querySelectorAll('main>.page-section').forEach(s=>s.classList.toggle('hidden',s!==target));
  document.querySelectorAll('.nav-button[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page===page));
  if(page==='dashboard'||page==='medicines')loadData();if(page==='accounts')loadUsers();if(page==='activity')loadActivity();if(page==='discharge')loadDischarges();
}
async function submitForm(e,handler,label){e.preventDefault();const f=e.currentTarget,b=f.querySelector('button[type=submit]');if(b.disabled)return;setBusy(b,true,label);try{await handler(formObject(f),f);}catch(err){reportError(err);}finally{setBusy(b,false);}}
async function clickBusy(el,handler,label){if(el.disabled)return;setBusy(el,true,label);try{await handler();}catch(err){reportError(err);}finally{setBusy(el,false);}}
function showModal(title,html){$('modalTitle').textContent=title;$('modalBody').innerHTML=html;$('modalBackdrop').classList.remove('hidden');$('closeModalButton').focus();}
$('closeModalButton').onclick=closeModal;
$('modalBackdrop').onclick=e=>{if(e.target===$('modalBackdrop'))closeModal();};
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal();});
document.addEventListener('click',e=>{
  const toggle=e.target.closest('.toggle-password');if(toggle){const i=$(toggle.dataset.target);if(i){i.type=i.type==='password'?'text':'password';toggle.textContent=i.type==='password'?'Lihat':'Sembunyi';}return;}
  const auth=e.target.closest('[data-auth]');if(auth){if(!authBusy)showAuth(auth.dataset.auth);return;}
  const nav=e.target.closest('[data-page],[data-goto]');if(nav){showPage(nav.dataset.page||nav.dataset.goto);return;}
  const a=e.target.closest('[data-action]');if(!a)return;const {action,id,email}=a.dataset;
  if(action==='edit-med')openMedicineModal(id);if(action==='verify-med')openVerifyModal(id,'Terverifikasi');if(action==='reject-med')openVerifyModal(id,'Ditolak');
  if(action==='activate-user')changeUserStatus(email,'Aktif',a);if(action==='disable-user')changeUserStatus(email,'Nonaktif',a);if(action==='reject-user')changeUserStatus(email,'Ditolak',a);if(action==='reset-user')openResetUserModal(email);
  if(action==='detail-discharge')openDischarge(id,a);
});
$('restoreButton').onclick=restoreSession;
$('loginForm').onsubmit=e=>submitForm(e,async()=>{
  if(authBusy)return;authBusy=true;try{
    const r=await callGs('loginUser',[$('loginEmail').value.trim().toLowerCase(),$('loginPassword').value]);
    if(!r?.token||!r?.user)throw Error('Respons login tidak valid.');epoch++;token=r.token;saveToken(token);currentUser=r.user;currentUser.mustChangePassword=!!r.mustChangePassword;$('loginPassword').value='';openApp();if(r.auditWarning)toast('Login berhasil, tetapi log gagal ditulis.');
  }finally{authBusy=false;}
},'Memeriksa akun...');
$('registerOtpButton').onclick=()=>clickBusy($('registerOtpButton'),async()=>{
  const f=$('registerForm'),d=formObject(f);if(!f.elements.email.reportValidity()||!f.elements.name.reportValidity())return;
  if(!validPassword(d.password))throw Error('Password harus 10 karakter atau lebih, huruf besar, kecil, angka.');
  const r=await callGs('requestRegistrationOtp',[d.email.trim().toLowerCase(),d.name.trim(),d.role]);registerOtpEmail=d.email.trim().toLowerCase();registerOtpRole=d.role;registerOtpName=d.name.trim();toggleOtp('registerOtpArea',true);toast(r.message);$('registerOtpButton').dataset.normalText='Kirim ulang kode verifikasi';
},'Mengirim OTP...');
$('registerForm').onsubmit=e=>submitForm(e,async(d,f)=>{
  const email=d.email.trim().toLowerCase();if(email!==registerOtpEmail||d.role!==registerOtpRole||d.name.trim()!==registerOtpName)throw Error('Nama, role, atau Gmail berubah. Minta OTP baru.');
  if(!validPassword(d.password)||!/^\d{6}$/.test(d.otp||''))throw Error('Password atau OTP tidak valid.');
  const r=await callGs('verifyRegistrationOtp',[email,d.otp,d.password]);f.reset();registerOtpEmail='';toggleOtp('registerOtpArea',false);$('loginEmail').value=email;showAuth('login');toast(r.message);
},'Memverifikasi...');
$('inviteOtpButton').onclick=()=>clickBusy($('inviteOtpButton'),async()=>{const f=$('inviteForm');if(!f.elements.email.reportValidity())return;const r=await callGs('requestInvitationOtp',[f.elements.email.value.trim().toLowerCase()]);toast(r.message);},'Mengirim OTP...');
$('inviteForm').onsubmit=e=>submitForm(e,async(d,f)=>{const email=d.email.trim().toLowerCase();if(!/^\d{6}$/.test(d.otp))throw Error('OTP harus enam digit.');const r=await callGs('verifyRegistrationOtp',[email,d.otp,'']);f.reset();$('loginEmail').value=email;showAuth('login');toast(r.message);},'Memverifikasi...');
$('forgotOtpButton').onclick=()=>clickBusy($('forgotOtpButton'),async()=>{const f=$('forgotForm');if(!f.elements.email.reportValidity())return;const email=f.elements.email.value.trim().toLowerCase(),r=await callGs('requestPasswordResetOtp',[email]);resetOtpEmail=email;toggleOtp('forgotOtpArea',true);toast(r.message);$('forgotOtpButton').dataset.normalText='Kirim ulang kode pemulihan';},'Mengirim OTP...');
$('forgotForm').onsubmit=e=>submitForm(e,async(d,f)=>{
  const email=d.email.trim().toLowerCase();if(email!==resetOtpEmail)throw Error('Minta OTP untuk Gmail yang sedang digunakan.');if(d.password!==d.confirm||!validPassword(d.password)||!/^\d{6}$/.test(d.otp||''))throw Error('OTP, password, atau konfirmasi tidak valid.');
  const r=await callGs('confirmPasswordReset',[email,d.otp,d.password]);f.reset();resetOtpEmail='';toggleOtp('forgotOtpArea',false);$('loginEmail').value=email;showAuth('login');toast(r.message);
},'Menyimpan...');
$('passwordForm').onsubmit=e=>submitForm(e,async d=>{
  if(d.newPassword!==d.confirmPassword||!validPassword(d.newPassword))throw Error('Password baru atau konfirmasi tidak valid.');
  const r=await callGs('changePassword',[token,d.oldPassword,d.newPassword]);clearSession();toast(r.message);
},'Menyimpan...');
$('logoutButton').onclick=async()=>{
  if(!confirm('Keluar dari Extrava Care?'))return;
  const old=token;clearSession();const loggedOutEpoch=epoch;
  try{if(old)await callGs('logoutUser',[old]);if(epoch===loggedOutEpoch)toast('Anda telah keluar.');}catch(err){if(epoch===loggedOutEpoch)toast('Keluar di perangkat ini. Pencabutan sesi server belum terkonfirmasi; sesi akan kedaluwarsa.');}
};

/* OBAT ICU */
function medicineComplete(m){return Array.isArray(m.missingFields)?m.missingFields.length===0:['name','category','generic','description','concentration','reference'].every(k=>String(m[k]||'').trim());}
function isMiloz(m){return String(m.id).toUpperCase()==='OB003'||String(m.name).trim().toLowerCase()==='miloz';}
function statusClass(s){return ['Terverifikasi','Aktif','Selesai','Disetujui Admin','Disetujui Dokter'].includes(s)?'green':['Ditolak','Nonaktif','Dikembalikan'].includes(s)?'red':'orange';}
function renderMedicines(){
  const q=$('medicineSearch').value.toLowerCase().trim(),status=$('medicineStatus').value,list=medicines.filter(m=>(!status||m.status===status)&&[m.name,m.category,m.generic,m.id].join(' ').toLowerCase().includes(q));
  $('medicineCount').textContent=list.length+' data';
  $('medicineList').innerHTML=list.length?list.map(m=>{
    const complete=medicineComplete(m),id=esc(m.id),miloz=isMiloz(m);
    const buttons=isAdmin()?`<div class="actions"><button class="smallbtn secondary" data-action="edit-med" data-id="${id}">Edit</button>${m.status!=='Terverifikasi'&&!miloz?`<button class="smallbtn success" data-action="verify-med" data-id="${id}" ${complete?'':'disabled'}>Verifikasi</button>`:''}${!miloz?`<button class="smallbtn danger" data-action="reject-med" data-id="${id}">Tolak</button>`:''}</div>`:'';
    return `<article class="medcard"><span class="badge">${esc(m.category||'Tanpa kategori')}</span><h3>${esc(m.name)}</h3><small>ID: ${id}</small><p>${esc(m.description||'Informasi belum dilengkapi.')}</p><p><b>Generik:</b> ${esc(m.generic||'Belum diisi')}</p><p><b>Konsentrasi:</b> ${esc(m.concentration||'Belum diisi')}</p><p><b>Referensi:</b> ${esc(m.reference||'Belum tersedia')}</p><div class="actions"><span class="badge ${statusClass(m.status)}">${esc(m.status||'Belum ditentukan')}</span><span class="badge ${complete?'green':'orange'}">${complete?'Informasi lengkap':'Informasi belum lengkap'}</span></div>${miloz?'<p class="status-help">Miloz belum dikonfirmasi; jangan digunakan sebagai referensi klinis.</p>':''}${!complete?'<p class="status-help">Belum layak dijadikan referensi klinis. Lengkapi dari sumber resmi, lalu verifikasi ulang.</p>':''}${m.verificationNote?`<p><b>Catatan:</b> ${esc(m.verificationNote)}</p>`:''}${buttons}</article>`;
  }).join(''):'<div class="empty">Obat tidak ditemukan atau belum tersedia untuk role Anda.</div>';
}
$('medicineSearch').oninput=renderMedicines;
$('medicineStatus').onchange=renderMedicines;
$('reloadDashboard').onclick=()=>clickBusy($('reloadDashboard'),loadData);
$('reloadMedicines').onclick=()=>clickBusy($('reloadMedicines'),loadData);
$('medicineForm').onsubmit=e=>submitForm(e,async(d,f)=>{
  if(!isAdmin()||!allowed())return;if(Object.values(d).some(v=>!String(v).trim()))throw Error('Lengkapi seluruh kolom obat.');
  const r=await callGs('addMedicine',[token,d]);f.reset();toast(r.message);await loadData();
},'Menyimpan...');
function openMedicineModal(id){
  if(!isAdmin()||!allowed())return;const m=medicines.find(x=>String(x.id)===id);if(!m)return;
  showModal('Edit informasi obat',`<form id="medicineModalForm" class="formgrid"><label>Nama obat<input name="name" value="${esc(m.name)}" required maxlength="160"></label><label>Kategori<input name="category" value="${esc(m.category)}" required maxlength="120"></label><label>Generik<input name="generic" value="${esc(m.generic)}" maxlength="200"></label><label>Konsentrasi<input name="concentration" value="${esc(m.concentration)}" maxlength="300"></label><label class="full">Deskripsi<textarea name="description" rows="4" maxlength="6000">${esc(m.description)}</textarea></label><label class="full">Referensi<input name="reference" value="${esc(m.reference)}" maxlength="2000"></label><div class="full notice notice-blue">Mengisi kolom kosong atau mengubah data memerlukan verifikasi ulang. Gunakan informasi dari formularium/label produk dan rujukan yang dapat diperiksa.</div><div class="actions full"><button type="submit">Simpan perubahan</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div></form>`);
  $('cancelModalButton').onclick=closeModal;$('medicineModalForm').onsubmit=e=>submitForm(e,async d=>{const r=await callGs('updateMedicine',[token,m.id,d]);closeModal();toast(r.message);await loadData();},'Menyimpan...');
}
function openVerifyModal(id,status){
  if(!isAdmin()||!allowed())return;const m=medicines.find(x=>String(x.id)===id);if(!m||isMiloz(m))return;
  if(status==='Terverifikasi'&&!medicineComplete(m)){toast('Lengkapi informasi obat dahulu.');return;}
  showModal(status==='Terverifikasi'?'Catatan pemeriksaan verifikasi':'Alasan penolakan obat',`<form id="verifyMedicineForm"><p>Obat: <b>${esc(m.name)}</b> (${esc(m.id)})</p>${status==='Terverifikasi'?'<div class="notice">Verifikasi hanya jika Anda ditugaskan dan berwenang memeriksa informasi obat berdasarkan sumber resmi. Kelengkapan kolom saja tidak membuktikan kebenaran klinis.</div><label><input style="width:auto" type="checkbox" required> Saya telah memeriksa sumber dan memiliki kewenangan verifikasi.</label>':''}<label>Catatan pemeriksaan (minimal 5 karakter)<textarea name="note" rows="4" minlength="5" maxlength="1500" required></textarea></label><div class="actions"><button type="submit" class="${status==='Terverifikasi'?'success':'danger'}">Konfirmasi</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div></form>`);
  $('cancelModalButton').onclick=closeModal;$('verifyMedicineForm').onsubmit=e=>submitForm(e,async d=>{const r=await callGs('verifyMedicine',[token,id,status,d.note]);closeModal();toast(r.message);await loadData();},'Menyimpan...');
}

/* PENGELOLAAN AKUN */
$('accountForm').onsubmit=e=>submitForm(e,async(d,f)=>{
  if(!isAdmin()||!allowed())return;if(!validPassword(d.password))throw Error('Password sementara belum memenuhi ketentuan.');
  const r=await callGs('createUser',[token,d]);f.reset();toast(r.message);await loadUsers();
},'Membuat akun...');
let usersSeq=0,activitySeq=0,dischargeSeq=0;
async function loadUsers(){
  if(!isAdmin()||!allowed())return;const seq=++usersSeq,box=$('accountList');box.textContent='Memuat data...';
  try{const users=await callGs('getUsers',[token]);if(seq!==usersSeq)return;
    box.innerHTML=users.length?`<table><thead><tr><th>Nama / Email</th><th>Role</th><th>Verifikasi</th><th>Status</th><th>Login terakhir</th><th>Aksi</th></tr></thead><tbody>${users.map(u=>{
      const email=esc(u.email),own=u.email===currentUser.email;
      return `<tr><td><b>${esc(u.name)}</b><br><small>${email}</small></td><td>${esc(roleLabel(u.role))}</td><td><span class="badge ${u.emailVerified?'green':'orange'}">${u.emailVerified?'Terverifikasi':'Belum verifikasi'}</span></td><td><span class="badge ${statusClass(u.status)}">${esc(u.status)}</span>${u.mustChangePassword?'<br><small>Wajib ganti password</small>':''}</td><td>${esc(formatDate(u.lastLogin))}</td><td><div class="actions">${!own&&u.emailVerified&&u.status!=='Aktif'?`<button class="smallbtn success" data-action="activate-user" data-email="${email}">Aktifkan</button>`:''}${!own&&u.status==='Aktif'?`<button class="smallbtn danger" data-action="disable-user" data-email="${email}">Nonaktifkan</button>`:''}${!own&&u.status==='Menunggu Persetujuan'?`<button class="smallbtn danger" data-action="reject-user" data-email="${email}">Tolak</button>`:''}${!own?`<button class="smallbtn secondary" data-action="reset-user" data-email="${email}">Reset password</button>`:''}</div></td></tr>`;
    }).join('')}</tbody></table>`:'<div class="empty">Belum ada pengguna.</div>';
  }catch(err){if(seq===usersSeq&&currentUser)box.textContent=errorMessage(err);reportError(err);}
}
async function changeUserStatus(email,status,button){
  if(!isAdmin()||!allowed()||!confirm('Ubah status akun '+email+' menjadi '+status+'?'))return;
  await clickBusy(button,async()=>{const r=await callGs('setUserStatus',[token,email,status]);toast(r.message);await loadUsers();});
}
function openResetUserModal(email){
  if(!isAdmin()||!allowed())return;
  showModal('Reset password pengguna',`<form id="resetUserForm"><p>Reset password untuk <b>${esc(email)}</b>.</p><label>Password sementara baru<input name="password" type="password" minlength="10" maxlength="256" autocomplete="new-password" required></label><p class="inline-note">Semua sesi pengguna akan dicabut. Pengguna wajib mengganti password.</p><div class="actions"><button type="submit">Reset password</button><button id="cancelModalButton" type="button" class="secondary">Batal</button></div></form>`);
  $('cancelModalButton').onclick=closeModal;$('resetUserForm').onsubmit=e=>submitForm(e,async d=>{if(!validPassword(d.password))throw Error('Password belum memenuhi ketentuan.');const r=await callGs('resetUserPassword',[token,email,d.password]);closeModal();toast(r.message);await loadUsers();});
}
$('reloadUsers').onclick=()=>clickBusy($('reloadUsers'),loadUsers);

/* RIWAYAT AKTIVITAS */
function formatDate(v){if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB';}
async function loadActivity(){
  if(!isAdmin()||!allowed())return;const seq=++activitySeq;$('activityList').textContent='Memuat aktivitas...';
  try{const a=await callGs('getActivity',[token,{limit:500}]);if(seq!==activitySeq)return;activityRows=a||[];renderActivity();}
  catch(err){if(seq===activitySeq&&currentUser)$('activityList').textContent=errorMessage(err);reportError(err);}
}
function renderActivity(){
  const q=$('activitySearch').value.toLowerCase().trim(),rows=activityRows.filter(x=>[x.email,x.activity,x.detail].join(' ').toLowerCase().includes(q));
  $('activityList').innerHTML=rows.length?`<table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aktivitas</th><th>Detail</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(formatDate(x.time))}</td><td>${esc(x.email)}</td><td>${esc(x.activity)}</td><td>${esc(x.detail)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">Tidak ada aktivitas yang cocok.</div>';
}
$('activitySearch').oninput=renderActivity;$('reloadActivity').onclick=()=>clickBusy($('reloadActivity'),loadActivity);

/* KALKULATOR — seluruh mode lama */
function calculateArithmetic_(mode,values) {
  values=values||{};
  const n=k=>typeof values[k]==='number'||(typeof values[k]==='string'&&values[k].trim()!=='')?Number(values[k]):NaN;
  const valid=(x,max)=>Number.isFinite(x)&&x>=0.00000001&&x<=max;
  let result;
  if(mode==='pump_rate') {
    const volume=n('volumeMl'),hours=n('durationHours');
    if(!valid(volume,1000000)||!valid(hours,10000)) throw new Error('Volume atau durasi tidak valid.');
    result={mode,volumeMl:volume,durationHours:hours,mlPerHour:volume/hours,formula:'Volume (mL) ÷ durasi (jam)',substitution:volume+' ÷ '+hours};
  } else if(mode==='drops_per_minute') {
    const volume=n('volumeMl'),hours=n('durationHours'),factor=n('dropFactor');
    if(!valid(volume,1000000)||!valid(hours,10000)||!Number.isInteger(factor)||factor<1||factor>200) throw new Error('Volume, durasi atau faktor tetes tidak valid. Faktor tetes harus bilangan bulat sesuai label alat.');
    const exact=volume*factor/(hours*60);
    result={mode,volumeMl:volume,durationHours:hours,dropFactor:factor,dropsPerMinute:exact,formula:'(Volume × faktor tetes) ÷ (durasi jam × 60)',substitution:'('+volume+' × '+factor+') ÷ ('+hours+' × 60)',lowDropRate:exact<1};
  } else if(mode==='duration') {
    const volume=n('volumeMl'),rate=n('rateMlHour');
    if(!valid(volume,1000000)||!valid(rate,100000)) throw new Error('Volume atau laju tidak valid.');
    result={mode,volumeMl:volume,rateMlHour:rate,durationHours:volume/rate,formula:'Volume (mL) ÷ laju (mL/jam)',substitution:volume+' ÷ '+rate};
  } else if(mode==='unit_conversion') {
    const value=n('value'),from=String(values.from||''),to=String(values.to||''),factors={mL:1,L:1000,mcg:0.001,mg:1,g:1000};
    const groups=[['mL','L'],['mcg','mg','g']];
    if(!Number.isFinite(value)||value<0||value>1e12||!groups.some(g=>g.includes(from)&&g.includes(to))) throw new Error('Nilai atau pasangan satuan tidak valid. Massa tidak dapat dikonversi langsung ke volume.');
    result={mode,value,from,to,convertedValue:value*factors[from]/factors[to],formula:'Nilai × faktor asal ÷ faktor tujuan (satuan sejenis)',substitution:value+' × '+factors[from]+' ÷ '+factors[to]};
  } else throw new Error('Jenis perhitungan tidak dikenal.');
  if(Object.values(result).some(v=>typeof v==='number'&&!Number.isFinite(v))) throw new Error('Hasil di luar batas angka.');
  result.success=true;
  result.warning='Aritmetika saja, bukan rekomendasi dosis atau pengaturan alat. Verifikasi instruksi klinis dan SOP. Tampilan menggunakan angka signifikan; hasil kecil tidak dibulatkan menjadi nol.';
  return result;
}
function numberField(name,label,max,min='0.00000001',step='any'){return `<label>${esc(label)}<input name="${name}" type="number" step="${step}" min="${min}" ${max?'max="'+max+'"':''} required></label>`;}
let calcRevision=0;
function renderCalc(){
  const mode=$('calcMode').value,volume=numberField('volumeMl','Total volume (mL)',1000000),hours=numberField('durationHours','Durasi (jam)',10000);
  const units='<option>mL</option><option>L</option><option>mcg</option><option>mg</option><option>g</option>';
  $('calcFields').innerHTML=mode==='pump_rate'?volume+hours:mode==='drops_per_minute'?volume+hours+numberField('dropFactor','Faktor tetes sesuai label alat (tetes/mL)',200,'1','1'):mode==='duration'?volume+numberField('rateMlHour','Laju (mL/jam)',100000):numberField('value','Nilai',1e12,'0')+`<label>Dari<select name="from">${units}</select></label><label>Ke<select name="to">${units}</select></label>`;
  previewCalculation();
}
function formatCalcNumber(v){return Number(v).toLocaleString('id-ID',{maximumSignificantDigits:10,useGrouping:false});}
function showCalcResult(r,confirmed){
  const mode=r.mode,result=mode==='pump_rate'?`${formatCalcNumber(r.mlPerHour)} mL/jam`:mode==='drops_per_minute'?`${formatCalcNumber(r.dropsPerMinute)} tetes/menit`:mode==='duration'?`${formatCalcNumber(r.durationHours)} jam`:`${formatCalcNumber(r.convertedValue)} ${r.to}`;
  const low=r.lowDropRate?'<div class="notice">Hasil kurang dari 1 tetes/menit, bukan nol. Jangan gunakan angka ini untuk mengatur alat; verifikasi metode dan instruksi klinis.</div>':'';
  $('calcResult').innerHTML=`<b>${confirmed?(r.auditWarning?'Hasil server — audit gagal dicatat':'Hasil server — dicatat ke audit'):'Pratinjau aritmetika — belum dicatat'}</b><br><strong>${esc(result)}</strong><p><b>Rumus:</b> ${esc(r.formula)}<br><b>Substitusi:</b> ${esc(r.substitution)}</p>${low}<p class="inline-note">${esc(r.warning)}</p>`;
  $('calcResult').classList.remove('hidden');
}
function previewCalculation(){
  calcRevision++;const box=$('calcResult'),f=$('calcForm');box.classList.add('hidden');box.replaceChildren();
  if(!f.checkValidity())return;
  try{showCalcResult(calculateArithmetic_($('calcMode').value,formObject(f)),false);}catch(e){box.textContent=errorMessage(e);box.classList.remove('hidden');}
}
$('calcMode').onchange=renderCalc;$('calcForm').oninput=previewCalculation;$('calcForm').onchange=previewCalculation;
$('calcForm').onsubmit=e=>submitForm(e,async d=>{
  const mode=$('calcMode').value,revision=calcRevision,expected=calculateArithmetic_(mode,d),r=await callGs('calculateInfusion',[token,mode,d]);
  if(revision!==calcRevision||$('calcMode').value!==mode)return;
  const key=({pump_rate:'mlPerHour',drops_per_minute:'dropsPerMinute',duration:'durationHours',unit_conversion:'convertedValue'})[mode];
  if(r?.mode!==mode||!Number.isFinite(r[key])||Math.abs(r[key]-expected[key])>Math.max(Number.MIN_VALUE,Math.abs(expected[key])*1e-12))throw Error('Hasil server berbeda dari pratinjau. Periksa versi backend; jangan gunakan hasil.');
  showCalcResult(r,true);
},'Memeriksa...');

/* PASIEN PULANG — akses berdasarkan penugasan dan role */
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);}
async function loadDischarges(){
  if(!allowed())return;const seq=++dischargeSeq,box=$('dischargeList');box.textContent='Memuat pengajuan...';$('dischargeCreate').classList.add('hidden');
  $('dischargeGuide').textContent=({admin:'Administrator: lihat pengajuan dan setujui administrasi saat status Menunggu Admin. Untuk membuat pengajuan baru, buat/aktifkan akun Perawat dan Dokter, lalu login sebagai Perawat.',nurse:'Perawat: masukkan kode fiktif TEST-A (contoh Pasien A), unit ICU-UJI, pilih dokter aktif, simpan draft, lalu buka Detail & tracking untuk mengajukan.',doctor:'Dokter: buka pengajuan yang ditugaskan kepada Anda saat status Menunggu Dokter. Catat persetujuan atau kembalikan kepada perawat.'})[currentUser.role];
  try{const rows=await callGs('listDischarges',[token]);if(seq!==dischargeSeq)return;discharges=rows||[];renderDischarges();
    if(currentUser.role==='nurse'){
      const docs=await callGs('getDischargeDoctors',[token]);if(seq!==dischargeSeq)return;
      const select=$('dischargeDoctor'),previous=select.value;select.replaceChildren(new Option('Pilih dokter aktif',''));
      docs.forEach(d=>select.add(new Option(d.name+' ('+d.email+')',d.email)));if(docs.some(d=>d.email===previous))select.value=previous;$('dischargeCreate').classList.remove('hidden');
      $('doctorAvailability').textContent=docs.length?'Pilih dokter yang ditugaskan untuk simulasi.':'Belum ada dokter aktif yang sudah verifikasi Gmail dan mengganti password sementara. Hubungi administrator.';
      $('saveDischargeButton').disabled=!docs.length;
    }
  }catch(err){if(seq===dischargeSeq&&currentUser){discharges=[];['dischargeTotal','dischargeOpen','dischargeAction','dischargeDone'].forEach(id=>$(id).textContent='—');box.textContent=errorMessage(err);}reportError(err);}
}
function renderDischarges(){
  $('dischargeTotal').textContent=discharges.length;$('dischargeOpen').textContent=discharges.filter(d=>d.status!=='Selesai').length;$('dischargeAction').textContent=discharges.filter(d=>d.actions?.length).length;$('dischargeDone').textContent=discharges.filter(d=>d.status==='Selesai').length;
  const q=$('dischargeSearch').value.trim().toLowerCase(),s=$('dischargeStatus').value;
  const list=discharges.filter(d=>(!s||d.status===s)&&[d.id,d.patientCode,d.unit,d.status].join(' ').toLowerCase().includes(q));
  $('dischargeList').innerHTML=list.length?list.map(d=>`<article class="medcard"><span class="badge ${statusClass(d.status)}">${esc(d.status)}</span><h3>${esc(d.patientCode||'Pengajuan administrasi')}</h3><p><b>Unit:</b> ${esc(d.unit)}</p><p><b>ID:</b> ${esc(d.id)}</p><p><b>Diperbarui:</b> ${esc(formatDate(d.updatedAt))}</p><p>${d.actions?.length?'Tersedia tindakan sesuai role Anda.':'Menunggu tahap berikutnya atau sudah selesai.'}</p><button class="smallbtn" data-action="detail-discharge" data-id="${esc(d.id)}">Detail & tracking</button></article>`).join(''):'<div class="empty">Belum ada pengajuan yang cocok.</div>';
}
$('dischargeSearch').oninput=renderDischarges;$('dischargeStatus').onchange=renderDischarges;$('reloadDischarges').onclick=()=>clickBusy($('reloadDischarges'),loadDischarges);
$('resetDischargeDraft').onclick=async()=>{if(dischargeRequestId&&!confirm('Jika permintaan sebelumnya timeout, periksa daftar pengajuan sebelum membuat draft baru. Reset formulir?'))return;dischargeRequestId='';$('dischargeForm').reset();await loadDischarges();};
$('dischargeForm').onsubmit=e=>submitForm(e,async(d,f)=>{
  if(currentUser?.role!=='nurse'||!allowed())return;
  if(!/^TEST-[A-Z0-9-]{1,35}$/.test(d.patientCode.trim()))throw Error('Gunakan kode fiktif TEST-001.');
  // ID dipertahankan jika timeout, sehingga pengiriman ulang tidak membuat draft ganda.
  if(!dischargeRequestId)dischargeRequestId=requestId();d.requestId=dischargeRequestId;
  const r=await callGs('createDischarge',[token,d]);dischargeRequestId='';f.reset();toast(r.message+auditNotice(r)+' Buka Detail & tracking untuk mengajukan ke dokter.');await loadDischarges();
},'Menyimpan draft...');
async function openDischarge(id,button){
  await clickBusy(button,async()=>{const d=await callGs('getDischarge',[token,id]);if(activePage!=='discharge')return;renderDischargeDetail(d);},'Memuat...');
}
function timelineHtml(d){return (d.timeline||[]).map(e=>`<article><b>${esc(e.status)}</b><br><small>${esc(formatDate(e.time))} • ${esc(roleLabel(e.role))} • ${esc(e.actor)}</small><p>${esc(e.note)}</p></article>`).join('');}
function renderDischargeDetail(d){
  const actionForm=d.actions?.length?`<form id="transitionForm"><label>Tindakan<select name="action" required>${d.actions.map(a=>`<option value="${esc(a.key)}">${esc(a.label)}</option>`).join('')}</select></label><label>Catatan administratif (minimal 5 karakter)<textarea name="note" required minlength="5" maxlength="300" rows="3" placeholder="Hanya catatan proses uji; tanpa data pasien."></textarea></label><label style="display:flex;gap:8px;align-items:start"><input name="confirm" type="checkbox" required style="width:auto;margin-top:3px">Saya memahami ini hanya pencatatan simulasi dan bukan keputusan klinis.</label><button type="submit">Konfirmasi tindakan</button></form>`:'';
  showModal('Detail & tracking pasien pulang',`<div class="notice">PROTOTIPE — hanya data fiktif.</div><p><b>ID:</b> ${esc(d.id)}</p>${d.patientCode?`<p><b>Kode fiktif:</b> ${esc(d.patientCode)}</p>`:''}<p><b>Unit:</b> ${esc(d.unit)}<br><b>Perawat:</b> ${esc(d.owner)}<br><b>Dokter:</b> ${esc(d.doctor)}</p><p><span class="badge ${statusClass(d.status)}">${esc(d.status)}</span></p><h3>Riwayat proses</h3><div class="timeline">${timelineHtml(d)}</div>${actionForm}${d.status==='Selesai'?'<div class="actions"><button id="printDischargeButton">Cetak / Simpan PDF</button></div>':''}`);
  const f=$('transitionForm');if(f)f.onsubmit=e=>submitForm(e,async x=>{
    const r=await callGs('transitionDischarge',[token,d.id,x.action,d.version,x.note]);closeModal();toast(r.message+auditNotice(r));await loadDischarges();
  },'Menyimpan tindakan...');
  const b=$('printDischargeButton');if(b)b.onclick=()=>clickBusy(b,async()=>{
    const s=await callGs('getDischargeSummary',[token,d.id]);if(activePage!=='discharge')return;
    const p=$('printArea');p.innerHTML=`<h1>EXTRAVA CARE</h1><h2>Ringkasan administrasi pasien pulang</h2><p><strong>${esc(s.warning)}</strong></p><p>ID: ${esc(s.id)}<br>${s.patientCode?'Kode fiktif: '+esc(s.patientCode)+'<br>':''}Unit: ${esc(s.unit)}<br>Status: ${esc(s.status)}<br>Dicetak: ${esc(formatDate(s.generatedAt))}</p><table><thead><tr><th>Waktu / petugas</th><th>Status</th><th>Catatan</th></tr></thead><tbody>${s.timeline.map(e=>`<tr><td>${esc(formatDate(e.time))}<br>${esc(roleLabel(e.role))}<br>${esc(e.actor)}</td><td>${esc(e.status)}</td><td>${esc(e.note)}</td></tr>`).join('')}</tbody></table><p>Dokumen simulasi internal. Bukan surat pulang, rekam medis, atau tanda tangan elektronik resmi.</p>`;
    p.classList.add('ready');window.print();
  },'Menyiapkan ringkasan...');
}
window.addEventListener('afterprint',clearPrint);
renderCalc();restoreSession();
