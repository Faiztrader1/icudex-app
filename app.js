"use strict";

/* =====================================================
   ICUDEX / EXTRAVA CARE
   FRONTEND APPLICATION
   GitHub + Vercel + Google Apps Script
===================================================== */

let token = localStorage.getItem("icudex_token") || "";
let currentUser = null;
let medicines = [];
let activityRows = [];
let editingMedicineId = null;
let registerOtpSent = false;
let resetOtpSent = false;
let toastTimer = null;

const API_ENDPOINT = "/api/bridge";

/* ================= UTILITAS ================= */

const $ = id => document.getElementById(id);

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

function toast(message) {
  const el = $("toast");
  if (!el) return;

  el.textContent = message || "Selesai";
  el.style.display = "block";

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.display = "none";
  }, 4500);
}

function validPassword(value) {
  return value.length >= 10 &&
    /[A-Z]/.test(value) &&
    /[a-z]/.test(value) &&
    /[0-9]/.test(value);
}

function roleLabel(role) {
  return ({
    admin: "Administrator",
    nurse: "Perawat",
    doctor: "Dokter"
  })[role] || role || "-";
}

function isAdmin() {
  return !!currentUser && currentUser.role === "admin";
}

function formatDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  return isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString("id-ID");
}

function setBusy(id, busy, normalText, busyText) {
  const button = $(id);
  if (!button) return;

  if (!button.dataset.normalText) {
    button.dataset.normalText = normalText || button.textContent;
  }

  button.disabled = !!busy;
  button.textContent = busy
    ? (busyText || "Memproses...")
    : (normalText || button.dataset.normalText);
}

function server(method, args = [], onSuccess, onFailure) {
  fetch(API_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      action: method,
      args: args
    })
  })
    .then(async response => {
      let result;

      try {
        result = await response.json();
      } catch (e) {
        throw new Error("Respons server tidak valid. Periksa API Bridge Vercel.");
      }

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "Koneksi ke server gagal."
        );
      }

      return result.data;
    })
    .then(data => {
      if (typeof onSuccess === "function") {
        onSuccess(data);
      }
    })
    .catch(error => {
      const message = error.message || "Terjadi kesalahan.";

      if (typeof onFailure === "function") {
        onFailure(error);
      } else {
        toast(message);
      }
    });
}

/* ================= PANEL UNDANGAN ================= */

// Menambahkan panel undangan jika belum tersedia di index.html.
function ensureInvitePanel() {
  if ($("invitePanel")) return;

  const loginPanel = $("loginPanel");
  const loginCard = document.querySelector(".login-card");

  if (!loginPanel || !loginCard) return;

  const inviteLink = document.createElement("div");
  inviteLink.className = "linkrow";
  inviteLink.innerHTML = `
    <button class="linkbtn" type="button"
      onclick="showAuth('invite')">
      Verifikasi akun undangan
    </button>
  `;

  loginPanel.appendChild(inviteLink);

  const panel = document.createElement("div");
  panel.id = "invitePanel";
  panel.className = "hidden";

  panel.innerHTML = `
    <div class="auth-title">Verifikasi akun undangan</div>

    <div class="hint">
      Masukkan Gmail yang menerima undangan administrator
      dan kode OTP yang dikirim ke Gmail tersebut.
      Setelah verifikasi, akun menunggu aktivasi administrator.
    </div>

    <form id="inviteForm">
      <label>Gmail</label>
      <input name="email" type="email" required>

      <label>Password sementara dari administrator</label>
      <input name="password" type="password" minlength="10" required>

      <label>Kode OTP</label>
      <input name="otp" inputmode="numeric"
        pattern="[0-9]{6}" maxlength="6" required>

      <button class="primary" type="submit">
        Verifikasi akun
      </button>
    </form>

    <div class="linkrow">
      <button class="linkbtn" type="button"
        onclick="showAuth('login')">
        Kembali ke login
      </button>
    </div>
  `;

  loginCard.appendChild(panel);

  $("inviteForm").addEventListener("submit", submitInvite);
}

