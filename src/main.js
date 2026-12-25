import { onGateChange } from "./support.js";
import { encryptSecret, utf8Length, MAX_SECRET_BYTES } from "./crypto.js";
import {
  $, state, setStatus, toast, api, copyText, markTrialUsed, refreshTrialStatus, renderGate,
  mountAllSupport, wireGateControls, credentialBody, wireEye,
} from "./support.js";

let lastLink = "";

function updateCount() {
  const n = utf8Length($("secretInput").value);
  const el = $("byteCount");
  el.textContent = n.toLocaleString("en-US") + " / 16,384 bytes";
  el.style.color = n > MAX_SECRET_BYTES ? "var(--red)" : "";
}
$("secretInput").addEventListener("input", updateCount);
wireEye("togglePass", "passInput");

function selectedExpiry() {
  const r = document.querySelector('input[name="expiry"]:checked');
  return r ? r.value : "24h";
}

function expiryLabel(v) {
  return v === "1h" ? "1 hour" : v === "7d" ? "7 days" : "24 hours";
}

async function createDrop(secret, passphrase, expiresIn) {
  const { payload, keyFragment } = await encryptSecret(secret, passphrase);
  const body = { ...payload, expiresIn, ...credentialBody() };
  const { status, data } = await api("/api/drops", body);
  if (status === 403) {
    if (data.trialUsed) markTrialUsed();
    renderGate();
    $("gateCard").hidden = false;
    $("gateSupport").hidden = false;
    const err = new Error("Your free first drop has been used. See the options below to create more drops.");
    err.gated = true;
    throw err;
  }
  if ((status !== 201 && status !== 200) || !data.id) throw new Error(data.error || "Could not create the drop right now.");
  if (data.mode === "free-trial") markTrialUsed();
  const link = location.origin + "/d/" + data.id + "#" + keyFragment;
  return { link, id: data.id, expiresAt: data.expiresAt, mode: data.mode };
}

function showLink(res, expiresIn, hasPass) {
  lastLink = res.link;
  $("linkOut").textContent = res.link;
  $("openDropBtn").href = res.link;
  const when = res.expiresAt ? new Date(res.expiresAt) : null;
  $("linkMeta").textContent = "Expires if unread after " + expiryLabel(expiresIn) + (when ? " (" + when.toLocaleString() + ")" : "") + (hasPass ? " · Passphrase protected" : "") + " · The key is the part after #.";
  $("linkCard").hidden = false;
  $("postCreateSupport").hidden = res.mode !== "free-trial";
  $("createCard").hidden = true;
  $("linkCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

$("createBtn").addEventListener("click", async () => {
  const status = $("createStatus");
  const secret = $("secretInput").value;
  if (!secret.trim()) return setStatus(status, "Write a secret note first.", "err");
  if (utf8Length(secret) > MAX_SECRET_BYTES) return setStatus(status, "Secret is too large. Keep it under 16 KB.", "err");
  const btn = $("createBtn");
  btn.disabled = true;
  setStatus(status, "Encrypting in your browser...");
  try {
    const pass = $("passInput").value;
    const expiresIn = selectedExpiry();
    const res = await createDrop(secret, pass, expiresIn);
    setStatus(status, "");
    showLink(res, expiresIn, Boolean(pass));
    $("secretInput").value = "";
    $("passInput").value = "";
    updateCount();
  } catch (err) {
    setStatus(status, err.message || "Something went wrong.", "err");
    if (err.gated) $("gateCard").scrollIntoView({ behavior: "smooth", block: "center" });
  } finally {
    btn.disabled = false;
  }
});

$("demoBtn").addEventListener("click", async () => {
  const status = $("createStatus");
  const btn = $("demoBtn");
  btn.disabled = true;
  setStatus(status, "Creating a demo drop in your browser...");
  try {
    const demo = "GhostDrop self-test passed. This demo secret was encrypted in your browser and will burn after this one read. " + new Date().toLocaleString();
    const res = await createDrop(demo, "", "1h");
    try { sessionStorage.setItem("gd_demo_secret", demo); } catch {}
    setStatus(status, "Demo drop created. Opening it now...");
    location.href = res.link;
  } catch (err) {
    setStatus(status, err.message || "Something went wrong.", "err");
    if (err.gated) $("gateCard").scrollIntoView({ behavior: "smooth", block: "center" });
    btn.disabled = false;
  }
});

$("copyLinkBtn").addEventListener("click", async () => {
  const ok = await copyText(lastLink);
  $("copyLinkBtn").textContent = ok ? "Copied" : "Copy Link";
  toast(ok ? "Link copied" : "Press and hold the link to copy it");
  setTimeout(() => { $("copyLinkBtn").textContent = "Copy Link"; }, 1800);
});

$("shareLinkBtn").addEventListener("click", async () => {
  if (navigator.share) {
    try { await navigator.share({ title: "GhostDrop", text: "You received an encrypted GhostDrop. Tap to reveal and burn.", url: lastLink }); return; } catch {}
  }
  const ok = await copyText(lastLink);
  toast(ok ? "Link copied" : "Press and hold the link to copy it");
});

$("newDropBtn").addEventListener("click", () => {
  $("linkCard").hidden = true;
  $("createCard").hidden = false;
  renderGate();
  $("secretInput").focus();
});

mountAllSupport();
wireGateControls();
refreshTrialStatus();
updateCount();

// Return visits after the free drop: lead with the gate instead of the create form until a pass is verified.
onGateChange(() => {
  if (!$("linkCard").hidden) return;
  $("createCard").hidden = state.trialUsed && !state.passVerified;
});
