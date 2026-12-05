"use strict";

/**
 * =====================================================
 * ICUDEX | EXTRAVA CARE
 * SECURE API BRIDGE
 *
 * Frontend -> Vercel -> Google Apps Script
 *
 * Required Environment Variables:
 * ICUDEX_GAS_URL
 * ICUDEX_BRIDGE_SECRET
 * =====================================================
 */

const CONFIG = Object.freeze({
  MAX_BODY_SIZE: 128 * 1024,
  MAX_ARGUMENTS: 10,
  REQUEST_TIMEOUT: 25000,
  MAX_RESPONSE_SIZE: 1024 * 1024
});

/* ================= ALLOWED ACTIONS ================= */

const ALLOWED_ACTIONS = new Set([
  "loginUser",
  "logoutUser",
  "getAppData",
  "getCurrentUser",

  "requestRegistrationOtp",
  "verifyRegistrationOtp",

  "requestPasswordResetOtp",
  "confirmPasswordReset",

  "changePassword",

  "getUsers",
  "createUser",
  "setUserStatus",
  "resetUserPassword",

  "addMedicine",
  "updateMedicine",
  "verifyMedicine",

  "getActivity",

  "calculateFlowRate",
  "calculateInfusion",

  "getSystemStatus"
]);

/* ================= RESPONSE HELPERS ================= */

function sendJson(res, status, payload) {
  return res.status(status).json(payload);
}

function setSecurityHeaders(res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
}

/* ================= REQUEST VALIDATION ================= */

function validateMethod(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    sendJson(res, 405, {
      success: false,
      error: "Metode permintaan tidak diizinkan."
    });

    return false;
  }

  return true;
}

function getRequestBody(req) {
  let body = req.body;

  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw new Error("Format JSON permintaan tidak valid.");
    }
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw new Error("Format permintaan tidak valid.");
  }

  const serialized = JSON.stringify(body);

  if (
    !serialized ||
    Buffer.byteLength(serialized, "utf8") > CONFIG.MAX_BODY_SIZE
  ) {
    throw new Error("Ukuran data permintaan terlalu besar.");
  }

  return body;
}

/* ================= ENVIRONMENT VALIDATION ================= */

function getConfiguration() {
  const gasUrl = process.env.ICUDEX_GAS_URL;
  const bridgeSecret = process.env.ICUDEX_BRIDGE_SECRET;

  if (!gasUrl || !bridgeSecret) {
    throw new Error(
      "Konfigurasi backend ICUDEX belum lengkap. Periksa Environment Variables Vercel."
    );
  }

  if (bridgeSecret.length < 32) {
    throw new Error(
      "Konfigurasi keamanan bridge tidak memenuhi ketentuan."
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(gasUrl);
  } catch {
    throw new Error("URL Google Apps Script tidak valid.");
  }

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "script.google.com" ||
    !parsedUrl.pathname.startsWith("/macros/s/") ||
    !parsedUrl.pathname.endsWith("/exec") ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    throw new Error(
      "URL Google Apps Script tidak sesuai format deployment."
    );
  }

  return {
    gasUrl: parsedUrl.toString(),
    bridgeSecret
  };
}

/* ================= ACTION VALIDATION ================= */

function validateAction(body) {
  const action = String(body.action || "").trim();

  if (!action || action.length > 80) {
    throw new Error("Nama fungsi API tidak valid.");
  }

  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error("Permintaan API tidak dikenal.");
  }

  const args = body.args;

  if (!Array.isArray(args)) {
    throw new Error("Parameter permintaan harus berupa array.");
  }

  if (args.length > CONFIG.MAX_ARGUMENTS) {
    throw new Error("Jumlah parameter melebihi batas.");
  }

  return {
    action,
    args
  };
}

/* ================= BACKEND REQUEST ================= */

async function callGoogleAppsScript(
  gasUrl,
  bridgeSecret,
  action,
  args
) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, CONFIG.REQUEST_TIMEOUT);

  try {
    const response = await fetch(gasUrl, {
      method: "POST",

      redirect: "follow",

      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },

      body: JSON.stringify({
        secret: bridgeSecret,
        action: action,
        args: args
      }),

      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(
        "Google Apps Script gagal memproses permintaan."
      );
    }

    const contentLength = Number(
      response.headers.get("content-length") || 0
    );

    if (contentLength > CONFIG.MAX_RESPONSE_SIZE) {
      throw new Error("Respons backend terlalu besar.");
    }

    const responseText = await response.text();

    if (
      Buffer.byteLength(responseText, "utf8") >
      CONFIG.MAX_RESPONSE_SIZE
    ) {
      throw new Error("Ukuran respons backend melebihi batas.");
    }

    let result;

    try {
      result = JSON.parse(responseText);
    } catch {
      throw new Error(
        "Backend tidak mengembalikan JSON yang valid. Periksa deployment Google Apps Script."
      );
    }

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Struktur respons backend tidak valid.");
    }

    if (result.success !== true) {
      return {
        success: false,
        error:
          typeof result.error === "string"
            ? result.error
            : "Permintaan backend gagal."
      };
    }

    return {
      success: true,
      data: result.data
    };

  } catch (error) {

    if (error.name === "AbortError") {
      throw new Error(
        "Koneksi ke backend mengalami timeout. Silakan coba kembali."
      );
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

/* ================= MAIN HANDLER ================= */

module.exports = async function handler(req, res) {

  setSecurityHeaders(res);

  // 1. Validasi metode

  if (!validateMethod(req, res)) {
    return;
  }

  try {

    // 2. Ambil konfigurasi

    const config = getConfiguration();

    // 3. Validasi data masuk

    const body = getRequestBody(req);

    // 4. Validasi action dan parameter

    const { action, args } = validateAction(body);

    // 5. Hubungkan dengan Google Apps Script

    const result = await callGoogleAppsScript(
      config.gasUrl,
      config.bridgeSecret,
      action,
      args
    );

    // 6. Tangani kegagalan aplikasi

    if (!result.success) {
      return sendJson(res, 400, {
        success: false,
        error: result.error
      });
    }

    // 7. Respons sukses

    return sendJson(res, 200, {
      success: true,
      data: result.data
    });

  } catch (error) {

    console.error(
      "ICUDEX BRIDGE ERROR:",
      error.message
    );

    const message = error.message || "";

    let status = 500;

    if (
      message.includes("tidak valid") ||
      message.includes("tidak dikenal") ||
      message.includes("melebihi batas") ||
      message.includes("terlalu besar")
    ) {
      status = 400;
    }

    return sendJson(res, status, {
      success: false,
      error: message || "Terjadi kesalahan pada server ICUDEX."
    });
  }
};