function showAuth(which) {
  ensureInvitePanel();

  ["login", "register", "forgot", "invite"].forEach(name => {
    const panel = $(name + "Panel");
    if (panel) {
      panel.classList.toggle("hidden", name !== which);
    }
  });
}

/* ================= LOGIN ================= */

function submitLogin(e) {
  e.preventDefault();

  const email = $("loginEmail").value.trim();
  const password = $("loginPassword").value;

  if (!email || !password) {
    toast("Email dan password wajib diisi.");
    return;
  }

  setBusy(
    "loginButton",
    true,
    "Masuk ke ICUDEX",
    "Memeriksa akun..."
  );

  server("loginUser", [email, password], result => {
    setBusy("loginButton", false, "Masuk ke ICUDEX");

    if (!result || !result.token || !result.user) {
      toast("Respons login tidak valid.");
      return;
    }

    token = result.token;
    currentUser = result.user;

    localStorage.setItem("icudex_token", token);

    openApp();

    if (result.mustChangePassword) {
      toast("Password sementara harus segera diganti.");
      showPage("password");
    }

  }, error => {
    setBusy("loginButton", false, "Masuk ke ICUDEX");
    toast(error.message);
  });
}

/* ================= REGISTRASI OTP ================= */

function sendRegisterOtp() {
  const form = $("registerForm");
  if (!form) return;

  const name = form.elements.name.value.trim();
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;

  if (name.length < 2 || !email) {
    toast("Lengkapi nama dan Gmail.");
    return;
  }

  if (!validPassword(password)) {
    toast("Password minimal 10 karakter dan harus mengandung huruf besar, kecil, serta angka.");
    return;
  }

  setBusy(
    "registerOtpButton",
    true,
    "Kirim kode verifikasi",
    "Mengirim OTP..."
  );

  // Registrasi mandiri menggunakan role nurse.
  server("requestRegistrationOtp", [email, name, "nurse"], result => {
    setBusy(
      "registerOtpButton",
      false,
      "Kirim ulang kode verifikasi"
    );

    if ($("registerOtpArea")) {
      $("registerOtpArea").classList.remove("hidden");
    }

    registerOtpSent = true;
    toast(result.message || "Kode OTP dikirim ke Gmail.");

  }, error => {
    setBusy(
      "registerOtpButton",
      false,
      "Kirim kode verifikasi"
    );
    toast(error.message);
  });
}

function submitRegistration(e) {
  e.preventDefault();

  const form = e.currentTarget;

  if (!registerOtpSent) {
    toast("Kirim kode verifikasi terlebih dahulu.");
    return;
  }

  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  const otp = form.elements.otp.value.trim();

  if (!/^\d{6}$/.test(otp)) {
    toast("Masukkan kode OTP 6 digit.");
    return;
  }

  if (!validPassword(password)) {
    toast("Password belum memenuhi ketentuan.");
    return;
  }

  const button = $("registerSubmitButton") ||
    form.querySelector('button[type="submit"]');

  if (button) {
    button.disabled = true;
    button.textContent = "Memverifikasi...";
  }

  server("verifyRegistrationOtp", [email, otp, password], result => {
    if (button) {
      button.disabled = false;
      button.textContent = "Verifikasi dan buat akun";
    }

    toast(result.message || "Pendaftaran berhasil.");

    form.reset();
    registerOtpSent = false;

    $("registerOtpArea")?.classList.add("hidden");

    $("loginEmail").value = email;
    showAuth("login");

  }, error => {
    if (button) {
      button.disabled = false;
      button.textContent = "Verifikasi dan buat akun";
    }

    toast(error.message);
  });
}

/* ================= VERIFIKASI UNDANGAN ================= */

