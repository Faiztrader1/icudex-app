"use strict";
const API_ENDPOINT="/api/bridge";
const SESSION_KEY="icudex_token";
let token=localStorage.getItem(SESSION_KEY)||"";
let currentUser=null,medicines=[],activityRows=[],registerOtpSent=false,registerOtpEmail="",resetOtpSent=false,resetOtpEmail="",toastTimer=null;
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const formObject=form=>Object.fromEntries(new FormData(form).entries());
const validPassword=v=>v.length>=10&&/[A-Z]/.test(v)&&/[a-z]/.test(v)&&/[0-9]/.test(v);
const isAdmin=()=>!!currentUser&&currentUser.role==="admin";
function toast(message){const el=$("toast");el.textContent=message||"Selesai";el.style.display="block";clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display="none",4500);}
function setBusy(id,busy,normal,busyText){const el=$(id);if(!el)return;if(!el.dataset.normalText)el.dataset.normalText=normal||el.textContent;el.disabled=!!busy;el.textContent=busy?(busyText||"Memproses..."):(normal||el.dataset.normalText);}
async function callGs(action,args){
  if(!Array.isArray(args))throw new Error("Parameter permintaan tidak valid.");
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch(API_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},credentials:"same-origin",body:JSON.stringify({action,args}),signal:controller.signal});
    const text=await response.text();let result;
    try{result=JSON.parse(text);}catch(_){throw new Error("Respons server bukan JSON yang valid. Periksa deployment Vercel.");}
    if(!response.ok||!result||result.success!==true)throw new Error(result&&result.error?result.error:"Permintaan server gagal.");
    return result.data;
  }catch(error){
    if(error && error.name==="AbortError") throw new Error("Koneksi timeout. Silakan coba kembali.");
    if(error instanceof TypeError) throw new Error("Tidak dapat terhubung ke API Extrava Care. Periksa deployment Vercel dan endpoint /api/bridge.");
    throw error;
  }
  finally{clearTimeout(timeout);}
}
function showAuth(which){["login","register","invite","forgot"].forEach(n=>$(n+"Panel").classList.toggle("hidden",n!==which));}
function showLogin(){$("appScreen").classList.add("hidden");$("loginScreen").classList.remove("hidden");showAuth("login");}
function roleLabel(role){return({admin:"Administrator",nurse:"Perawat",doctor:"Dokter"})[role]||role||"-";}
function initials(name){return String(name||"U").trim().split(/\s+/).slice(0,2).map(x=>x[0]||"").join("").toUpperCase();}
function clearSession(){localStorage.removeItem(SESSION_KEY);token="";currentUser=null;medicines=[];showLogin();}
function medicineComplete(m){return !!(String(m.generic||"").trim()&&String(m.description||"").trim()&&String(m.concentration||"").trim()&&String(m.reference||"").trim());}

document.addEventListener("click",e=>{
  const toggle=e.target.closest(".toggle-password");
  if(toggle){const input=$(toggle.dataset.target);if(input){input.type=input.type==="password"?"text":"password";toggle.textContent=input.type==="password"?"Lihat":"Sembunyi";}return;}
  const auth=e.target.closest("[data-auth]");if(auth){showAuth(auth.dataset.auth);return;}
  const nav=e.target.closest("[data-page]");if(nav){showPage(nav.dataset.page);return;}
  const go=e.target.closest("[data-goto]");if(go){showPage(go.dataset.goto);return;}
  const action=e.target.closest("[data-action]");
  if(action){const {action:act,id,email}=action.dataset;if(act==="edit-med")openMedicineModal(id);if(act==="verify-med")openVerifyModal(id,"Terverifikasi");if(act==="reject-med")openVerifyModal(id,"Ditolak");if(act==="activate-user")changeUserStatus(email,"Aktif");if(act==="disable-user")changeUserStatus(email,"Nonaktif");if(act==="reset-user")openResetUserModal(email);}
});

