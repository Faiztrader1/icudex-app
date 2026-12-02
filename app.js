"use strict";

/* ==========================================
   ICUDEX - FRONTEND APPLICATION
   GitHub + Vercel + Google Apps Script
========================================== */

let token = localStorage.getItem("icudex_token") || "";
let currentUser = null;
let medicines = [];
let editingMedicineId = null;
let registerOtpSent = false;
let resetOtpSent = false;

const API_ENDPOINT = "/api/bridge";

/* ---------- UTILITAS ---------- */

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
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.style.display = "block";
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => {
    el.style.display = "none";
  }, 4500);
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
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "Koneksi ke server gagal."
        );
      }

      return result.data;
    })
    .then(data => {
      if (onSuccess) onSuccess(data);
    })
    .catch(error => {
      if (onFailure) {
        onFailure(error);
      } else {
        toast(error.message);
      }
    });
}

function setBusy(id, busy, label) {
  const button = document.getElementById(id);
  if (!button) return;

  button.disabled = busy;

  if (label) {
    button.textContent = busy ? "Memproses..." : label;
  }
}

/* ---------- LOGIN DAN REGISTRASI ---------- */

function showAuth(which) {
  ["login", "register", "forgot"].forEach(name => {
    const panel = document.getElementById(name + "Panel");
    if (panel) {
      panel.classList.toggle("hidden", name !== which);
    }
  });
}

document.getElementById("loginForm")
  .addEventListener("submit", function(e) {
    e.preventDefault();

    const button = document.getElementById("loginButton");
    button.disabled = true;
    button.textContent = "Memeriksa...";

    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;

    server("loginUser", [email, password], result => {
      button.disabled = false;
      button.textContent = "Masuk ke ICUDEX";

      token = result.token;
      currentUser = result.user;

      localStorage.setItem("icudex_token", token);

      openApp();

      if (result.mustChangePassword) {
        toast("Silakan ganti password sementara Anda.");
        showPage("password");
      }
    }, error => {
      button.disabled = false;
      button.textContent = "Masuk ke ICUDEX";
      toast(error.message);
    });
});

/* ---------- OTP PENDAFTARAN ---------- */

function sendRegisterOtp() {
  const form = document.getElementById("registerForm");

  const name = form.elements.name.value.trim();
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;

  if (!name || !email || password.length < 10) {
    toast("Lengkapi nama, Gmail, dan password minimal 10 karakter.");
    return;
  }

  setBusy("registerOtpButton", true, "Kirim kode verifikasi");

  server("requestRegistrationOtp", [email, name, "nurse"], result => {
    setBusy("registerOtpButton", false, "Kirim ulang kode verifikasi");

    document.getElementById("registerOtpArea")
      .classList.remove("hidden");

    registerOtpSent = true;
    toast(result.message || "Kode OTP berhasil dikirim.");
  }, error => {
    setBusy("registerOtpButton", false, "Kirim kode verifikasi");
    toast(error.message);
  });
}

document.getElementById("registerForm")
  .addEventListener("submit", function(e) {
    e.preventDefault();

    const form = e.currentTarget;

    if (!registerOtpSent) {
      toast("Minta kode verifikasi terlebih dahulu.");
      return;
    }

    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    const otp = form.elements.otp.value.trim();

    if (!/^\d{6}$/.test(otp)) {
      toast("Masukkan OTP 6 digit.");
      return;
    }

    server("verifyRegistrationOtp", [email, otp, password], result => {
      toast(result.message || "Pendaftaran selesai.");

      form.reset();
      registerOtpSent = false;

      document.getElementById("registerOtpArea")
        .classList.add("hidden");

      document.getElementById("loginEmail").value = email;
      showAuth("login");
    });
});

/* ---------- LUPA PASSWORD ---------- */

function sendResetOtp() {
  const form = document.getElementById("forgotForm");
  const email = form.elements.email.value.trim();

  if (!email) {
    toast("Masukkan Gmail terlebih dahulu.");
    return;
  }

  setBusy("forgotOtpButton", true, "Kirim kode pemulihan");

  server("requestPasswordResetOtp", [email], result => {
    setBusy("forgotOtpButton", false, "Kirim ulang kode pemulihan");

    document.getElementById("forgotOtpArea")
      .classList.remove("hidden");

    resetOtpSent = true;
    toast(result.message);
  }, error => {
    setBusy("forgotOtpButton", false, "Kirim kode pemulihan");
    toast(error.message);
  });
}

document.getElementById("forgotForm")
  .addEventListener("submit", function(e) {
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

    server("confirmPasswordReset", [email, otp, password], result => {
      toast(result.message);

      form.reset();
      resetOtpSent = false;

      document.getElementById("forgotOtpArea")
        .classList.add("hidden");

      showAuth("login");
    });
});

/* ---------- APLIKASI UTAMA ---------- */

