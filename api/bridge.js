/**
 * EXTRAVA CARE / ICUDEX
 * Vercel Serverless Function
 * File location: api/bridge.js
 *
 * Vercel Environment Variables:
 *   ICUDEX_GAS_URL       = Google Apps Script Web App URL ending in /exec
 *   ICUDEX_BRIDGE_SECRET = same secret stored in Apps Script Script Properties
 *
 * Frontend request: { "action": "loginUser", "args": ["email", "password"] }
 * Apps Script request: { secret, action, args }
 */
"use strict";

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

const MAX_BODY_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 25000;

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(payload));
}

function parseBodyObject(body) {
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
    return body;
  }
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch (_) {
      throw new Error("Format JSON permintaan tidak valid.");
    }
  }
  return null;
}

function readStreamBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;
    let finished = false;

    req.on("data", chunk => {
      if (finished) return;
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        finished = true;
        reject(new Error("Ukuran permintaan terlalu besar."));
        return;
      }
      raw += chunk.toString("utf8");
    });

    req.on("end", () => {
      if (finished) return;
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        reject(new Error("Format JSON permintaan tidak valid."));
      }
    });

    req.on("error", error => {
      if (!finished) reject(error);
    });
  });
}

async function getRequestBody(req) {
  // Vercel may provide a parsed body; otherwise read the request stream.
  const parsed = parseBodyObject(req.body);
  if (parsed) return parsed;

  const raw = await readStreamBody(req);
  const normalized = parseBodyObject(raw);
  if (!normalized) throw new Error("Isi permintaan tidak ditemukan.");
  return normalized;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, {
      success: false,
      error: "Metode tidak diizinkan. Gunakan POST."
    });
  }

  const gasUrl = String(process.env.ICUDEX_GAS_URL || "").trim();
  const bridgeSecret = String(process.env.ICUDEX_BRIDGE_SECRET || "");

  if (!gasUrl || !bridgeSecret) {
    return sendJson(res, 500, {
      success: false,
      error: "Konfigurasi server belum lengkap. Periksa ICUDEX_GAS_URL dan ICUDEX_BRIDGE_SECRET di Vercel."
    });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(gasUrl);
  } catch (_) {
    return sendJson(res, 500, {
      success: false,
      error: "ICUDEX_GAS_URL bukan URL yang valid."
    });
  }

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "script.google.com" ||
    !parsedUrl.pathname.endsWith("/exec")
  ) {
    return sendJson(res, 500, {
      success: false,
      error: "ICUDEX_GAS_URL harus berupa URL HTTPS Google Apps Script Web App yang berakhir dengan /exec."
    });
  }

  let body;
  try {
    body = await getRequestBody(req);
  } catch (error) {
    return sendJson(res, 400, {
      success: false,
      error: error && error.message ? error.message : "Permintaan tidak dapat dibaca."
    });
  }

  const action = typeof body.action === "string" ? body.action.trim() : "";
  const args = body.args;

  if (!ALLOWED_ACTIONS.has(action)) {
    return sendJson(res, 400, {
      success: false,
      error: "Aksi API tidak dikenal atau tidak diizinkan."
    });
  }

  if (!Array.isArray(args) || args.length > 12) {
    return sendJson(res, 400, {
      success: false,
      error: "Parameter API harus berupa array yang valid."
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const upstream = await fetch(gasUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        secret: bridgeSecret,
        action,
        args
      }),
      redirect: "follow",
      signal: controller.signal
    });

    const responseText = await upstream.text();
    let upstreamResult;

    try {
      upstreamResult = JSON.parse(responseText);
    } catch (_) {
      return sendJson(res, 502, {
        success: false,
        error: "Respons Google Apps Script bukan JSON. Periksa deployment Web App dan aksesnya."
      });
    }

    // Code.gs doPost returns { success:true, data:<function result> }.
    if (!upstreamResult || upstreamResult.success !== true) {
      return sendJson(res, 400, {
        success: false,
        error: upstreamResult && upstreamResult.error
          ? upstreamResult.error
          : "Google Apps Script menolak permintaan."
      });
    }

    if (!Object.prototype.hasOwnProperty.call(upstreamResult, "data")) {
      return sendJson(res, 502, {
        success: false,
        error: "Respons Google Apps Script tidak memiliki properti data."
      });
    }

    return sendJson(res, 200, {
      success: true,
      data: upstreamResult.data
    });
  } catch (error) {
    const timedOut = error && error.name === "AbortError";
    return sendJson(res, 502, {
      success: false,
      error: timedOut
        ? "Koneksi ke Google Apps Script melewati batas waktu 25 detik."
        : "Tidak dapat menghubungi Google Apps Script. Periksa URL deployment dan koneksi server."
    });
  } finally {
    clearTimeout(timeout);
  }
};