$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();setBusy("loginButton",true,"Masuk ke Extrava Care","Memeriksa akun...");
  try{
    const r=await callGs("loginUser",[$("loginEmail").value.trim().toLowerCase(),$("loginPassword").value]);
    if(!r||!r.token||!r.user)throw new Error("Respons login tidak valid.");
    token=r.token;currentUser=r.user;localStorage.setItem(SESSION_KEY,token);openApp();
    if(r.mustChangePassword){toast("Password sementara harus diganti.");showPage("password");}
  }catch(err){toast(err.message);}finally{setBusy("loginButton",false,"Masuk ke Extrava Care");}
});

$("registerOtpButton").addEventListener("click",async()=>{
  const f=$("registerForm"),name=f.elements.name.value.trim(),email=f.elements.email.value.trim().toLowerCase(),role=f.elements.role.value,password=f.elements.password.value;
  if(name.length<2||!email){toast("Lengkapi nama dan Gmail.");return;}
  if(!validPassword(password)){toast("Password minimal 10 karakter dan harus berisi huruf besar, kecil, serta angka.");return;}
  setBusy("registerOtpButton",true,"Kirim kode verifikasi","Mengirim OTP...");
  try{const r=await callGs("requestRegistrationOtp",[email,name,role]);$("registerOtpArea").classList.remove("hidden");registerOtpSent=true;registerOtpEmail=email;toast(r.message||"OTP dikirim.");}
  catch(err){toast(err.message);}finally{setBusy("registerOtpButton",false,"Kirim ulang kode verifikasi");}
});
$("registerForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=e.currentTarget,email=f.elements.email.value.trim().toLowerCase(),otp=f.elements.otp.value.trim(),password=f.elements.password.value;
  if(!registerOtpSent||email!==registerOtpEmail){toast("Kirim OTP untuk Gmail yang sedang digunakan.");return;}
  if(!/^\d{6}$/.test(otp)){toast("Masukkan OTP enam digit.");return;}
  if(!validPassword(password)){toast("Password belum memenuhi ketentuan.");return;}
  setBusy("registerSubmitButton",true,"Verifikasi dan buat akun","Memverifikasi...");
  try{const r=await callGs("verifyRegistrationOtp",[email,otp,password]);toast(r.message||"Pendaftaran berhasil.");f.reset();registerOtpSent=false;registerOtpEmail="";$("registerOtpArea").classList.add("hidden");$("loginEmail").value=email;showAuth("login");}
  catch(err){toast(err.message);}finally{setBusy("registerSubmitButton",false,"Verifikasi dan buat akun");}
});
$("inviteForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=e.currentTarget,email=f.elements.email.value.trim().toLowerCase(),otp=f.elements.otp.value.trim();
  if(!/^\d{6}$/.test(otp)){toast("OTP harus terdiri dari enam digit.");return;}
  const b=f.querySelector('button[type="submit"]');b.disabled=true;b.textContent="Memverifikasi...";
  try{const r=await callGs("verifyRegistrationOtp",[email,otp,""]);toast(r.message||"Email berhasil diverifikasi.");f.reset();$("loginEmail").value=email;showAuth("login");}
  catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Verifikasi akun";}
});
$("forgotOtpButton").addEventListener("click",async()=>{
  const f=$("forgotForm"),email=f.elements.email.value.trim().toLowerCase();if(!email){toast("Masukkan Gmail terlebih dahulu.");return;}
  setBusy("forgotOtpButton",true,"Kirim kode pemulihan","Mengirim OTP...");
  try{const r=await callGs("requestPasswordResetOtp",[email]);$("forgotOtpArea").classList.remove("hidden");resetOtpSent=true;resetOtpEmail=email;toast(r.message||"Jika akun aktif ditemukan, instruksi reset dikirim.");}
  catch(err){toast(err.message);}finally{setBusy("forgotOtpButton",false,"Kirim ulang kode pemulihan");}
});
$("forgotForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=e.currentTarget,email=f.elements.email.value.trim().toLowerCase(),otp=f.elements.otp.value.trim(),password=f.elements.password.value;
  if(!resetOtpSent||email!==resetOtpEmail){toast("Minta OTP untuk Gmail yang sedang digunakan.");return;}
  if(password!==f.elements.confirm.value){toast("Konfirmasi password tidak sama.");return;}
  if(!/^\d{6}$/.test(otp)||!validPassword(password)){toast("OTP atau password baru belum memenuhi ketentuan.");return;}
  const b=f.querySelector('button[type="submit"]');b.disabled=true;b.textContent="Menyimpan...";
  try{const r=await callGs("confirmPasswordReset",[email,otp,password]);toast(r.message||"Password berhasil diperbarui.");f.reset();resetOtpSent=false;resetOtpEmail="";$("forgotOtpArea").classList.add("hidden");$("loginEmail").value=email;showAuth("login");}
  catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Simpan password baru";}
});

