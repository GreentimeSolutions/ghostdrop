// Shared UI helpers: support card, donation wiring (Base Builder Code), access pass checks.
export const $ = (id) => document.getElementById(id);
const BASE_CHAIN_HEX = "0x2105";
export const BASE_BUILDER_SUFFIX = "62635f71373270387163390b0080218021802180218021802180218021";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PAY_TO = "0x86a3d710c42f568fa165d39c3184f41c9d179470";
const TRIAL_LS_KEY = "gd_trial_used";

export const state = { trialUsed: false, passVerified: false, access: null };

export function setStatus(el, msg, kind) {
  if (!el) return;
  el.textContent = msg || "";
  el.className = "status" + (kind ? " " + kind : "");
}

let toastTimer;
export function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

export async function api(path, body, method) {
  const m = method || (body === undefined ? "GET" : "POST");
  const res = await fetch(path, {
    method: m,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

export function markTrialUsed() {
  state.trialUsed = true;
  lsSet(TRIAL_LS_KEY, "1");
}

export function usdcTransferCalldata(to = PAY_TO, amount = 1000000n) {
  const addr = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amt = BigInt(amount).toString(16).padStart(64, "0");
  return "0xa9059cbb" + addr + amt + BASE_BUILDER_SUFFIX;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand && document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch { return false; }
}

export function credentialBody() {
  const body = {};
  if (state.access && state.access.walletAddress) body.walletAddress = state.access.walletAddress;
  if (state.access && state.access.txHash) body.txHash = state.access.txHash;
  return body;
}

// Create page gate. onGateChange lets main.js re-render.
const gateListeners = [];
export function onGateChange(fn) { gateListeners.push(fn); }

export function renderGate() {
  const card = $("gateCard");
  if (!card) return;
  const show = state.trialUsed && !state.passVerified;
  card.hidden = !show;
  const badge = $("freeBadge");
  if (badge) badge.hidden = state.trialUsed;
  $("gateSupport").hidden = !show;
  if (show) {
    $("gateTitle").textContent = "Free Drop Used";
    if (!$("gateStatus").classList.contains("err")) {
      setStatus($("gateStatus"), "Your free first drop has been used. Donate on Base or connect a wallet holding 10,000,000 YOUCOG to create more drops.", "locked");
    }
  }
  gateListeners.forEach((fn) => fn());
}

export async function refreshTrialStatus() {
  state.trialUsed = lsGet(TRIAL_LS_KEY) === "1";
  renderGate();
  try {
    const { status, data } = await api("/api/access");
    if (status === 200 && typeof data.trialUsed === "boolean") {
      state.trialUsed = data.trialUsed;
      if (data.trialUsed) lsSet(TRIAL_LS_KEY, "1");
      else { try { localStorage.removeItem(TRIAL_LS_KEY); } catch {} }
      renderGate();
    }
  } catch {}
  return state.trialUsed;
}

function setAccess(access, message) {
  state.access = access;
  state.passVerified = true;
  setStatus($("gateStatus"), message, "ok");
  renderGate();
  const cs = $("createStatus");
  if (cs) setStatus(cs, message, "ok");
}

function denied(message) {
  state.access = null;
  state.passVerified = false;
  setStatus($("gateStatus"), message, "err");
  renderGate();
}

export async function checkAccess(body, busyEl) {
  if (busyEl) busyEl.disabled = true;
  setStatus($("gateStatus"), "Checking on Base...");
  try {
    const { status, data } = await api("/api/access", body);
    if (status !== 200) { denied("Locked. " + (data.error || data.reason || "Could not verify that pass.")); return false; }
    if (data.authorized && data.method === "youcog_holder") {
      setAccess({ walletAddress: data.walletAddress, method: data.method }, "Unlocked with the YOUCOG community token pass. " + data.walletAddress + " holds " + data.balanceFormatted + " YOUCOG.");
      return true;
    }
    if (data.authorized && data.method === "usdc_payment") {
      setAccess({ txHash: data.txHash, method: data.method }, "Unlocked with a verified " + data.paid + " USDC donation on Base. Thank you for supporting the Base privacy ecosystem.");
      return true;
    }
    denied("Locked. " + (data.reason || "No valid access pass found.") + (state.trialUsed ? "" : " Your free first drop is still ready."));
    return false;
  } catch {
    denied("Network error while checking Base. Please try again.");
    return false;
  } finally {
    if (busyEl) busyEl.disabled = false;
  }
}

async function ensureBase(eth) {
  const chain = await eth.request({ method: "eth_chainId" });
  if (chain === BASE_CHAIN_HEX) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_HEX }] });
  } catch (e) {
    if (e && e.code === 4902) {
      await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: BASE_CHAIN_HEX, chainName: "Base", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://mainnet.base.org"], blockExplorerUrls: ["https://basescan.org"] }] });
    } else throw new Error("Please switch your wallet to the Base network.");
  }
}

async function waitForReceipt(eth, hash) {
  for (let i = 0; i < 60; i++) {
    const r = await eth.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (r) return r;
    await new Promise((res) => setTimeout(res, 2000));
  }
  return null;
}

