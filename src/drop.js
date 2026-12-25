import { decryptSecret } from "./crypto.js";
import { $, setStatus, toast, api, copyText, mountAllSupport } from "./support.js";

const fetched = { envelope: null, keyFragment: "" };

function parseLocation() {
  const m = location.pathname.match(/^\/d\/([A-Za-z0-9_-]{16})\/?$/);
  const id = m ? m[1] : "";
  const keyFragment = (location.hash || "").replace(/^#/, "");
  return { id, keyFragment };
}

function show(id) {
  for (const c of ["loadingCard", "revealCard", "secretCard", "retryCard", "goneCard"]) $(c).hidden = c !== id;
}

function showGone(msg) {
  if (msg) $("goneText").textContent = msg;
  show("goneCard");
}

function showSecret(text) {
  $("secretOut").textContent = text;
  $("postRevealSupport").hidden = false;
  show("secretCard");
  $("secretCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function tryDecrypt(passphrase, statusEl) {
  try {
    const text = await decryptSecret(fetched.envelope, fetched.keyFragment, passphrase);
    showSecret(text);
    return true;
  } catch (err) {
    if (fetched.envelope && fetched.envelope.hasPassphrase && (err.code === "wrong_passphrase" || err.code === "need_passphrase")) {
      show("retryCard");
      setStatus($("retryStatus"), err.code === "need_passphrase" ? "Enter the passphrase to unlock this drop." : err.message, "err");
      $("retryPass").focus();
      return false;
    }
    showGone(err.message || "This drop could not be decrypted.");
    return false;
  }
}

async function init() {
  const { id, keyFragment } = parseLocation();
  fetched.keyFragment = keyFragment;
  if (!id) return showGone("This GhostDrop link is not valid.");
  let status, data;
  try {
    ({ status, data } = await api("/api/drops/" + id + "/meta"));
  } catch {
    return showGone("Could not check this drop right now. Please try again.");
  }
  if (status === 404) return showGone();
  if (status !== 200 || !data.exists) return showGone(data.error || "Could not check this drop right now. Please try again.");
  if (!keyFragment) return showGone("This link is missing its decryption key (the part after #). Ask the sender for the full link.");
  if (data.hasPassphrase) $("passWrap").hidden = false;
  if (data.expiresAt) $("expiryLine").textContent = "If nobody reads it, it expires on " + new Date(data.expiresAt).toLocaleString() + ".";
  show("revealCard");

  $("burnBtn").addEventListener("click", async () => {
    const btn = $("burnBtn");
    const pass = $("revealPass").value;
    if (data.hasPassphrase && !pass) return setStatus($("revealStatus"), "Enter the passphrase first.", "err");
    btn.disabled = true;
    setStatus($("revealStatus"), "Revealing and burning...");
    let res;
    try {
      res = await api("/api/drops/" + id + "/burn", {});
    } catch {
      btn.disabled = false;
      return setStatus($("revealStatus"), "Network error. The drop was not revealed. Please try again.", "err");
    }
    if (res.status === 404) return showGone();
    if (res.status !== 200 || !res.data.ciphertext) {
      btn.disabled = false;
      return setStatus($("revealStatus"), res.data.error || "Could not reveal this drop right now.", "err");
    }
    fetched.envelope = {
      ciphertext: res.data.ciphertext,
      iv: res.data.iv,
      hasPassphrase: res.data.hasPassphrase === true,
      salt: res.data.salt || null,
    };
    // Remove the key from the address bar once fetched.
    try { history.replaceState(null, "", location.pathname); } catch {}
    await tryDecrypt(pass, $("revealStatus"));
  });
}

$("retryBtn").addEventListener("click", async () => {
  if (!fetched.envelope) return showGone();
  $("retryBtn").disabled = true;
  try { await tryDecrypt($("retryPass").value, $("retryStatus")); } finally { $("retryBtn").disabled = false; }
});
$("retryPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("retryBtn").click(); });
$("revealPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("burnBtn").click(); });

$("copySecretBtn").addEventListener("click", async () => {
  const ok = await copyText($("secretOut").textContent);
  $("copySecretBtn").textContent = ok ? "Copied" : "Copy Secret";
  toast(ok ? "Secret copied" : "Press and hold the secret to copy it");
  setTimeout(() => { $("copySecretBtn").textContent = "Copy Secret"; }, 1800);
});

function wireEyeLocal(btnId, inputId) {
  $(btnId).addEventListener("click", () => {
    const inp = $(inputId);
    const showIt = inp.type === "password";
    inp.type = showIt ? "text" : "password";
    $(btnId).textContent = showIt ? "Hide" : "Show";
  });
}
wireEyeLocal("toggleRevealPass", "revealPass");
wireEyeLocal("toggleRetryPass", "retryPass");

mountAllSupport();
init();