function openApp(){
  $("loginScreen").classList.add("hidden");$("appScreen").classList.remove("hidden");
  $("userName").textContent=currentUser.name||currentUser.email;
  $("userRole").textContent=roleLabel(currentUser.role);
  $("userAvatar").textContent=initials(currentUser.name||currentUser.email);
  $("dashboardUser").textContent=currentUser.name||currentUser.email;
  $("dashboardRole").textContent=roleLabel(currentUser.role);
  document.querySelectorAll(".admin-only").forEach(el=>el.classList.toggle("hidden",!isAdmin()));
  loadData();
}
async function restoreSession(){
  if(!token){showLogin();return;}
  try{const d=await callGs("getAppData",[token]);if(!d||!d.user)throw new Error("Sesi tidak valid.");currentUser=d.user;medicines=d.medicines||[];openApp();}
  catch(_){clearSession();}
}
async function loadData(){
  try{
    const d=await callGs("getAppData",[token]);
    if(!d||!d.user){clearSession();return;}
    currentUser=d.user;medicines=d.medicines||[];
    const verifiedCount = medicines.filter(m => m.status === "Terverifikasi").length;
    const pendingCount = medicines.filter(m => m.status === "Perlu Verifikasi").length;
    $("totalDatabase").textContent = d.totalDatabase ?? d.total ?? medicines.length;
    $("totalVerified").textContent = d.totalVerified ?? verifiedCount;
    $("totalPending").textContent = d.totalPending ?? pendingCount;
    $("totalMedicines").textContent = d.totalAccessible ?? d.total ?? medicines.length;
    $("dashboardUser").textContent=currentUser.name||currentUser.email;
    $("dashboardRole").textContent=roleLabel(currentUser.role);
    renderMedicines();
  }catch(err){if(/sesi|akun tidak aktif|login kembali|tidak ditemukan/i.test(err.message))clearSession();else toast(err.message);}
}
function showPage(page){
  if(["accounts","activity"].includes(page)&&!isAdmin()){toast("Akses khusus administrator.");return;}
  document.querySelectorAll("main>.page-section").forEach(s=>s.classList.add("hidden"));
  const target=$("page-"+page);if(!target)return;target.classList.remove("hidden");
  document.querySelectorAll(".nav-button[data-page]").forEach(n=>n.classList.toggle("active",n.dataset.page===page));
  if(page==="accounts")loadUsers();if(page==="activity")loadActivity();if(page==="medicines")loadData();
}
function renderMedicines(){
  const q=$("medicineSearch").value.toLowerCase().trim();
  const list=medicines.filter(m=>[m.name,m.category,m.generic,m.id].join(" ").toLowerCase().includes(q));
  $("medicineCount").textContent=list.length+" data";
  const box=$("medicineList");
  if(!list.length){box.innerHTML='<div class="empty">Obat tidak ditemukan atau belum tersedia untuk role Anda.</div>';return;}
  box.innerHTML=list.map(m=>{
    const statusClass=m.status==="Terverifikasi"?"green":m.status==="Ditolak"?"red":"orange";
    const complete=medicineComplete(m);
    const actions=isAdmin()?`<div class="actions"><button class="smallbtn secondary" data-action="edit-med" data-id="${esc(m.id)}">Edit</button>${m.status!=="Terverifikasi"?`<button class="smallbtn success" data-action="verify-med" data-id="${esc(m.id)}" ${complete?"":"disabled"}>Verifikasi</button>`:""}<button class="smallbtn danger" data-action="reject-med" data-id="${esc(m.id)}">Tolak</button></div>`:"";
    return `<article class="medcard"><span class="badge">${esc(m.category||"Tanpa kategori")}</span><h3>${esc(m.name)}</h3><small>ID: ${esc(m.id)}</small><p>${esc(m.description||"Informasi obat belum dilengkapi.")}</p><p><b>Generik:</b> ${esc(m.generic||"Belum diisi")}</p><p><b>Konsentrasi:</b> ${esc(m.concentration||"Belum diisi")}</p><p><b>Referensi:</b> ${esc(m.reference||"Belum tersedia")}</p><div class="actions"><span class="badge ${statusClass}">${esc(m.status||"Belum ditentukan")}</span><span class="badge ${complete?"green":"orange"}">${complete?"Informasi lengkap":"Informasi belum lengkap"}</span></div>${!complete?'<p class="status-help">Status administratif tetap mengikuti database. Informasi yang kosong perlu dilengkapi dan diperiksa.</p>':""}${actions}</article>`;
  }).join("");
}
$("medicineSearch").addEventListener("input",renderMedicines);
$("medicineForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!isAdmin())return;
  const f=e.currentTarget,data=formObject(f),b=f.querySelector('button[type="submit"]');
  if(!data.name.trim()||!data.category.trim()||!data.generic.trim()||!data.concentration.trim()||!data.description.trim()||!data.reference.trim()){toast("Lengkapi seluruh kolom obat.");return;}
  b.disabled=true;b.textContent="Menyimpan...";
  try{const r=await callGs("addMedicine",[token,data]);toast(r.message||"Obat ditambahkan.");f.reset();await loadData();}
  catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Simpan obat";}
});
function showModal(){$("modalBackdrop").classList.remove("hidden");}
function closeModal(){$("modalBackdrop").classList.add("hidden");$("modalBody").innerHTML="";}
$("closeModalButton").addEventListener("click",closeModal);
$("modalBackdrop").addEventListener("click",e=>{if(e.target.id==="modalBackdrop")closeModal();});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeModal();});
function openMedicineModal(id){
  if(!isAdmin())return;
  const m=medicines.find(x=>x.id===id);if(!m){toast("Data obat tidak ditemukan.");return;}
  $("modalTitle").textContent="Edit informasi obat";
  $("modalBody").innerHTML=`<form id="medicineModalForm" class="formgrid"><div><label>Nama obat</label><input name="name" required value="${esc(m.name||"")}"></div><div><label>Kategori</label><input name="category" required value="${esc(m.category||"")}"></div><div><label>Nama generik</label><input name="generic" value="${esc(m.generic||"")}"></div><div><label>Konsentrasi</label><input name="concentration" value="${esc(m.concentration||"")}"></div><div class="full"><label>Deskripsi / informasi klinis</label><textarea name="description" rows="3">${esc(m.description||"")}</textarea></div><div class="full"><label>Referensi sumber</label><input name="reference" value="${esc(m.reference||"")}"></div><div class="full notice notice-blue">Melengkapi kolom kosong mempertahankan status lama. Mengubah nilai yang sudah terisi memerlukan verifikasi ulang.</div><div class="full actions"><button type="submit">Simpan perubahan</button><button type="button" class="secondary" id="cancelModalButton">Batal</button></div></form>`;
  showModal();$("cancelModalButton").addEventListener("click",closeModal);
  $("medicineModalForm").addEventListener("submit",async e=>{
    e.preventDefault();const f=e.currentTarget,data=formObject(f),b=f.querySelector('button[type="submit"]');b.disabled=true;b.textContent="Menyimpan...";
    try{const r=await callGs("updateMedicine",[token,m.id,data]);toast(r.message||"Data obat disimpan.");closeModal();await loadData();}
    catch(err){toast(err.message);b.disabled=false;b.textContent="Simpan perubahan";}
  });
}
function openVerifyModal(id,status){
  if(!isAdmin())return;
  const m=medicines.find(x=>x.id===id);if(!m){toast("Data obat tidak ditemukan.");return;}
  if(status==="Terverifikasi"&&!medicineComplete(m)){toast("Lengkapi seluruh data wajib terlebih dahulu.");return;}
  const title=status==="Terverifikasi"?"Catatan pemeriksaan verifikasi":"Alasan penolakan obat";
  $("modalTitle").textContent=title;
  $("modalBody").innerHTML=`<form id="verifyMedicineForm"><p>Obat: <b>${esc(m.name)}</b> (ID: ${esc(m.id)})</p><label>${title} (minimal 5 karakter)</label><textarea name="note" rows="4" minlength="5" required></textarea><div class="actions"><button type="submit" class="${status==="Terverifikasi"?"success":"danger"}">Konfirmasi</button><button type="button" class="secondary" id="cancelModalButton">Batal</button></div></form>`;
  showModal();$("cancelModalButton").addEventListener("click",closeModal);
  $("verifyMedicineForm").addEventListener("submit",async e=>{
    e.preventDefault();const f=e.currentTarget,b=f.querySelector('button[type="submit"]');b.disabled=true;b.textContent="Menyimpan...";
    try{const r=await callGs("verifyMedicine",[token,id,status,f.elements.note.value.trim()]);toast(r.message||"Status diperbarui.");closeModal();await loadData();}
    catch(err){toast(err.message);b.disabled=false;b.textContent="Konfirmasi";}
  });
}

