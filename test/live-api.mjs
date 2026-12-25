// Live API verification for GhostDrop.
import { webcrypto as crypto } from "node:crypto";
const BASE = process.env.BASE_URL || "https://ghostdrop-beta.vercel.app";
const results = [];
const log = (name, pass, detail) => { results.push({ name, pass: !!pass, detail: String(detail) }); console.log((pass ? "PASS" : "FAIL") + " | " + name + " | " + detail); };
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = (b) => Buffer.from(b).toString("base64url");
const unb64u = (s) => new Uint8Array(Buffer.from(s, "base64url"));

async function contentKey(rawKey, pass, salt) {
  let material = rawKey;
  if (pass) {
    const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
    const pb = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 200000 }, base, 256));
    const joined = new Uint8Array(64); joined.set(rawKey, 0); joined.set(pb, 32);
    material = new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
  }
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encrypt(text, pass) {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const salt = pass ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const key = await contentKey(rawKey, pass, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text)));
  return { payload: { ciphertext: b64u(ct), iv: b64u(iv), hasPassphrase: !!pass, ...(pass ? { salt: b64u(salt) } : {}) }, keyFragment: b64u(rawKey) };
}
async function decrypt(envl, frag, pass) {
  const key = await contentKey(unb64u(frag), envl.hasPassphrase ? pass : "", envl.hasPassphrase ? unb64u(envl.salt) : null);
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(envl.iv) }, key, unb64u(envl.ciphertext)));
}

// fresh cookie jar per "browser"
function jar() { return { cookie: "" }; }
async function call(j, method, path, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (j && j.cookie) headers.cookie = j.cookie;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const sc = res.headers.get("set-cookie");
  if (j && sc) j.cookie = sc.split(";")[0];
  let data = null; const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers, setCookie: sc };
}

const secret = "Merry Christmas Andy — GhostDrop live test " + Date.now();
const j1 = jar();
const e1 = await encrypt(secret);
const c1 = await call(j1, "POST", "/api/drops", { ...e1.payload, expiresIn: "1h" });
log("POST /api/drops creates drop (fresh browser, free trial)", c1.status === 201 && /^[A-Za-z0-9_-]{16}$/.test(c1.data.id), c1.status + " " + JSON.stringify(c1.data));
log("free trial sets signed HttpOnly gd_trial cookie", /gd_trial=/.test(c1.setCookie || "") && /HttpOnly/i.test(c1.setCookie || "") && /Secure/i.test(c1.setCookie || ""), (c1.setCookie || "").replace(/=[^;]+/, "=<signed>"));
const id = c1.data.id;
const link = BASE + "/d/" + id + "#" + e1.keyFragment;

// server never got plaintext: stored data is ciphertext only (checked by decrypting what burn returns)
const pageBots = ["facebookexternalhit/1.1", "TelegramBot (like TwitterBot)", "Slackbot-LinkExpanding 1.0", "Discordbot/2.0", "Mozilla/5.0 (compatible; Twitterbot/1.0)"];
for (const ua of pageBots) {
  const p = await call(null, "GET", "/d/" + id, undefined, { "user-agent": ua });
  if (p.status !== 200) log("GET /d/<id> as " + ua, false, p.status);
}
log("GET /d/<id> by link-preview bots returns 200 page", true, pageBots.length + " bot user agents");
const m1 = await call(null, "GET", "/api/drops/" + id + "/meta");
const m2 = await call(null, "GET", "/api/drops/" + id + "/meta");
await call(null, "GET", "/d/" + id);
const m3 = await call(null, "GET", "/api/drops/" + id + "/meta");
log("GET meta twice (+page views) does NOT burn", m1.status === 200 && m2.status === 200 && m3.status === 200 && m3.data.exists === true, JSON.stringify([m1.status, m2.status, m3.status, m3.data]));
log("meta does not leak ciphertext", !("ciphertext" in (m3.data || {})), Object.keys(m3.data || {}).join(","));
const gburn = await call(null, "GET", "/api/drops/" + id + "/burn");
const m4 = await call(null, "GET", "/api/drops/" + id + "/meta");
log("GET /burn does not burn (405) and drop still exists", gburn.status === 405 && m4.status === 200, gburn.status + "/" + m4.status);

