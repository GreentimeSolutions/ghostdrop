import crypto from "node:crypto";
import {
  send, methodGuard, handleError, readJson, verifyAccess, HttpError,
  trialUsedFromRequest, trialCookieHeader,
} from "../_lib.js";
import { EXPIRY_MS, saveDrop, storageConfigured } from "./_store.js";

const B64URL = /^[A-Za-z0-9_-]+$/;
const MAX_CIPHERTEXT_CHARS = 24000; // 16 KB plaintext -> ~21.4k base64url chars incl. GCM tag
const TRIAL_USED_MESSAGE = "Your free first drop has been used. To create more drops, connect a wallet holding 10,000,000 YOUCOG (the Youcognito community token on Base) for unlimited GhostDrop links, or send a voluntary USDC donation on Base and paste the transaction hash.";

function bad(message, code) { throw new HttpError(400, message, code); }

function validate(body) {
  const ciphertext = typeof body.ciphertext === "string" ? body.ciphertext : "";
  const iv = typeof body.iv === "string" ? body.iv : "";
  const expiresIn = typeof body.expiresIn === "string" ? body.expiresIn : "24h";
  const hasPassphrase = body.hasPassphrase === true;
  const salt = typeof body.salt === "string" ? body.salt : "";
  if (!ciphertext || !B64URL.test(ciphertext)) bad("ciphertext must be base64url.", "bad_ciphertext");
  if (ciphertext.length > MAX_CIPHERTEXT_CHARS) throw new HttpError(413, "Secret is too large. Keep it under 16 KB.", "too_large");
  if (!iv || !B64URL.test(iv) || iv.length !== 16) bad("iv must be a 12-byte base64url value.", "bad_iv");
  if (!EXPIRY_MS[expiresIn]) bad("expiresIn must be one of 1h, 24h, or 7d.", "bad_expiry");
  if (hasPassphrase && (!salt || !B64URL.test(salt) || salt.length > 32)) bad("salt must be base64url when a passphrase is used.", "bad_salt");
  // Reject anything that looks like plaintext fields sneaking in.
  for (const k of ["plaintext", "secret", "message", "key", "passphrase"]) {
    if (k in body) bad("Only encrypted data is accepted.", "plaintext_rejected");
  }
  return { ciphertext, iv, expiresIn, hasPassphrase, salt: hasPassphrase ? salt : null };
}

async function authorizeCreate(req, res, body) {
  const hasCredential = (typeof body.walletAddress === "string" && body.walletAddress.trim()) || (typeof body.txHash === "string" && body.txHash.trim());
  const trialUsed = trialUsedFromRequest(req);
  if (hasCredential) {
    const access = await verifyAccess(body);
    if (access.authorized) return { mode: access.method, trialUsed };
    if (!trialUsed) {
      throw new HttpError(403, (access.reason || "That pass could not be verified.") + " Your free first drop is still available.", access.code || "access_denied");
    }
    throw new HttpError(403, access.reason || TRIAL_USED_MESSAGE, access.code || "access_denied");
  }
  if (!trialUsed) {
    res.setHeader("Set-Cookie", trialCookieHeader());
    return { mode: "free-trial", trialUsed: true };
  }
  throw new HttpError(403, TRIAL_USED_MESSAGE, "free_trial_used");
}

// POST /api/drops  { ciphertext, iv, expiresIn, hasPassphrase, salt? }
// Stores ONLY encrypted data and returns { id, expiresAt }.
export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    if (!storageConfigured()) throw new HttpError(503, "Drop storage is not configured on the server.", "storage_missing");
    const body = (await readJson(req)) || {};
    const v = validate(body);
    const auth = await authorizeCreate(req, res, body);
    const now = Date.now();
    const expiresAt = now + EXPIRY_MS[v.expiresIn];
    let id = null;
    for (let attempt = 0; attempt < 4 && !id; attempt++) {
      const candidate = crypto.randomBytes(12).toString("base64url"); // 16 chars
      try {
        await saveDrop(candidate, { v: 1, ciphertext: v.ciphertext, iv: v.iv, hasPassphrase: v.hasPassphrase, salt: v.salt, createdAt: now, expiresAt });
        id = candidate;
      } catch (err) {
        if (attempt === 3) throw err;
      }
    }
    return send(res, 201, { ok: true, id, expiresAt: new Date(expiresAt).toISOString(), expiresIn: v.expiresIn, mode: auth.mode, trialUsed: true });
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) {
      return send(res, 403, { ok: false, authorized: false, trialUsed: true, freeTrialAvailable: false, error: err.message, code: err.code });
    }
    if (!(err instanceof HttpError)) console.error("ghostdrop create error:", err && err.name, err && err.message);
    return handleError(res, err);
  }
}