function openApp() {
  if (!currentUser) return;

  document.getElementById("loginScreen")
    .classList.add("hidden");

  document.getElementById("appScreen")
    .classList.remove("hidden");

  document.getElementById("userName").textContent =
    currentUser.name;

  const roleName = {
    admin: "Administrator",
    nurse: "Perawat",
    doctor: "Dokter"
  };

  document.getElementById("userRole").textContent =
    roleName[currentUser.role] || currentUser.role;

  document.getElementById("dashboardName").textContent =
    currentUser.name;

  document.getElementById("dashboardRole").textContent =
    roleName[currentUser.role] || currentUser.role;

  document.querySelectorAll(".admin-only").forEach(element => {
    element.classList.toggle(
      "hidden",
      currentUser.role !== "admin"
    );
  });

  loadData();
}

function restoreSession() {
  if (!token) return;

  server("getAppData", [token], data => {
    currentUser = data.user;
    medicines = data.medicines || [];
    openApp();
  }, error => {
    localStorage.removeItem("icudex_token");
    token = "";
  });
}

function loadData() {
  server("getAppData", [token], data => {
    currentUser = data.user;
    medicines = data.medicines || [];

    document.getElementById("totalMedicines").textContent =
      data.total ?? medicines.length;

    renderMedicines();
  });
}

/* ---------- NAVIGASI ---------- */

function showPage(page, button) {
  if (
    (page === "accounts" || page === "activity") &&
    currentUser?.role !== "admin"
  ) {
    toast("Akses khusus administrator.");
    return;
  }

  document.querySelectorAll("main > section").forEach(section => {
    section.classList.add("hidden");
  });

  const target = document.getElementById("page-" + page);
  if (!target) return;

  target.classList.remove("hidden");

  document.querySelectorAll(".nav-button").forEach(btn => {
    btn.classList.remove("active");
  });

  if (button) {
    button.classList.add("active");
  } else {
    const nav = [...document.querySelectorAll(".nav-button")]
      .find(btn =>
        btn.getAttribute("onclick")?.includes("'" + page + "'")
      );

    if (nav) nav.classList.add("active");
  }

  if (page === "accounts") loadUsers();
  if (page === "activity") loadActivity();
  if (page === "medicines") loadData();
}

/* ---------- DATABASE OBAT ---------- */

function renderMedicines() {
  const search = (
    document.getElementById("medicineSearch")?.value || ""
  ).toLowerCase();

  const list = medicines.filter(m =>
    [m.name, m.category, m.generic, m.description]
      .join(" ")
      .toLowerCase()
      .includes(search)
  );

  const box = document.getElementById("medicineList");

  if (!list.length) {
    box.innerHTML =
      "<div class='card'>Obat tidak ditemukan atau belum tersedia.</div>";
    return;
  }

  box.innerHTML = list.map(m => {
    const statusClass =
      m.status === "Terverifikasi" ? "green" :
      m.status === "Ditolak" ? "red" : "orange";

    let actions = "";

    if (currentUser.role === "admin") {
      actions = `
        <div class="actions">
          <button class="smallbtn secondary"
            onclick="editMedicine('${esc(m.id)}')">Edit</button>
          <button class="smallbtn success"
            onclick="verifyMed('${esc(m.id)}','Terverifikasi')">
            Verifikasi
          </button>
          <button class="smallbtn danger"
            onclick="verifyMed('${esc(m.id)}','Ditolak')">
            Tolak
          </button>
        </div>`;
    }

    return `
      <article class="medcard">
        <span class="badge">${esc(m.category)}</span>
        <h3>${esc(m.name)}</h3>
        <p><b>Generik:</b> ${esc(m.generic || "-")}</p>
        <p><b>Konsentrasi:</b> ${esc(m.concentration || "-")}</p>
        <p>${esc(m.description || "Belum ada deskripsi.")}</p>
        <p><b>Referensi:</b> ${esc(m.reference || "Belum dicantumkan")}</p>
        <span class="badge ${statusClass}">${esc(m.status)}</span>
        ${actions}
      </article>`;
  }).join("");
}