/* ACCOUNT ADMINISTRATION */
$("accountForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!isAdmin())return;
  const f=e.currentTarget,data=formObject(f),b=$("createAccountButton");
  if(!validPassword(data.password)){toast("Password sementara belum memenuhi ketentuan.");return;}
  b.disabled=true;b.textContent="Membuat akun...";
  try{const r=await callGs("createUser",[token,data]);toast(r.message||"Akun dibuat.");f.reset();loadUsers();}
  catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Buat akun dan kirim OTP";}
});
async function loadUsers(){
  if(!isAdmin())return;const box=$("accountList");box.textContent="Memuat data...";
  try{
    const users=await callGs("getUsers",[token]);
    if(!users||!users.length){box.innerHTML='<div class="empty">Belum ada pengguna.</div>';return;}
    box.innerHTML=`<table><thead><tr><th>Nama / Email</th><th>Role</th><th>Verifikasi</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${users.map(u=>{
      const verified=u.emailVerified,stateClass=u.status==="Aktif"?"green":(["Ditolak","Nonaktif"].includes(u.status)?"red":"orange");
      const canActivate=verified&&u.status!=="Aktif";
      return `<tr><td><b>${esc(u.name)}</b><br><small>${esc(u.email)}</small></td><td>${esc(roleLabel(u.role))}</td><td><span class="badge ${verified?"green":"orange"}">${verified?"Terverifikasi":"Belum verifikasi"}</span></td><td><span class="badge ${stateClass}">${esc(u.status)}</span></td><td><div class="actions">${canActivate?`<button class="smallbtn success" data-action="activate-user" data-email="${esc(u.email)}">Aktifkan</button>`:""}${u.status==="Aktif"&&u.email!==currentUser.email?`<button class="smallbtn danger" data-action="disable-user" data-email="${esc(u.email)}">Nonaktifkan</button>`:""}${u.email!==currentUser.email?`<button class="smallbtn secondary" data-action="reset-user" data-email="${esc(u.email)}">Reset password</button>`:""}</div></td></tr>`;
    }).join("")}</tbody></table>`;
  }catch(err){box.textContent=err.message;}
}
async function changeUserStatus(email,status){
  if(!isAdmin())return;if(!confirm("Ubah status akun "+email+" menjadi "+status+"?"))return;
  try{const r=await callGs("setUserStatus",[token,email,status]);toast(r.message||"Status akun diperbarui.");loadUsers();}
  catch(err){toast(err.message);}
}
function openResetUserModal(email){
  if(!isAdmin())return;
  $("modalTitle").textContent="Reset password pengguna";
  $("modalBody").innerHTML=`<form id="resetUserForm"><p>Reset password untuk <b>${esc(email)}</b>.</p><label>Password sementara baru</label><input name="password" type="password" minlength="10" required autocomplete="new-password"><p class="inline-note">Minimal 10 karakter, huruf besar, huruf kecil, dan angka. Pengguna wajib menggantinya setelah login.</p><div class="actions"><button type="submit">Reset password</button><button type="button" class="secondary" id="cancelModalButton">Batal</button></div></form>`;
  showModal();$("cancelModalButton").addEventListener("click",closeModal);
  $("resetUserForm").addEventListener("submit",async e=>{
    e.preventDefault();const f=e.currentTarget,password=f.elements.password.value,b=f.querySelector('button[type="submit"]');
    if(!validPassword(password)){toast("Password belum memenuhi ketentuan.");return;}
    b.disabled=true;b.textContent="Memproses...";
    try{const r=await callGs("resetUserPassword",[token,email,password]);toast(r.message||"Password direset.");closeModal();loadUsers();}
    catch(err){toast(err.message);b.disabled=false;b.textContent="Reset password";}
  });
}

