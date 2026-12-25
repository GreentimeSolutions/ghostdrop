// GhostDrop client-side zero-knowledge crypto (Web Crypto API only).
// The server only ever receives ciphertext. The random 256-bit key lives in the URL #fragment.

export const MAX_SECRET_BYTES = 16 * 1024;
export const PBKDF2_ITERATIONS = 200000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64Url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error("Invalid encoding.");
  let s = str.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function utf8Length(text) {
  return enc.encode(text).length;
}

async function passphraseBits(passphrase, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    base,
    256,
  );
  return new Uint8Array(bits);
}

// Content key:
//  - no passphrase: the random fragment key itself
//  - passphrase: SHA-256(fragmentKey || PBKDF2-SHA256(passphrase, salt, 200k))
//    so the link alone (or the passphrase alone) cannot decrypt.
async function contentKey(rawKey, passphrase, salt) {
  let material = rawKey;
  if (passphrase) {
    const pb = await passphraseBits(passphrase, salt);
    const joined = new Uint8Array(rawKey.length + pb.length);
    joined.set(rawKey, 0);
    joined.set(pb, rawKey.length);
    material = new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
    pb.fill(0);
  }
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plaintext, passphrase) {
  const bytes = enc.encode(plaintext);
  if (bytes.length === 0) throw new Error("Write a secret note first.");
  if (bytes.length > MAX_SECRET_BYTES) throw new Error("Secret is too large. Keep it under 16 KB.");
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const usePass = Boolean(passphrase);
  const salt = usePass ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const key = await contentKey(rawKey, usePass ? passphrase : "", salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  return {
    payload: {
      ciphertext: toB64Url(ct),
      iv: toB64Url(iv),
      hasPassphrase: usePass,
      ...(usePass ? { salt: toB64Url(salt) } : {}),
    },
    keyFragment: toB64Url(rawKey),
  };
}

export class DecryptError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// envelope: { ciphertext, iv, hasPassphrase, salt }
export async function decryptSecret(envelope, keyFragment, passphrase) {
  let rawKey;
  try { rawKey = fromB64Url(keyFragment || ""); } catch { throw new DecryptError("The key in this link is damaged.", "bad_key"); }
  if (rawKey.length !== 32) throw new DecryptError("This link is missing its decryption key (the part after #).", "missing_key");
  if (envelope.hasPassphrase && !passphrase) throw new DecryptError("Enter the passphrase for this drop.", "need_passphrase");
  const salt = envelope.hasPassphrase ? fromB64Url(envelope.salt || "") : null;
  const key = await contentKey(rawKey, envelope.hasPassphrase ? passphrase : "", salt);
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64Url(envelope.iv) }, key, fromB64Url(envelope.ciphertext));
    return dec.decode(pt);
  } catch {
    if (envelope.hasPassphrase) throw new DecryptError("That passphrase did not unlock this drop. Check it and try again.", "wrong_passphrase");
    throw new DecryptError("This drop could not be decrypted. The link may be incomplete or altered.", "decrypt_failed");
  }
}