function submitInvite(e) {
  e.preventDefault();

  const form = e.currentTarget;

  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  const otp = form.elements.otp.value.trim();

  if (!validPassword(password)) {
    toast("Password sementara tidak memenuhi ketentuan.");
    return;
  }

  if (!/^\d{6}$/.test(otp)) {
    toast("OTP harus terdiri dari 6 digit.");
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Memverifikasi...";

  server("verifyRegistrationOtp", [email, otp, password], result => {
    button.disabled = false;
    button.textContent = "Verifikasi akun";

    toast(result.message || "Email berhasil diverifikasi.");

    form.reset();
    $("loginEmail").value = email;
    showAuth("login");

  }, error => {
    button.disabled = false;
    button.textContent = "Verifikasi akun";
    toast(error.message);
  });
}

/* ================= LUPA PASSWORD ================= */

function sendResetOtp() {
  const form = $("forgotForm");
  const email = form.elements.email.value.trim();

  if (!email) {
    toast("Masukkan Gmail terlebih dahulu.");
    return;
  }

  setBusy(
    "forgotOtpButton",
    true,
    "Kirim kode pemulihan",
    "Mengirim OTP..."
  );

  server("requestPasswordResetOtp", [email], result => {
    setBusy(
      "forgotOtpButton",
      false,
      "Kirim ulang kode pemulihan"
    );

    $("forgotOtpArea")?.classList.remove("hidden");
    resetOtpSent = true;

    toast(result.message || "Instruksi pemulihan diproses.");

  }, error => {
    setBusy(
      "forgotOtpButton",
      false,
      "Kirim kode pemulihan"
    );
    toast(error.message);
  });
}

function submitForgot(e) {
  e.preventDefault();

  const form = e.currentTarget;

  if (!resetOtpSent) {
    toast("Minta kode pemulihan terlebih dahulu.");
    return;
  }

  const email = form.elements.email.value.trim();
  const otp = form.elements.otp.value.trim();
  const password = form.elements.password.value;
  const confirm = form.elements.confirm.value;

  if (password !== confirm) {
    toast("Konfirmasi password tidak sama.");
    return;
  }

  if (!/^\d{6}$/.test(otp)) {
    toast("Masukkan OTP 6 digit.");
    return;
  }

  if (!validPassword(password)) {
    toast("Password baru belum memenuhi ketentuan.");
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Menyimpan...";

  server("confirmPasswordReset", [email, otp, password], result => {
    button.disabled = false;
    button.textContent = "Simpan password baru";

    toast(result.message || "Password berhasil diperbarui.");

    form.reset();
    resetOtpSent = false;

    $("forgotOtpArea")?.classList.add("hidden");
    $("loginEmail").value = email;

    showAuth("login");

  }, error => {
    button.disabled = false;
    button.textContent = "Simpan password baru";
    toast(error.message);
  });
}

/* ================= APLIKASI UTAMA ================= */

function openApp() {
  if (!currentUser) return;

  $("loginScreen")?.classList.add("hidden");
  $("appScreen")?.classList.remove("hidden");

  $("userName").textContent =
    currentUser.name || currentUser.email;

  $("userRole").textContent = roleLabel(currentUser.role);

  $("dashboardName").textContent =
    currentUser.name || currentUser.email;

  $("dashboardRole").textContent =
    roleLabel(currentUser.role);

  $("userAvatar")?.replaceChildren(
    document.createTextNode(
      String(currentUser.name || currentUser.email)
        .trim().split(/\s+/).slice(0, 2)
        .map(x => x[0] || "").join("").toUpperCase()
    )
  );

  document.querySelectorAll(".admin-only").forEach(element => {
    element.classList.toggle("hidden", !isAdmin());
  });

  loadData();
}

function restoreSession() {
  if (!token) {
    showLogin();
    return;
  }

  server("getAppData", [token], data => {
    if (!data || !data.user) {
      clearSession();
      return;
    }

    currentUser = data.user;
    medicines = data.medicines || [];

    openApp();

  }, () => {
    clearSession();
  });
}

function showLogin() {
  $("appScreen")?.classList.add("hidden");
  $("loginScreen")?.classList.remove("hidden");
  showAuth("login");
}

function clearSession() {
  localStorage.removeItem("icudex_token");

  token = "";
  currentUser = null;
  medicines = [];
  activityRows = [];

  showLogin();

  if ($("loginPassword")) {
    $("loginPassword").value = "";
  }
}

function loadData() {
  if (!token) return;

  server("getAppData", [token], data => {
    if (!data || !data.user) {
      clearSession();
      return;
    }

    currentUser = data.user;
    medicines = data.medicines || [];

    if ($("totalMedicines")) {
      $("totalMedicines").textContent =
        data.total ?? medicines.length;
    }

    renderMedicines();

  }, error => {
    if (/sesi|akun tidak aktif|login kembali/i.test(error.message)) {
      clearSession();
    } else {
      toast(error.message);
    }
  });
}

/* ================= NAVIGASI ================= */

function showPage(page, button) {
  if (
    ["accounts", "activity"].includes(page) &&
    !isAdmin()
  ) {
    toast("Akses khusus administrator.");
    return;
  }

  document.querySelectorAll("main > section").forEach(section => {
    section.classList.add("hidden");
  });

  const target = $("page-" + page);
  if (!target) return;

  target.classList.remove("hidden");

  document.querySelectorAll(".nav-button").forEach(btn => {
    btn.classList.remove("active");
  });

  const active = button ||
    document.querySelector(
      `.nav-button[data-page="${page}"]`
    ) ||
    [...document.querySelectorAll(".nav-button")].find(btn =>
      btn.getAttribute("onclick")?.includes("'" + page + "'")
    );

  if (active) active.classList.add("active");

  if (page === "accounts") loadUsers();
  if (page === "activity") loadActivity();
  if (page === "medicines") loadData();
}

/* ================= DATABASE OBAT ================= */

function medicineComplete(medicine) {
  return [
    medicine.name,
    medicine.category,
    medicine.generic,
    medicine.description,
    medicine.concentration,
    medicine.reference
  ].every(value => String(value || "").trim());
}

function renderMedicines() {
  const search = (
    $("medicineSearch")?.value || ""
  ).toLowerCase().trim();

  const list = medicines.filter(m =>
    [
      m.id, m.name, m.category, m.generic,
      m.description, m.concentration, m.reference
    ].join(" ").toLowerCase().includes(search)
  );

  const box = $("medicineList");
  if (!box) return;

  if (!list.length) {
    box.innerHTML =
      "<div class='card'>Obat tidak ditemukan atau belum tersedia untuk role Anda.</div>";
    return;
  }

  box.innerHTML = list.map(m => {
    const complete = medicineComplete(m);

    const statusClass =
      m.status === "Terverifikasi" ? "green" :
      m.status === "Ditolak" ? "red" : "orange";

    const actions = isAdmin() ? `
      <div class="actions">
        <button class="smallbtn secondary"
          onclick="editMedicine('${esc(m.id)}')">
          Edit
        </button>

        <button class="smallbtn success"
          ${complete ? "" : "disabled"}
          onclick="verifyMed('${esc(m.id)}','Terverifikasi')">
          Verifikasi
        </button>

        <button class="smallbtn danger"
          onclick="verifyMed('${esc(m.id)}','Ditolak')">
          Tolak
        </button>
      </div>
    ` : "";

    return `
      <article class="medcard">
        <span class="badge">${esc(m.category || "-")}</span>
        <h3>${esc(m.name)}</h3>
        <small>ID: ${esc(m.id)}</small>

        <p><b>Generik:</b> ${esc(m.generic || "-")}</p>
        <p><b>Konsentrasi:</b> ${esc(m.concentration || "-")}</p>
        <p>${esc(m.description || "Belum ada deskripsi.")}</p>
        <p><b>Referensi:</b> ${esc(m.reference || "Belum tersedia")}</p>

        <span class="badge ${statusClass}">
          ${esc(m.status || "Perlu Verifikasi")}
        </span>

        ${isAdmin() && !complete
          ? "<p class='muted'>Data wajib belum lengkap. Verifikasi belum dapat dilakukan.</p>"
          : ""}

        ${actions}
      </article>
    `;
  }).join("");
}

function editMedicine(id) {
  if (!isAdmin()) {
    toast("Akses khusus administrator.");
    return;
  }

  const medicine = medicines.find(m => String(m.id) === String(id));
  if (!medicine) {
    toast("Data obat tidak ditemukan.");
    return;
  }

  const form = $("medicineForm");
  if (!form) return;

  editingMedicineId = id;

  form.elements.name.value = medicine.name || "";
  form.elements.category.value = medicine.category || "";
  form.elements.generic.value = medicine.generic || "";
  form.elements.concentration.value = medicine.concentration || "";
  form.elements.description.value = medicine.description || "";
  form.elements.reference.value = medicine.reference || "";

  const button = form.querySelector("button[type='submit']");
  if (button) button.textContent = "Perbarui obat";

  form.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}

function resetMedicineForm() {
  const form = $("medicineForm");
  if (!form) return;

  form.reset();
  editingMedicineId = null;

  const button = form.querySelector("button[type='submit']");
  if (button) button.textContent = "Simpan obat";
}

function submitMedicine(e) {
  e.preventDefault();

  if (!isAdmin()) {
    toast("Akses khusus administrator.");
    return;
  }

  const form = e.currentTarget;

  const data = {
    name: form.elements.name.value.trim(),
    category: form.elements.category.value.trim(),
    generic: form.elements.generic.value.trim(),
    concentration: form.elements.concentration.value.trim(),
    description: form.elements.description.value.trim(),
    reference: form.elements.reference.value.trim()
  };

  if (!medicineComplete(data)) {
    toast("Lengkapi nama, kategori, generik, konsentrasi, deskripsi, dan referensi.");
    return;
  }

  const editingId = editingMedicineId;

  const action = editingId ? "updateMedicine" : "addMedicine";
  const args = editingId
    ? [token, editingId, data]
    : [token, data];

  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  button.textContent = "Menyimpan...";

  server(action, args, result => {
    button.disabled = false;

    toast(result.message || "Data obat berhasil disimpan.");

    resetMedicineForm();
    loadData();

  }, error => {
    button.disabled = false;
    button.textContent = editingId ? "Perbarui obat" : "Simpan obat";
    toast(error.message);
  });
}

function verifyMed(id, status) {
  if (!isAdmin()) {
    toast("Akses khusus administrator.");
    return;
  }

  const medicine = medicines.find(m => String(m.id) === String(id));
  if (!medicine) {
    toast("Data obat tidak ditemukan.");
    return;
  }

  if (status === "Terverifikasi" && !medicineComplete(medicine)) {
    toast("Data wajib obat belum lengkap.");
    return;
  }

  const note = prompt(
    status === "Terverifikasi"
      ? "Masukkan catatan pemeriksaan/verifikasi (minimal 5 karakter):"
      : "Masukkan alasan penolakan (minimal 5 karakter):"
  );

  if (note === null) return;

  if (note.trim().length < 5) {
    toast("Catatan minimal 5 karakter.");
    return;
  }

  if (!confirm("Konfirmasi perubahan status menjadi " + status + "?")) {
    return;
  }

  server("verifyMedicine", [token, id, status, note.trim()], result => {
    toast(result.message || "Status obat diperbarui.");
    loadData();
  });
}

/* ================= KALKULATOR ================= */

function calculateRate() {
  const volume = Number($("calcVolume").value);
  const duration = Number($("calcTime").value);

  if (
    !Number.isFinite(volume) ||
    !Number.isFinite(duration) ||
    volume <= 0 ||
    duration <= 0 ||
    volume > 1000000 ||
    duration > 10000
  ) {
    toast("Masukkan volume dan durasi yang valid.");
    return;
  }

  const button = document.querySelector(
    "#page-calculator button[onclick='calculateRate()']"
  );

  if (button) {
    button.disabled = true;
    button.textContent = "Menghitung...";
  }

  server("calculateFlowRate", [token, volume, duration], result => {
    if (button) {
      button.disabled = false;
      button.textContent = "Hitung laju volume";
    }

    const box = $("calcResult");

    box.innerHTML = `
      <b>Hasil perhitungan</b><br>
      Total volume: ${esc(result.volumeMl)} mL<br>
      Durasi: ${esc(result.durationHours)} jam<br>
      <strong style="font-size:25px;color:#087b79">
        ${esc(result.mlPerHour)} mL/jam
      </strong>
      <p>${esc(result.warning)}</p>
    `;

    box.classList.remove("hidden");

  }, error => {
    if (button) {
      button.disabled = false;
      button.textContent = "Hitung laju volume";
    }
    toast(error.message);
  });
}

/* ================= PENGELOLAAN AKUN ================= */

function submitAccount(e) {
  e.preventDefault();

  if (!isAdmin()) {
    toast("Akses khusus administrator.");
    return;
  }

  const form = e.currentTarget;

  const data = {
    name: form.elements.name.value.trim(),
    email: form.elements.email.value.trim(),
    role: form.elements.role.value,
    password: form.elements.password.value
  };

  if (data.role !== "nurse" && data.role !== "doctor") {
    toast("Administrator hanya dapat membuat akun Perawat atau Dokter.");
    return;
  }

  if (!validPassword(data.password)) {
    toast("Password minimal 10 karakter, huruf besar, kecil, dan angka.");
    return;
  }

  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  button.textContent = "Membuat akun...";

  server("createUser", [token, data], result => {
    button.disabled = false;
    button.textContent = "Buat akun";

    toast(result.message || "Akun dibuat. OTP dikirim ke Gmail.");

    form.reset();
    loadUsers();

  }, error => {
    button.disabled = false;
    button.textContent = "Buat akun";
    toast(error.message);
  });
}

function loadUsers() {
  if (!isAdmin()) return;

  const box = $("accountList");
  if (!box) return;

  box.textContent = "Memuat data pengguna...";

  server("getUsers", [token], users => {
    if (!users || !users.length) {
      box.innerHTML = "<div class='card'>Belum ada pengguna.</div>";
      return;
    }

    box.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Nama / Email</th>
            <th>Role</th>
            <th>Verifikasi</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${users.map(u => {
            const verified = !!u.emailVerified;
            const canActivate = verified && u.status !== "Aktif";

            return `
              <tr>
                <td>
                  <b>${esc(u.name)}</b><br>
                  <small>${esc(u.email)}</small>
                </td>

                <td>${esc(roleLabel(u.role))}</td>

                <td>
                  <span class="badge ${verified ? "green" : "orange"}">
                    ${verified ? "Terverifikasi" : "Belum verifikasi"}
                  </span>
                </td>

                <td>
                  <span class="badge ${
                    u.status === "Aktif" ? "green" :
                    ["Nonaktif", "Ditolak"].includes(u.status) ? "red" : "orange"
                  }">
                    ${esc(u.status)}
                  </span>
                </td>

                <td>
                  <div class="actions">
                    ${canActivate ? `
                      <button class="smallbtn success"
                        onclick="changeUserStatus('${esc(u.email)}','Aktif')">
                        Aktifkan
                      </button>
                    ` : ""}

                    ${u.status === "Aktif" && u.email !== currentUser.email ? `
                      <button class="smallbtn danger"
                        onclick="changeUserStatus('${esc(u.email)}','Nonaktif')">
                        Nonaktifkan
                      </button>
                    ` : ""}

                    ${u.email !== currentUser.email ? `
                      <button class="smallbtn secondary"
                        onclick="adminResetPassword('${esc(u.email)}')">
                        Reset password
                      </button>
                    ` : ""}
                  </div>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;

  }, error => {
    box.textContent = error.message;
  });
}

function changeUserStatus(email, status) {
  if (!isAdmin()) return;

  if (!confirm(
    "Ubah status akun " + email + " menjadi " + status + "?"
  )) return;

  server("setUserStatus", [token, email, status], result => {
    toast(result.message || "Status akun diperbarui.");
    loadUsers();
  });
}

function adminResetPassword(email) {
  if (!isAdmin()) return;

  const password = prompt(
    "Masukkan password sementara baru (minimal 10 karakter, huruf besar, kecil, dan angka):"
  );

  if (password === null || password === "") return;

  if (!validPassword(password)) {
    toast("Password belum memenuhi ketentuan.");
    return;
  }

  server("resetUserPassword", [token, email, password], result => {
    toast(result.message || "Password berhasil direset.");
    loadUsers();
  });
}

/* ================= RIWAYAT AKTIVITAS ================= */

function loadActivity() {
  if (!isAdmin()) return;

  const box = $("activityList");
  if (!box) return;

  box.textContent = "Memuat aktivitas...";

  server("getActivity", [token, { limit: 500 }], logs => {
    activityRows = logs || [];
    renderActivity();
  }, error => {
    box.textContent = error.message;
  });
}

function renderActivity() {
  const box = $("activityList");
  if (!box) return;

  const search = (
    $("activitySearch")?.value || ""
  ).toLowerCase().trim();

  const logs = activityRows.filter(log =>
    [
      log.email, log.activity, log.detail
    ].join(" ").toLowerCase().includes(search)
  );

  if (!logs.length) {
    box.innerHTML = "<div class='card'>Belum ada aktivitas yang cocok.</div>";
    return;
  }

  box.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Waktu</th>
          <th>Pengguna</th>
          <th>Aktivitas</th>
          <th>Detail</th>
        </tr>
      </thead>
      <tbody>
        ${logs.map(log => `
          <tr>
            <td>${esc(formatDate(log.time))}</td>
            <td>${esc(log.email)}</td>
            <td>${esc(log.activity)}</td>
            <td>${esc(log.detail)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

/* ================= GANTI PASSWORD ================= */

function submitPassword(e) {
  e.preventDefault();

  const form = e.currentTarget;

  const oldPassword = form.elements.oldPassword.value;
  const newPassword = form.elements.newPassword.value;
  const confirmPassword = form.elements.confirmPassword.value;

  if (newPassword !== confirmPassword) {
    toast("Password baru dan konfirmasi tidak sama.");
    return;
  }

  if (!validPassword(newPassword)) {
    toast("Password minimal 10 karakter dan harus mengandung huruf besar, kecil, serta angka.");
    return;
  }

  if (oldPassword === newPassword) {
    toast("Password baru harus berbeda dari password lama.");
    return;
  }

  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  button.textContent = "Menyimpan...";

  server("changePassword", [token, oldPassword, newPassword], result => {
    button.disabled = false;
    button.textContent = "Ganti password";

    form.reset();
    toast(result.message || "Password berhasil diganti.");

  }, error => {
    button.disabled = false;
    button.textContent = "Ganti password";
    toast(error.message);
  });
}

/* ================= LOGOUT ================= */

function logout() {
  if (!token) {
    clearSession();
    return;
  }

  if (!confirm("Keluar dari ICUDEX?")) return;

  server("logoutUser", [token], result => {
    toast(result.message || "Anda telah keluar.");
    clearSession();
  }, () => {
    clearSession();
  });
}

/* ================= INISIALISASI ================= */

function initializeApp() {
  ensureInvitePanel();

  $("loginForm")?.addEventListener("submit", submitLogin);
  $("registerForm")?.addEventListener("submit", submitRegistration);
  $("forgotForm")?.addEventListener("submit", submitForgot);
  $("medicineForm")?.addEventListener("submit", submitMedicine);
  $("accountForm")?.addEventListener("submit", submitAccount);
  $("passwordForm")?.addEventListener("submit", submitPassword);

  $("medicineSearch")?.addEventListener("input", renderMedicines);
  $("activitySearch")?.addEventListener("input", renderActivity);

  // Hilangkan pilihan role admin dari formulir pembuatan akun staf.
  const roleSelect = $("accountForm")?.elements.role;
  if (roleSelect) {
    [...roleSelect.options].forEach(option => {
      if (option.value === "admin") option.remove();
    });
  }

  restoreSession();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeApp);
} else {
  initializeApp();
}