/* ACTIVITY */
async function loadActivity(){
  if(!isAdmin())return;const box=$("activityList");box.textContent="Memuat aktivitas...";
  try{activityRows=await callGs("getActivity",[token,{limit:500}])||[];renderActivity();}
  catch(err){box.textContent=err.message;}
}
function formatDate(v){if(!v)return"-";const d=new Date(v);return isNaN(d.getTime())?String(v):d.toLocaleString("id-ID");}
function renderActivity(){
  const q=$("activitySearch").value.toLowerCase().trim();
  const rows=activityRows.filter(x=>[x.email,x.activity,x.detail].join(" ").toLowerCase().includes(q));
  const box=$("activityList");
  if(!rows.length){box.innerHTML='<div class="empty">Tidak ada aktivitas yang cocok.</div>';return;}
  box.innerHTML=`<table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aktivitas</th><th>Detail</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(formatDate(x.time))}</td><td>${esc(x.email)}</td><td>${esc(x.activity)}</td><td>${esc(x.detail)}</td></tr>`).join("")}</tbody></table>`;
}
$("activitySearch").addEventListener("input",renderActivity);
$("reloadUsers").addEventListener("click",loadUsers);
$("reloadActivity").addEventListener("click",loadActivity);

/* CALCULATOR */
$("calcButton").addEventListener("click",async()=>{
  const volume=Number($("calcVolume").value),hours=Number($("calcTime").value);
  if(!Number.isFinite(volume)||!Number.isFinite(hours)||volume<=0||hours<=0||volume>1000000||hours>10000){toast("Masukkan volume dan durasi yang valid.");return;}
  const b=$("calcButton");b.disabled=true;b.textContent="Menghitung...";
  try{
    const r=await callGs("calculateFlowRate",[token,volume,hours]);
    if(!r||!Number.isFinite(Number(r.mlPerHour)))throw new Error("Hasil kalkulator tidak valid.");
    const box=$("calcResult");box.classList.remove("hidden");
    box.innerHTML=`<b>Hasil perhitungan</b><br><strong>${Number(r.mlPerHour).toFixed(2)} mL/jam</strong><br>${esc(r.volumeMl)} mL ÷ ${esc(r.durationHours)} jam<p class="inline-note">${esc(r.warning)}</p>`;
  }catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Hitung laju volume";}
});

/* CHANGE PASSWORD */
$("passwordForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=e.currentTarget,d=formObject(f),b=f.querySelector('button[type="submit"]');
  if(d.newPassword!==d.confirmPassword){toast("Konfirmasi password tidak sama.");return;}
  if(!validPassword(d.newPassword)){toast("Password baru belum memenuhi ketentuan.");return;}
  b.disabled=true;b.textContent="Menyimpan...";
  try{const r=await callGs("changePassword",[token,d.oldPassword,d.newPassword]);f.reset();toast(r.message||"Password berhasil diganti.");}
  catch(err){toast(err.message);}finally{b.disabled=false;b.textContent="Ganti password";}
});

$("logoutButton").addEventListener("click",async()=>{
  if(!confirm("Keluar dari Extrava Care?"))return;
  try{await callGs("logoutUser",[token]);}catch(_){}
  clearSession();$("loginForm").reset();
});
restoreSession();