export function mountSupport(container, variant) {
  if (!container || container.dataset.mounted) return;
  const tpl = $("supportTemplate");
  container.appendChild(tpl.content.cloneNode(true));
  container.dataset.mounted = "1";
  container.querySelectorAll(".pay-addr").forEach((el) => { el.textContent = PAY_TO; });
  if (variant === "gate") {
    container.querySelector("[data-kicker]").textContent = "Keep using GhostDrop";
    container.querySelector("[data-title]").textContent = "Your free first drop has been used";
  } else if (variant === "reveal") {
    container.querySelector("[data-kicker]").textContent = "Thanks for using GhostDrop";
    container.querySelector("[data-title]").textContent = "Enjoyed GhostDrop? Help it grow on Base";
  } else {
    container.querySelector("[data-kicker]").textContent = "Your free first drop is ready to share";
    container.querySelector("[data-title]").textContent = "Enjoyed GhostDrop? Help it grow on Base";
  }
}

export function mountAllSupport() {
  mountSupport($("postCreateSupport"), "post");
  mountSupport($("gateSupport"), "gate");
  mountSupport($("postRevealSupport"), "reveal");
  document.querySelectorAll(".pay-addr").forEach((el) => { el.textContent = PAY_TO; });
}

export function wireGateControls() {
  if (!$("gateCard")) return;
  $("checkAddress").addEventListener("click", () => {
    const a = $("manualAddress").value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return denied("Enter a valid Base address (0x followed by 40 hex characters).");
    checkAccess({ walletAddress: a }, $("checkAddress"));
  });
  $("verifyTx").addEventListener("click", () => {
    const h = $("txHashInput").value.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(h)) return denied("Enter a valid transaction hash (0x followed by 64 hex characters).");
    checkAccess({ txHash: h }, $("verifyTx"));
  });
  $("connectWallet").addEventListener("click", async () => {
    const eth = window.ethereum;
    if (!eth) {
      setStatus($("gateStatus"), "No wallet found in this browser. Open GhostDrop inside your wallet's browser, or paste your Base address below to check it.", "locked");
      $("manualAddress").focus();
      return;
    }
    try {
      const accounts = await eth.request({ method: "eth_requestAccounts" });
      const addr = accounts && accounts[0];
      if (!addr) return denied("No account was shared by the wallet.");
      $("manualAddress").value = addr;
      await checkAccess({ walletAddress: addr }, $("connectWallet"));
    } catch (e) {
      denied(e && e.code === 4001 ? "Wallet connection was cancelled." : "Could not connect the wallet.");
    }
  });
}

document.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest && e.target.closest(".copy-addr-btn");
  if (copyBtn) {
    const ok = await copyText(PAY_TO);
    copyBtn.textContent = ok ? "Copied" : "Copy Base Address";
    toast(ok ? "Base address copied" : "Press and hold the address to copy it");
    setTimeout(() => { copyBtn.textContent = "Copy Base Address"; }, 1800);
    return;
  }
  const donateBtn = e.target.closest && e.target.closest(".donate-btn");
  if (donateBtn) {
    const statusEl = donateBtn.closest(".support-block").querySelector(".donate-status");
    const eth = window.ethereum;
    if (!eth) {
      setStatus(statusEl, "No wallet found in this browser. Tap Copy Base Address and send 1.00 USDC on Base from your wallet app.", "locked");
      return;
    }
    donateBtn.disabled = true;
    try {
      const accounts = await eth.request({ method: "eth_requestAccounts" });
      const from = accounts && accounts[0];
      await ensureBase(eth);
      setStatus(statusEl, "Confirm the voluntary 1.00 USDC donation in your wallet...");
      const hash = await eth.request({
        method: "eth_sendTransaction",
        params: [{ from, to: USDC_BASE, data: usdcTransferCalldata(), value: "0x0" }],
      });
      const txInput = $("txHashInput");
      if (txInput) txInput.value = hash;
      setStatus(statusEl, "Thank you! Donation sent. Waiting for Base confirmation...");
      await waitForReceipt(eth, hash);
      if ($("gateCard")) {
        const ok = await checkAccess({ txHash: hash }, null);
        setStatus(statusEl, ok ? "Thank you for supporting the Base privacy ecosystem. Your donation is verified, so more drops are unlocked." : "Donation sent. If it does not verify yet, paste the transaction hash under Verify in a moment.", ok ? "ok" : "locked");
      } else {
        setStatus(statusEl, "Thank you for supporting the Base privacy ecosystem.", "ok");
      }
    } catch (err) {
      setStatus(statusEl, err && err.code === 4001 ? "Donation was cancelled in the wallet." : "Donation could not be sent: " + ((err && err.message) || "unknown error"), "err");
    } finally {
      donateBtn.disabled = false;
    }
  }
});

export function wireEye(btnId, inputId) {
  const btn = $(btnId);
  if (!btn) return;
  btn.addEventListener("click", () => {
    const inp = $(inputId);
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    btn.textContent = show ? "Hide" : "Show";
  });
}
