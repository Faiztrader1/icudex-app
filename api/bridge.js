'use strict';

/*
 * EXTRAVA CARE — Vercel serverless bridge | EC-26-MOBILE-SIMPLE-03
 * Route: /api/bridge
 * Required Vercel Environment Variables:
 *   GAS_WEB_APP_URL       = existing Apps Script Web App URL ending in /exec
 *   ICUDEX_BRIDGE_SECRET  = the SAME existing Script Property value
 * Never place the secret in index.html, app.js, or any public file.
 */
const ALLOWED_ACTIONS = new Set([
  'loginUser','logoutUser','getAppData','getCurrentUser',
  'requestRegistrationOtp','requestInvitationOtp','verifyRegistrationOtp',
  'requestPasswordResetOtp','confirmPasswordReset','changePassword',
  'getUsers','createUser','setUserStatus','resetUserPassword',
  'updateMedicine','verifyMedicine','getActivity',
  'calculateFlowRate','calculateInfusion','calculateMedication','getDischargeDoctors',
  'createDischarge','listDischarges','getDischarge','transitionDischarge',
  'getDischargeSummary','getSystemStatus'
]);
const MAX_BODY_BYTES = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 25000;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw new Error('Permintaan terlalu besar.');
    try { body = JSON.parse(body); } catch (_) { throw new Error('Format JSON tidak valid.'); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Format permintaan tidak valid.');
  const size = Buffer.byteLength(JSON.stringify(body), 'utf8');
  if (size > MAX_BODY_BYTES) throw new Error('Permintaan terlalu besar.');
  return body;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients; no CORS headers are emitted.
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(req.headers.host || '').toLowerCase();
    return !!requestHost && originHost === requestHost;
  } catch (_) { return false; }
}

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { success: false, error: 'Metode tidak diizinkan.' });
  }
  if (!sameOrigin(req)) return send(res, 403, { success: false, error: 'Permintaan lintas origin ditolak.' });

  let body;
  try { body = parseBody(req); }
  catch (err) { return send(res, 400, { success: false, error: err.message || 'Permintaan tidak valid.' }); }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const args = body.args;
  if (!ALLOWED_ACTIONS.has(action) || !Array.isArray(args) || args.length > 12) {
    return send(res, 400, { success: false, error: 'Nama tindakan atau parameter tidak valid.' });
  }

  const gasUrl = process.env.GAS_WEB_APP_URL;
  const bridgeSecret = process.env.ICUDEX_BRIDGE_SECRET;
  if (!gasUrl || !bridgeSecret) {
    return send(res, 500, { success: false, error: 'Konfigurasi bridge belum lengkap. Periksa Environment Variables Vercel.' });
  }
  let parsedGasUrl;
  try { parsedGasUrl = new URL(gasUrl); }
  catch (_) { return send(res, 500, { success: false, error: 'GAS_WEB_APP_URL tidak valid.' }); }
  if (parsedGasUrl.protocol !== 'https:' || !/\/exec\/?$/.test(parsedGasUrl.pathname)) {
    return send(res, 500, { success: false, error: 'GAS_WEB_APP_URL harus berupa URL Web App HTTPS yang berakhir /exec.' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(parsedGasUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      cache: 'no-store',
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify({ action, args, secret: bridgeSecret })
    });
    const raw = await upstream.text();
    let result;
    try { result = JSON.parse(raw); }
    catch (_) { return send(res, 502, { success: false, error: 'Google Apps Script mengirim respons yang bukan JSON.' }); }
    if (!upstream.ok) {
      return send(res, 502, { success: false, error: result?.error || 'Google Apps Script tidak dapat memproses permintaan.' });
    }
    if (result?.success !== true) {
      return send(res, 400, { success: false, error: result?.error || 'Permintaan backend ditolak.' });
    }
    return send(res, 200, { success: true, data: result.data });
  } catch (err) {
    if (controller.signal.aborted) {
      return send(res, 504, { success: false, error: 'Koneksi ke Google Apps Script melebihi 25 detik. Periksa hasil operasi sebelum mengirim ulang.' });
    }
    return send(res, 502, { success: false, error: 'Bridge tidak dapat menghubungi Google Apps Script. Periksa URL deployment dan koneksi.' });
  } finally {
    clearTimeout(timeout);
  }
}