const b1 = await call(null, "POST", "/api/drops/" + id + "/burn", {});
let plain = null;
try { plain = await decrypt(b1.data, e1.keyFragment, ""); } catch (e) { plain = "ERR " + e.message; }
log("POST burn returns ciphertext and decrypts to original", b1.status === 200 && plain === secret, b1.status + " match=" + (plain === secret));
const b2 = await call(null, "POST", "/api/drops/" + id + "/burn", {});
const m5 = await call(null, "GET", "/api/drops/" + id + "/meta");
log("second POST burn returns 404", b2.status === 404, b2.status + " " + JSON.stringify(b2.data));
log("meta after burn returns 404", m5.status === 404, m5.status + " " + JSON.stringify(m5.data));

// second drop from same browser without pass -> gated
const e2 = await encrypt("second");
const c2 = await call(j1, "POST", "/api/drops", { ...e2.payload, expiresIn: "24h" });
log("second create from same browser is gated (403 free_trial_used)", c2.status === 403 && c2.data.code === "free_trial_used", c2.status + " " + c2.data.code);
log("gate message mentions no workaround", !/cookie|different wallet|clear/i.test(c2.data.error || ""), c2.data.error);

// plaintext rejection
const j3 = jar();
const c3 = await call(j3, "POST", "/api/drops", { ...e2.payload, expiresIn: "1h", plaintext: "oops" });
log("server rejects plaintext field", c3.status === 400, c3.status + " " + c3.data.code);

// 16KB secret
const big = "x".repeat(16 * 1024);
const eb = await encrypt(big);
const cb = await call(jar(), "POST", "/api/drops", { ...eb.payload, expiresIn: "7d" });
const bb = cb.status === 201 ? await call(null, "POST", "/api/drops/" + cb.data.id + "/burn", {}) : { status: 0, data: {} };
let bigOk = false; try { bigOk = (await decrypt(bb.data, eb.keyFragment, "")) === big; } catch {}
log("16 KB secret round-trip", cb.status === 201 && bigOk, cb.status + " burn=" + bb.status + " " + JSON.stringify(bb.data).slice(0, 200) + " ok=" + bigOk + " ctlen=" + eb.payload.ciphertext.length);

// passphrase drop
const pass = "correct horse 👻";
const ep = await encrypt("passphrase secret", pass);
const cp = await call(jar(), "POST", "/api/drops", { ...ep.payload, expiresIn: "24h" });
const mp = await call(null, "GET", "/api/drops/" + cp.data.id + "/meta");
const bp = await call(null, "POST", "/api/drops/" + cp.data.id + "/burn", {});
let wrongFails = false; try { await decrypt(bp.data, ep.keyFragment, "wrong"); } catch { wrongFails = true; }
let noPassFails = false; try { await decrypt(bp.data, ep.keyFragment, ""); } catch { noPassFails = true; }
let rightOk = false; try { rightOk = (await decrypt(bp.data, ep.keyFragment, pass)) === "passphrase secret"; } catch {}
log("passphrase drop: meta flags hasPassphrase, wrong passphrase fails, right decrypts", mp.data.hasPassphrase === true && wrongFails && noPassFails && rightOk, JSON.stringify({ meta: mp.data.hasPassphrase, wrongFails, noPassFails, rightOk }));

// concurrent burns: only one wins
const ec = await encrypt("race");
const cc = await call(jar(), "POST", "/api/drops", { ...ec.payload, expiresIn: "1h" });
const race = await Promise.all([1, 2, 3, 4].map(() => call(null, "POST", "/api/drops/" + cc.data.id + "/burn", {})));
const wins = race.filter((r) => r.status === 200).length;
log("4 simultaneous burns: exactly one succeeds", wins === 1, "statuses " + race.map((r) => r.status).join(","));

console.log("LINK_SAMPLE", link.replace(/#.*/, "#<key>"));
console.log("SUMMARY", results.filter((r) => r.pass).length + "/" + results.length);