function editMedicine(id) {
  if (currentUser.role !== "admin") {
    toast("Akses khusus administrator.");
    return;
  }

  const medicine = medicines.find(m => m.id === id);
  if (!medicine) return;

  editingMedicineId = id;

  const form = document.getElementById("medicineForm");

  form.elements.name.value = medicine.name || "";
  form.elements.category.value = medicine.category || "";
  form.elements.generic.value = medicine.generic || "";
  form.elements.concentration.value = medicine.concentration || "";
  form.elements.description.value = medicine.description || "";
  form.elements.reference.value = medicine.reference || "";

  form.querySelector("button[type='submit']").textContent =
    "Perbarui obat";

  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function verifyMed(id, status) {
  if (currentUser.role !== "admin") {
    toast("Akses khusus administrator.");
    return;
  }

  if (!confirm("Ubah status obat menjadi " + status + "?")) return;

  server("verifyMedicine", [token, id, status], result => {
    toast(result.message);
    loadData();
  });
}

document.getElementById("medicineForm")
  .addEventListener("submit", function(e) {
    e.preventDefault();

    if (currentUser?.role !== "admin") {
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

    if (!data.name || !data.category) {
      toast("Nama dan kategori obat wajib diisi.");
      return;
    }

    const action = editingMedicineId
      ? "updateMedicine"
      : "addMedicine";

    const args = editingMedicineId
      ? [token, editingMedicineId, data]
      : [token, data];

    server(action, args, result => {
      toast(result.message);

      form.reset();
      editingMedicineId = null;

      form.querySelector("button[type='submit']").textContent =
        "Simpan obat";

      loadData();
    });
});

/* ---------- KALKULATOR VOLUME ---------- */

function calculateRate() {
  const volume = Number(
    document.getElementById("calcVolume").value
  );

  const duration = Number(
    document.getElementById("calcTime").value
  );

  if (
    !Number.isFinite(volume) ||
    !Number.isFinite(duration) ||
    volume <= 0 ||
    duration <= 0
  ) {
    toast("Volume dan durasi harus lebih besar dari nol.");
    return;
  }

  server("calculateFlowRate", [token, volume, duration], result => {
    const box = document.getElementById("calcResult");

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
  });
}

/* ---------- PENGELOLAAN AKUN ADMIN ---------- */

function loadUsers() {
  if (currentUser?.role !== "admin") return;

  server("getUsers", [token], users => {
    const box = document.getElementById("accountList");

    if (!users.length) {
      box.textContent = "Belum ada pengguna.";
      return;
    }

    box.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Nama / Email</th>
            <th>Role</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${users.map(u => `
            <tr>
              <td>
                <b>${esc(u.name)}</b><br>
                ${esc(u.email)}
              </td>
              <td>${esc(u.role)}</td>
              <td>${esc(u.status)}</td>
              <td>
                <div class="actions">
                  <button class="smallbtn success"
                    onclick="changeUserStatus('${esc(u.email)}','Aktif')">
                    Aktifkan
                  </button>
                  <button class="smallbtn secondary"
                    onclick="changeUserStatus('${esc(u.email)}','Nonaktif')">
                    Nonaktifkan
                  </button>
                  <button class="smallbtn danger"
                    onclick="adminResetPassword('${esc(u.email)}')">
                    Reset password
                  </button>
                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>`;
  });
}

document.getElementById("accountForm")
  .addEventListener("submit", function(e) {
    e.preventDefault();

    if (currentUser?.role !== "admin") return;

    const form = e.currentTarget;

    const data = {
      name: form.elements.name.value.trim(),
      email: form.elements.email.value.trim(),
      role: form.elements.role.value,
      password: form.elements.password.value
    };

    server("createUser", [token, data], result => {
      toast(result.message);
      form.reset();
      loadUsers();
    });
});

function changeUserStatus(email, status) {
  if (currentUser?.role !== "admin") return;

  if (!confirm("Ubah status akun " + email + " menjadi " + status + "?")) {
    return;
  }

  server("setUserStatus", [token, email, status], result => {
    toast(result.message);
    loadUsers();
  });
}

function adminResetPassword(email) {
  if (currentUser?.role !== "admin") return;

  const password = prompt(
    "Masukkan password sementara baru (minimal 10 karakter, huruf besar, kecil, dan angka):"
  );

  if (!password) return;

  server("resetUserPassword", [token, email, password], result => {
    toast(result.message);
    loadUsers();
  });
}

/* ---------- RIWAYAT AKTIVITAS ---------- */

function loadActivity() {
  if (currentUser?.role !== "admin") return;

  server("getActivity", [token, { limit: 200 }], logs => {
    const box = document.getElementById("activityList");

    if (!logs.length) {
      box.textContent = "Belum ada aktivitas.";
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
      </table>`;
  });
}

function formatDate(value) {
  if (!value) return "-";

  const date = new Date(value);

  if (isNaN(date.getTime())) return String(value);

  return date.toLocaleString("id-ID");
}

/* ---------- GANTI PASSWORD ---------- */

document.getElementById("passwordForm")
  .addEventListener("submit", function(e) {
    e.preventDefault();

    const form = e.currentTarget;

    const oldPassword = form.elements.oldPassword.value;
    const newPassword = form.elements.newPassword.value;
    const confirmPassword = form.elements.confirmPassword.value;

    if (newPassword !== confirmPassword) {
      toast("Password baru dan konfirmasi tidak sama.");
      return;
    }

    server("changePassword", [
      token,
      oldPassword,
      newPassword
    ], result => {
      toast(result.message);
      form.reset();
    });
});

/* ---------- LOGOUT ---------- */

function logout() {
  if (!token) {
    clearSession();
    return;
  }

  server("logoutUser", [token], result => {
    toast(result.message || "Anda telah keluar.");
    clearSession();
  }, error => {
    clearSession();
  });
}

function clearSession() {
  localStorage.removeItem("icudex_token");

  token = "";
  currentUser = null;
  medicines = [];

  document.getElementById("appScreen")
    .classList.add("hidden");

  document.getElementById("loginScreen")
    .classList.remove("hidden");

  document.getElementById("loginPassword").value = "";
  showAuth("login");
}

/* ---------- MULAI APLIKASI ---------- */

document.addEventListener("DOMContentLoaded", () => {
  restoreSession();
});
