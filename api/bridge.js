/**
 * ICUDEX API BRIDGE
 * Vercel Serverless Function
 *
 * Frontend -> Vercel -> Google Apps Script
 *
 * Environment Variables:
 * ICUDEX_GAS_URL
 * ICUDEX_BRIDGE_SECRET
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
  "getSystemStatus"
]);

module.exports = async function handler(req, res) {

  // Hanya menerima POST
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return res.status(405).json({
      success: false,
      error: "Metode permintaan tidak diizinkan."
    });
  }

  // Mencegah penyimpanan respons API di cache
  res.setHeader("Cache-Control", "no-store");

  try {

    // Ambil konfigurasi rahasia dari Vercel
    const gasUrl = process.env.ICUDEX_GAS_URL;
    const bridgeSecret = process.env.ICUDEX_BRIDGE_SECRET;

    if (!gasUrl || !bridgeSecret) {
      throw new Error(
        "Konfigurasi backend ICUDEX belum lengkap."
      );
    }

    // Validasi URL backend
    let parsedUrl;

    try {
      parsedUrl = new URL(gasUrl);
    } catch {
      throw new Error("URL backend tidak valid.");
    }

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.hostname !== "script.google.com" ||
      !parsedUrl.pathname.includes("/macros/s/") ||
      !parsedUrl.pathname.endsWith("/exec")
    ) {
      throw new Error("URL Google Apps Script tidak valid.");
    }

    // Ambil data permintaan
    let body = req.body;

    if (typeof body === "string") {
      body = JSON.parse(body);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({
        success: false,
        error: "Format permintaan tidak valid."
      });
    }

    const action = String(body.action || "").trim();
    const args = body.args;

    // Validasi nama fungsi
    if (!ALLOWED_ACTIONS.has(action)) {
      return res.status(400).json({
        success: false,
        error: "Permintaan API tidak dikenal."
      });
    }

    // Validasi parameter
    if (!Array.isArray(args)) {
      return res.status(400).json({
        success: false,
        error: "Format parameter tidak valid."
      });
    }

    if (args.length > 10) {
      return res.status(400).json({
        success: false,
        error: "Jumlah parameter melebihi batas."
      });
    }

    // Kirim permintaan ke Google Apps Script
    const response = await fetch(gasUrl, {
      method: "POST",
      redirect: "follow",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        secret: bridgeSecret,
        action: action,
        args: args
      })
    });

    // Baca respons backend
    const responseText = await response.text();

    let result;

    try {
      result = JSON.parse(responseText);
    } catch {
      throw new Error(
        "Backend tidak mengembalikan respons JSON yang valid."
      );
    }

    if (!response.ok) {
      return res.status(502).json({
        success: false,
        error: "Backend Google Apps Script tidak merespons dengan baik."
      });
    }

    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: result.error || "Permintaan backend gagal."
      });
    }

    // Respons sukses ke frontend
    return res.status(200).json({
      success: true,
      data: result.data
    });

  } catch (error) {

    console.error("ICUDEX API ERROR:", error.message);

    return res.status(500).json({
      success: false,
      error: error.message || "Terjadi kesalahan pada server ICUDEX."
    });

  }

};
