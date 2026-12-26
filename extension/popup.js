import { APP_CONFIG } from "./config.js";
import {
  activateLicenseKey,
  checkRealtimeLicense,
  deactivateLicense,
  getOrCreateDeviceHash,
  getOrCreateDeviceType,
  isPaidUser,
  verifyStartRun
} from "./license.js";

const $ = (id) => document.getElementById(id);
const on = (id, event, handler) => {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
};

const RESERVED_CLIENT_KEYS = new Set(["BD26-9K4M", "DEFAULT", "TEST-1234", "0000-0000"]);
const LICENSE_HEARTBEAT_MS = 2 * 60 * 1000;

const CENTERS = [
  "DHAKA", "JFP", "CHATTOGRAM", "CHITTAGONG", "RAJSHAHI", "SYLHET", "KHULNA",
  "RANGPUR", "MYMENSINGH", "BARISHAL", "CUMILLA", "NOAKHALI", "BRAHMANBARIA",
  "KUSHTIA", "BOGURA", "JASHORE", "JESSORE", "THAKURGAON", "SATKHIRA"
];

const CENTER_TO_MISSION = {
  DHAKA: "Dhaka", JFP: "Dhaka", MYMENSINGH: "Dhaka", BARISHAL: "Dhaka",
  CHATTOGRAM: "Chattogram", CHITTAGONG: "Chattogram", CUMILLA: "Chattogram",
  NOAKHALI: "Chattogram", BRAHMANBARIA: "Chattogram", SYLHET: "Sylhet",
  RAJSHAHI: "Rajshahi", BOGURA: "Rajshahi", RANGPUR: "Rangpur",
  THAKURGAON: "Rangpur", KHULNA: "Khulna", JASHORE: "Khulna",
  JESSORE: "Khulna", SATKHIRA: "Khulna", KUSHTIA: "Khulna"
};

const MISSION_TO_CENTER = {
  Dhaka: "DHAKA", Chattogram: "CHATTOGRAM", Sylhet: "SYLHET", Rajshahi: "RAJSHAHI",
  Khulna: "KHULNA", Rangpur: "RANGPUR", Mymensingh: "DHAKA", Barishal: "KHULNA"
};

const MISSION_TO_HCI_LABEL = {
  Dhaka: "HCI Dhaka", Chattogram: "AHCI Chattogram", Rajshahi: "AHCI Rajshahi",
  Sylhet: "AHCI Sylhet", Khulna: "AHCI Khulna", Rangpur: "AHCI Rajshahi",
  Mymensingh: "HCI Dhaka", Barishal: "AHCI Khulna"
};

const MONTHS_MAP = {
  JAN: 1, JANUARY: 1, FEB: 2, FEBRUARY: 2, MAR: 3, MARCH: 3, APR: 4, APRIL: 4,
  MAY: 5, JUN: 6, JUNE: 6, JUL: 7, JULY: 7, AUG: 8, AUGUST: 8, SEP: 9, SEPT: 9,
  SEPTEMBER: 9, OCT: 10, OCTOBER: 10, NOV: 11, NOVEMBER: 11, DEC: 12, DECEMBER: 12
};

const PAGE_PROGRESS_MAP = [
  { match: "payment-processing", pct: 100, label: "Payment processing / Invoice", playAlert: true },
  { match: "wallet-pay", pct: 95, label: "Wallet OTP / PIN page" },
  { match: "gateway", pct: 90, label: "Payment gateway page" },
  { match: "payment", pct: 90, label: "Payment page reached", playAlert: true },
  { match: "time-slot", pct: 80, label: "Date & slot selection page" },
  { match: "slot", pct: 80, label: "Slot selection page" },
  { match: "mission", pct: 70, label: "Mission & IVAC center page" },
  { match: "appointment-notice", pct: 55, label: "Notice / Webfile page" },
  { match: "webfile", pct: 60, label: "Webfile upload page" },
  { match: "dashboard", pct: 45, label: "Dashboard loaded" },
  { match: "verify-otp", pct: 35, label: "OTP verification page" },
  { match: "otp", pct: 35, label: "OTP verification page" },
  { match: "signin", pct: 20, label: "Sign-in page" },
  { match: "login", pct: 20, label: "Sign-in page" },
  { match: "index", pct: 10, label: "Portal home opened" }
];

const AUTOMATION_ITEMS = [
  { key: "autoSignIn", label: "Auto sign-in", proOnly: false },
  { key: "autoOtpFill", label: "Auto OTP fill", proOnly: false },
  { key: "autoClosePopups", label: "Auto close popups", proOnly: false },
  { key: "autoNavigate", label: "Auto navigate", proOnly: false },
  { key: "autoUploadPdf", label: "Auto upload PDF", proOnly: false },
  { key: "autoMissionCenter", label: "Auto mission/center", proOnly: false },
  { key: "autoSlotRotation", label: "Auto slot rotation", proOnly: true },
  { key: "apiMode", label: "API mode (no UI clicks)", proOnly: true },
  { key: "autoConfirmPopup", label: "Auto confirm popup after every step", proOnly: true },
  { key: "autoRestart", label: "Auto restart after session out / tab close", proOnly: true }
];

const I18N = {
  en: {
    profile: "PROFILE", ivacAccount: "IVAC ACCOUNT", phone: "PHONE", password: "PASSWORD",
    otpNote: "Auto-fills from Phone App or type 6-digit OTP & press Enter.",
    selectBgd: "SELECT BGD FILES", navRun: "RUN", navSettings: "SETTINGS",
    navSaved: "SAVED", navLicense: "LICENSE"
  },
  bn: {
    profile: "প্রোফাইল", ivacAccount: "IVAC অ্যাকাউন্ট", phone: "মোবাইল", password: "পাসওয়ার্ড",
    otpNote: "ফোন অ্যাপ থেকে অটো-OTP আসবে, অথবা ৬ ডিজিট লিখে Enter চাপুন।",
    selectBgd: "BGD ফাইল নির্বাচন", navRun: "চালান", navSettings: "সেটিং",
    navSaved: "সেভড", navLicense: "লাইসেন্স"
  }
};

function createDefaultProfile(name) {
  return {
    name, ivacMobile: "", ivacPassword: "", mission: "Dhaka",
    center: "DHAKA", preferredDates: [], slots: [null, null, null, null]
  };
}

let state = {
  profiles: [createDefaultProfile("Person 1")],
  activeProfileIdx: 0,
  lang: "en",
  progressPct: 0,
  timerSec: APP_CONFIG.BOOKING_TIMER_SECONDS || 900,
  running: false,
  runStatus: "idle",
  activityLogs: [{ ts: "--:--:--", text: "Ready — waiting for START.", level: "info" }],
  volume: 80,
  autoDetect: true,
  savedIds: [],
  savedBgds: [],
  automation: {
    autoSignIn: true, autoOtpFill: true, autoClosePopups: true, autoNavigate: true,
    autoUploadPdf: true, autoMissionCenter: true, autoSlotRotation: true,
    apiMode: false, autoConfirmPopup: true, autoRestart: false
  },
  phoneOtpEnabled: false,
  clientKey: "",
  pacing: { gap: 20, wait429: 25, months: 2, minGap: 8, cooldown429: 4, cooldownMin: 3 }
};

let currentLicense = null;
let keyVisible = false;
let pendingBgdUpload = null;
let timerId = null;
let heartbeatTimer = null;
let toastTimer = null;
let lastAlertedUrl = "";
let otpPollTimer = null;
let otpPollInFlight = false;
let lastReceivedOtpTs = 0;
let startTampered = false;
let guardObserver = null;

function activeProfile() {
  if (!state.profiles.length) state.profiles = [createDefaultProfile("Person 1")];
  if (state.activeProfileIdx >= state.profiles.length) state.activeProfileIdx = 0;
  return state.profiles[state.activeProfileIdx];
}

async function saveState() {
  try {
    await chrome.storage.local.set({ badshahStateV3: state });
  } catch {
    showToast("Storage full: remove old PDFs");
  }
}

function nowTimeStr() {
  return new Date().toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function renderLogs() {
  const box = $("cmdLogBox");
  if (!box) return;
  const logs = Array.isArray(state.activityLogs) ? state.activityLogs : [];
  box.innerHTML = logs.length
    ? logs
        .map((l) => `<div class="cmd-log-line ${l.level || ""}">[${l.ts || "--:--:--"}] ${String(l.text || "").replace(/</g, "&lt;")}</div>`)
        .join("")
    : `<div class="cmd-log-line">[${nowTimeStr()}] Log cleared.</div>`;
  box.scrollTop = box.scrollHeight;
}

async function addLog(text, level = "info", persist = true) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return;
  if (!Array.isArray(state.activityLogs)) state.activityLogs = [];
  state.activityLogs.push({ ts: nowTimeStr(), text: clean, level });
  if (state.activityLogs.length > 80) state.activityLogs = state.activityLogs.slice(-80);
  renderLogs();
  if (persist) await saveState();
}

function setProgress(pct) {
  state.progressPct = Math.max(0, Math.min(100, Math.round(Number(pct || 0))));
  if ($("stepPercentLabel")) $("stepPercentLabel").textContent = `${state.progressPct}%`;
  if ($("stepProgressFill")) $("stepProgressFill").style.width = `${state.progressPct}%`;
}

async function sendToActiveTab(message) {
  if (!chrome.tabs) return null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return null;
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    return null;
  }
}

function showToast(msg) {
  const el = $("toastBar");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function formatKeyInput(raw) {
  const clean = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  return clean.match(/.{1,4}/g)?.join("-") || clean;
}

function generateClientKey() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let candidate = "";
  do {
    const chars = [];
    while (chars.length < 8) {
      const buf = crypto.getRandomValues(new Uint8Array(16));
      for (let i = 0; i < buf.length && chars.length < 8; i++) {
        if (buf[i] < 224) chars.push(alphabet[buf[i] % 32]);
      }
    }
    candidate = `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}`;
  } while (RESERVED_CLIENT_KEYS.has(candidate));
  return candidate;
}

function isValidClientKey(key) {
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(key || "")) && !RESERVED_CLIENT_KEYS.has(key);
}

async function registerClientKeyOnServer(newKey, oldKey = "") {
  try {
    const deviceHash = await getOrCreateDeviceHash();
    const deviceType = await getOrCreateDeviceType();
    const res = await fetch(`${APP_CONFIG.API_BASE_URL}/otp/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Device-Hash": deviceHash,
        "X-Device-Type": deviceType,
        "X-License-Key": currentLicense?.license_key || ""
      },
      body: JSON.stringify({ clientKey: newKey, oldClientKey: oldKey })
    });
    if (res.status === 409) return { ok: false, conflict: true };
    return { ok: res.ok, conflict: false };
  } catch {
    return { ok: true, conflict: false };
  }
}

async function ensureUniqueClientKey(forceRegenerate = false) {
  const previousKey = state.clientKey || "";
  let needsNew = forceRegenerate || !isValidClientKey(previousKey);
  if (!needsNew) {
    const check = await registerClientKeyOnServer(previousKey, "");
    if (check.conflict) needsNew = true;
  }
  if (needsNew) {
    let claimed = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateClientKey();
      const reg = await registerClientKeyOnServer(candidate, isValidClientKey(previousKey) ? previousKey : "");
      if (reg.ok || !reg.conflict) { claimed = candidate; break; }
    }
    if (claimed) {
      state.clientKey = claimed;
      await chrome.storage.local.remove(["pendingPhoneOtp"]);
      await saveState();
    }
  }
  if ($("clientKeyBadge")) $("clientKeyBadge").textContent = state.clientKey || "--------";
  return state.clientKey;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read PDF file"));
    reader.readAsDataURL(file);
  });
}

function normalizeCenterName(raw) {
  const c = String(raw || "").toUpperCase().trim();
  if (c === "CHITTAGONG") return "CHATTOGRAM";
  if (c === "JESSORE") return "JASHORE";
  if (c === "JFP") return "DHAKA";
  return c || "UNKNOWN";
}

function normalizeNameKey(name) {
  return String(name || "").toUpperCase().replace(/[^A-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function fillExtensionOtpBoxes(code) {
  const digits = String(code || "").replace(/\D/g, "").slice(0, 6);
  const otpInputs = Array.from(document.querySelectorAll(".otp-digit"));
  otpInputs.forEach((inp, idx) => { inp.value = digits[idx] || ""; });
}

async function pollPhoneOtpOnce() {
  if (otpPollInFlight || !currentLicense || !state.phoneOtpEnabled || !isValidClientKey(state.clientKey)) return;
  otpPollInFlight = true;
  try {
    const deviceHash = await getOrCreateDeviceHash();
    const deviceType = await getOrCreateDeviceType();
    const endpoint = `${APP_CONFIG.API_BASE_URL}/otp/poll?clientKey=${encodeURIComponent(state.clientKey)}`;
    const res = await fetch(endpoint, {
      method: "GET",
      cache: "no-store",
      headers: {
        "X-Device-Hash": deviceHash,
        "X-Device-Type": deviceType,
        "X-License-Key": currentLicense?.license_key || ""
      }
    });
    if (res.status === 409) {
      await ensureUniqueClientKey(true);
      await addLog(`OTP client key rotated to ${state.clientKey}`, "warn");
      return;
    }
    if (!res.ok) return;
    const payload = await res.json().catch(() => ({}));
    if (!payload.ok || !payload.hasOtp || !payload.otp) return;
    const ts = Number(payload.receivedAt || Date.now());
    if (ts === lastReceivedOtpTs) return;
    lastReceivedOtpTs = ts;
    const code = String(payload.otp).replace(/\D/g, "").slice(0, 6);
    if (code.length < 4) return;
    fillExtensionOtpBoxes(code);
    navigator.clipboard.writeText(code).catch(() => {});
    await chrome.storage.local.set({ pendingPhoneOtp: { code, receivedAt: Date.now() } });
    const tabRes = await sendToActiveTab({ type: "FILL_OTP", code });
    if (tabRes?.ok) {
      await chrome.storage.local.remove(["pendingPhoneOtp"]);
      await addLog(`OTP filled & sent from SMS Forwarder (${code})`, "ok");
    } else {
      await addLog(`OTP received from phone (${code}) — waiting for OTP box`, "warn");
    }
  } catch {
    // Ignore transient network errors
  } finally {
    otpPollInFlight = false;
  }
}

function startPhoneOtpPolling() {
  if (otpPollTimer) clearInterval(otpPollTimer);
  const ms = Number(APP_CONFIG.OTP_POLL_INTERVAL_MS || 3000);
  otpPollTimer = setInterval(pollPhoneOtpOnce, ms);
  pollPhoneOtpOnce();
}

// PDF Helpers
async function tryDecompressStream(sliceBytes) {
  for (const algo of ["deflate", "deflate-raw"]) {
    try {
      const ds = new DecompressionStream(algo);
      const writer = ds.writable.getWriter();
      writer.write(sliceBytes);
      writer.close();
      const inflated = await new Response(ds.readable).arrayBuffer();
      if (inflated.byteLength > 0) return new TextDecoder("latin1").decode(inflated);
    } catch {}
  }
  return "";
}
function unescapePdfLiteral(str) {
  return str.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n").replace(/\\r/g, " ").replace(/\\t/g, " ");
}
function decodePdfHex(hexStr) {
  const clean = hexStr.replace(/[^0-9A-Fa-f]/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out;
}
function extractReadablePdfText(streamText) {
  const lines = [];
  const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
  let m;
  while ((m = tjArrayRegex.exec(streamText)) !== null) {
    let seg = "";
    const tokRx = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]+)>/g;
    let tok;
    while ((tok = tokRx.exec(m[1])) !== null) {
      if (tok[1] !== undefined) seg += unescapePdfLiteral(tok[1]);
      else if (tok[2] !== undefined) seg += decodePdfHex(tok[2]);
    }
    if (seg.trim()) lines.push(seg.trim());
  }
  return lines.join("\n");
}
function cleanNameCandidate(raw) {
  if (!raw) return "";
  const cleaned = raw.split("\n")[0].replace(/[^A-Za-z.\s'-]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length >= 2 ? cleaned.toUpperCase() : "";
}
function extractApplicantName(cleanText) {
  const s = cleanNameCandidate(cleanText.match(/Surname[^A-Z]*([A-Z][A-Z\s.'-]{1,40})/i)?.[1] || "");
  const g = cleanNameCandidate(cleanText.match(/Given\s*Name[^A-Z]*([A-Z][A-Z\s.'-]{1,40})/i)?.[1] || "");
  return `${g} ${s}`.trim();
}
function extractCenterAndCommission(upperText, bgd) {
  for (const c of CENTERS) {
    if (upperText.includes(c)) {
      const center = normalizeCenterName(c);
      const mission = CENTER_TO_MISSION[center] || "Dhaka";
      return { center, mission, highCommission: MISSION_TO_HCI_LABEL[mission] || center };
    }
  }
  if (bgd?.startsWith("BGDD")) return { center: "DHAKA", mission: "Dhaka", highCommission: "HCI Dhaka" };
  return { center: "UNKNOWN", mission: "", highCommission: "Unknown HCI" };
}
function toIsoDate(y, m, d) {
  const year = Number(y), month = Number(m), day = Number(d);
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function extractWebfileDate(cleanText, rawLatin) {
  const m = cleanText.toUpperCase().match(/\b(\d{1,2})[\s\-\/\.]+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-\/\.]+(\d{4})\b/);
  if (m) return { iso: toIsoDate(m[3], MONTHS_MAP[m[2]], m[1]) };
  const c = rawLatin.match(/\/CreationDate\s*\(D:(\d{4})(\d{2})(\d{2})/);
  if (c) return { iso: toIsoDate(c[1], c[2], c[3]) };
  return null;
}
function getWebfileValidity(createdDateIso) {
  if (!createdDateIso) return { known: false, expired: false, daysOld: null, label: "Date Unknown" };
  const [y, m, d] = createdDateIso.split("-").map(Number);
  const diffDays = Math.floor((Date.now() - new Date(y, m - 1, d).getTime()) / 86400000);
  if (diffDays > 30) return { known: true, expired: true, daysOld: diffDays, label: `Expired: ${diffDays}d` };
  return { known: true, expired: false, daysOld: Math.max(0, diffDays), label: `Valid: ${Math.max(0, diffDays)}d` };
}
async function extractPdfMeta(file) {
  const [buffer, fileDataUrl] = await Promise.all([file.arrayBuffer(), fileToDataUrl(file)]);
  const bytes = new Uint8Array(buffer);
  const rawLatin = new TextDecoder("latin1").decode(bytes);
  const cleanText = `${file.name}\n${extractReadablePdfText(rawLatin)}`;
  const upperFull = `${cleanText}\n${rawLatin}`.toUpperCase();
  const bgd = upperFull.match(/\bBGD[A-Z0-9]{7,16}\b/)?.[0] || "NO-BGD";
  const applicantName = extractApplicantName(cleanText);
  const { center, mission, highCommission } = extractCenterAndCommission(upperFull, bgd);
  const dateObj = extractWebfileDate(cleanText, rawLatin);
  return { fileName: file.name, applicantName, bgd, center, mission, highCommission, createdDateIso: dateObj?.iso || "", fileDataUrl };
}
function autoApplyPrimaryPdfToProfile(meta) {
  if (!state.autoDetect || !meta) return;
  const prof = activeProfile();
  if (meta.mission) prof.mission = meta.mission;
  if (meta.center && meta.center !== "UNKNOWN") {
    const supported = ["DHAKA", "CHATTOGRAM", "SYLHET", "RAJSHAHI", "KHULNA", "RANGPUR", "JASHORE"];
    prof.center = supported.includes(meta.center) ? meta.center : (MISSION_TO_CENTER[prof.mission] || "DHAKA");
  }
  if ($("missionSelect")) $("missionSelect").value = prof.mission;
  if ($("centerSelect")) $("centerSelect").value = prof.center;
}
function evaluateSlots(slots) {
  const primaryCenter = normalizeCenterName(slots[0]?.center || "");
  const seenBgds = new Set();
  const seenNames = new Set();
  return slots.map((slot, i) => {
    if (!slot) return { valid: false, issues: [], validity: null };
    const issues = [];
    const validity = getWebfileValidity(slot.createdDateIso);
    if (validity.expired) issues.push(`Expired (${validity.daysOld}d)`);
    const slotCenter = normalizeCenterName(slot.center || "");
    if (i > 0 && primaryCenter !== "UNKNOWN" && slotCenter !== "UNKNOWN" && slotCenter !== primaryCenter) {
      issues.push(`Wrong IVAC (${slotCenter})`);
    }
    if (slot.bgd && slot.bgd !== "NO-BGD" && slot.bgd !== "MANUAL") {
      if (seenBgds.has(slot.bgd)) issues.push("Duplicate BGD");
      else seenBgds.add(slot.bgd);
    }
    const nk = normalizeNameKey(slot.applicantName || slot.title || "");
    if (nk && nk.length >= 3) {
      if (seenNames.has(nk)) issues.push("Duplicate Name");
      else seenNames.add(nk);
    }
    return { valid: issues.length === 0 && Boolean(slot.fileDataUrl), issues, validity };
  });
}
function getAllSlotIssuesText() {
  const evals = evaluateSlots(activeProfile().slots);
  return evals.map((ev, i) => ev.issues.length ? `${i === 0 ? "Primary" : `File ${i + 1}`}: ${ev.issues.join(", ")}` : "").filter(Boolean).join(" | ");
}

function detectSiteProgress(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    const isLive = host === APP_CONFIG.LIVE_HOST || host.endsWith(".ivacbd.com");
    const isDemo = host === APP_CONFIG.DEMO_HOST || parsed.protocol === "file:";
    if (!isLive && !isDemo) return null;
    const path = parsed.pathname.toLowerCase();
    for (const rule of PAGE_PROGRESS_MAP) {
      if (path.includes(rule.match)) return { mode: isLive ? "LIVE" : "DEMO", ...rule };
    }
    return { mode: isLive ? "LIVE" : "DEMO", pct: 10, label: "Portal opened", playAlert: false };
  } catch {
    return null;
  }
}

async function syncActiveTab() {
  if (!chrome.tabs) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return;
    const info = detectSiteProgress(tab.url);
    if (!info) return;
    if (currentLicense && info.pct !== state.progressPct) {
      setProgress(info.pct);
      await addLog(`[${info.mode}] ${info.label} (${info.pct}%)`, "info", false);
      if (state.runStatus === "running" && info.pct >= 90) {
        await stopAutomationOnly();
        await addLog("Payment page reached — automation stopped", "ok");
        showToast("Payment page reached!");
      }
      await saveState();
      if (info.pct === 35 && state.runStatus === "running" && state.phoneOtpEnabled) pollPhoneOtpOnce();
      if (info.playAlert && state.runStatus === "running" && lastAlertedUrl !== tab.url) {
        lastAlertedUrl = tab.url;
        chrome.runtime.sendMessage({ type: "PLAY_ALERT", volume: state.volume / 100 }).catch(() => {});
      }
    }
  } catch {}
}

function startTabTracker() {
  syncActiveTab();
  chrome.tabs?.onUpdated?.addListener((_id, changeInfo, tab) => {
    if (tab.active && (changeInfo.url || changeInfo.status === "complete")) syncActiveTab();
  });
  chrome.tabs?.onActivated?.addListener(() => syncActiveTab());
}

function clearTimerInterval() {
  if (timerId) { clearInterval(timerId); timerId = null; }
}
function startTimerInterval() {
  if (timerId) return;
  timerId = setInterval(() => {
    if (state.timerSec > 0) { state.timerSec -= 1; renderTimer(); }
    else stopAutomationOnly();
  }, 1000);
}

function stopHeartbeat() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
}
function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(async () => {
    const res = await checkRealtimeLicense();
    if (!res.active) {
      currentLicense = null;
      await stopAutomationOnly();
      applyLicenseLockState(res.reason || "License invalid or expired.");
      await addLog(`License check failed: ${res.reason || "Expired/Invalid"}`, "err");
    } else {
      await addLog("Auto license check: valid", "ok");
    }
  }, LICENSE_HEARTBEAT_MS);
}

function installStartTamperGuard() {
  const btn = $("startPauseBtn");
  const shell = $("appShell");
  if (!btn || !shell) return;
  if (guardObserver) guardObserver.disconnect();
  const checkTamper = () => {
    if (!currentLicense && (!btn.disabled || !shell.classList.contains("is-locked"))) {
      startTampered = true;
      shell.classList.add("is-locked");
      btn.disabled = true;
    }
  };
  guardObserver = new MutationObserver(checkTamper);
  guardObserver.observe(btn, { attributes: true, attributeFilter: ["disabled", "class"] });
  guardObserver.observe(shell, { attributes: true, attributeFilter: ["class"] });
}

function renderRunButtons() {
  const btn = $("startPauseBtn");
  const badge = $("runStateBadge");
  if (btn) {
    btn.classList.remove("btn-start", "btn-pause", "btn-resume");
    if (state.runStatus === "running") { btn.textContent = "\u275A\u275A PAUSE"; btn.classList.add("btn-pause"); }
    else if (state.runStatus === "paused") { btn.textContent = "\u25B6 RESUME"; btn.classList.add("btn-resume"); }
    else { btn.textContent = "\u25B6 START"; btn.classList.add("btn-start"); }
  }
  if (badge) {
    badge.classList.remove("running", "paused");
    if (state.runStatus === "running") { badge.textContent = "RUNNING"; badge.classList.add("running"); }
    else if (state.runStatus === "paused") { badge.textContent = "PAUSED"; badge.classList.add("paused"); }
    else { badge.textContent = "IDLE"; }
  }
}

async function handleStartPauseResumeClick() {
  const btn = $("startPauseBtn");
  if (state.runStatus === "idle") {
    if (btn) btn.disabled = true;
    setProgress(5);
    await addLog("Checking license key validation...", "info", false);

    if (startTampered || !currentLicense) {
      startTampered = false;
      const gate = await verifyStartRun();
      currentLicense = null;
      applyLicenseLockState(gate.error || "Tampered START blocked — temp ban applied.");
      setProgress(0);
      await addLog(`Validation failed: ${gate.error || "Temp ban triggered"}`, "err");
      showToast(gate.error || "Temp ban triggered");
      return;
    }

    const gate = await verifyStartRun();
    if (!gate.allowed) {
      if (gate.code === "INVALID_KEY" || gate.code === "KEY_BANNED" || gate.code === "DEVICE_RESET") {
        currentLicense = null;
        applyLicenseLockState(gate.error);
      } else if (btn) {
        btn.disabled = false;
      }
      setProgress(0);
      await addLog(`Validation failed: ${gate.error}`, "err");
      showToast(gate.error || "Validation failed");
      return;
    }

    currentLicense = gate.license;
    await addLog("Validation successful", "ok", false);
    evaluateSlots(activeProfile().slots);
    state.runStatus = "running";
    state.running = true;
    if (btn) btn.disabled = false;
    setProgress(15);
    await addLog("Starting slot booking", "ok");
    startTimerInterval();
    renderRunButtons();
    await sendToActiveTab({ type: "START_AUTOMATION" });
  } else if (state.runStatus === "running") {
    state.runStatus = "paused";
    state.running = false;
    clearTimerInterval();
    await addLog("Automation paused", "warn");
    renderRunButtons();
    await sendToActiveTab({ type: "PAUSE_AUTOMATION" });
  } else if (state.runStatus === "paused") {
    state.runStatus = "running";
    state.running = true;
    await addLog("Resuming slot booking", "ok");
    startTimerInterval();
    renderRunButtons();
    await sendToActiveTab({ type: "RESUME_AUTOMATION" });
  }
}

async function stopAutomationOnly() {
  state.runStatus = "idle";
  state.running = false;
  clearTimerInterval();
  await saveState();
  renderRunButtons();
  await sendToActiveTab({ type: "STOP_AUTOMATION" });
}

async function fullResetWorkspace() {
  state.runStatus = "idle";
  state.running = false;
  clearTimerInterval();
  state.timerSec = APP_CONFIG.BOOKING_TIMER_SECONDS || 900;
  setProgress(0);
  lastAlertedUrl = "";
  const prof = activeProfile();
  prof.ivacMobile = "";
  prof.ivacPassword = "";
  prof.slots = [null, null, null, null];
  if ($("runSavedIdSelect")) $("runSavedIdSelect").value = "";
  document.querySelectorAll(".otp-digit").forEach((inp) => { inp.value = ""; });
  await chrome.storage.local.remove(["pendingPhoneOtp"]);
  await addLog("Workspace reset — ready for START.", "info");
  await sendToActiveTab({ type: "STOP_AUTOMATION" });
  hydrateProfileInputs();
  renderTimer();
  renderRunButtons();
}

function applyLicenseLockState(lockReason = "") {
  const isUnlocked = Boolean(currentLicense);
  const paid = isPaidUser(currentLicense);
  const shell = $("appShell");
  if (shell) shell.classList.toggle("is-locked", !isUnlocked);
  const badge = $("headerStatusBadge");
  if (badge) {
    badge.textContent = isUnlocked ? "active" : "locked";
    badge.classList.toggle("active", isUnlocked);
    badge.classList.toggle("locked", !isUnlocked);
  }
  if ($("tierHeaderTag")) $("tierHeaderTag").textContent = isUnlocked ? (paid ? "PRO" : "FREE") : "LOCKED";
  if ($("versionTag")) $("versionTag").textContent = `v${APP_CONFIG.VERSION}`;
  const banner = $("lockedBanner");
  if (banner) banner.classList.toggle("hidden", isUnlocked);
  if (!isUnlocked) {
    stopAutomationOnly();
    if ($("lockedTitle")) $("lockedTitle").textContent = lockReason ? "Access restricted" : "Automation locked";
    if ($("lockedDesc")) $("lockedDesc").textContent = lockReason || "Activate a license key to enable START.";
  }
  document.querySelectorAll(".lockable").forEach((node) => { node.disabled = !isUnlocked; });
  $("licenseActivateBox")?.classList.toggle("hidden", isUnlocked);
  $("licenseActiveBox")?.classList.toggle("hidden", !isUnlocked);
  if ($("licVersion")) $("licVersion").textContent = APP_CONFIG.VERSION;
  if ($("licTier")) $("licTier").textContent = isUnlocked ? (paid ? "PAID (PRO)" : "FREE") : "LOCKED";
  if ($("licExpiry")) $("licExpiry").textContent = isUnlocked ? (currentLicense.expires_at ? new Date(currentLicense.expires_at).toLocaleString() : "Permanent") : "-";
  if ($("licDevice")) $("licDevice").textContent = isUnlocked ? `${currentLicense.used_devices || 1} / ${currentLicense.max_devices || 1}` : "-";
  if (isUnlocked && $("licenseKeyDisplay")) {
    $("licenseKeyDisplay").textContent = keyVisible ? currentLicense.license_key : "\u2022\u2022\u2022\u2022-\u2022\u2022\u2022\u2022-\u2022\u2022\u2022\u2022-\u2022\u2022\u2022\u2022";
  }
  if ($("toggleKeyVisBtn")) $("toggleKeyVisBtn").textContent = keyVisible ? "Hide" : "Show";
  const errEl = $("licenseErrorMsg");
  if (errEl) {
    if (!isUnlocked && lockReason) { errEl.textContent = lockReason; errEl.classList.remove("hidden"); }
    else errEl.classList.add("hidden");
  }
  renderAutomationToggles();
  renderRunButtons();
  renderReadiness();
}

async function syncRealtimeLicense() {
  const res = await checkRealtimeLicense();
  if (res.active && res.license) {
    currentLicense = res.license;
    applyLicenseLockState("");
    syncActiveTab();
  } else {
    currentLicense = null;
    keyVisible = false;
    applyLicenseLockState(res.reason || "");
  }
}

function renderReadiness() {
  const pill = $("readinessBadge");
  if (!pill) return;
  const evals = evaluateSlots(activeProfile().slots);
  const validCount = evals.filter((e) => e.valid).length;
  const ready = Boolean(currentLicense && evals[0]?.valid && validCount >= 1);
  pill.textContent = ready ? `READY (${validCount})` : "SETUP";
  pill.classList.toggle("ok", ready);
}

function buildSavedBgdOptionsHtml(selectedId) {
  const opts = ['<option value="">-- Select Saved BGD --</option>'];
  for (const item of state.savedBgds) {
    const sel = selectedId && selectedId === item.id ? "selected" : "";
    opts.push(`<option value="${item.id}" ${sel}>${item.applicantName || item.title} (${item.bgd} - ${item.center})</option>`);
  }
  return opts.join("");
}

function renderAllBgdSlots() {
  const prof = activeProfile();
  const evals = evaluateSlots(prof.slots);
  const validCount = evals.filter((e) => e.valid).length;
  const selectedCount = prof.slots.filter(Boolean).length;
  if ($("runSelectedCount")) $("runSelectedCount").textContent = `${validCount}/${selectedCount} valid (max 4)`;
  const renderInto = (containerId) => {
    const wrap = $(containerId);
    if (!wrap) return;
    wrap.innerHTML = "";
    for (let i = 0; i < 4; i++) {
      const slot = prof.slots[i];
      const ev = evals[i];
      const hasError = Boolean(slot && ev.issues.length > 0);
      const row = document.createElement("div");
      row.className = `bgd-slot-row ${hasError ? "mismatch" : ""}`;
      let metaHtml = '<span style="color:#8cb8de;">No file selected</span>';
      if (slot) {
        const valObj = ev.validity || getWebfileValidity(slot.createdDateIso);
        metaHtml = `<div><strong style="color:#e0f2fe;">${slot.applicantName || slot.title || "Unnamed"}</strong> &middot; <span style="color:#00f0ff;font-weight:700;">${slot.bgd}</span></div><div style="margin-top:2px;"><span style="color:#7dd3fc;">${slot.highCommission || slot.center}</span> &middot; <span style="color:${valObj.expired ? "#fda4af" : "#86efac"};font-weight:700;">${valObj.label}</span></div>`;
      }
      row.innerHTML = `
        <div class="row-between">
          <div class="row-gap-sm"><span class="slot-num">${i + 1}</span><strong>${i === 0 ? "Primary Applicant" : `Applicant ${i + 1}`}</strong></div>
          <div class="row-gap-sm">
            <label class="btn btn-neon sm-btn" style="cursor:pointer; flex:0 0 auto;">+ File<input type="file" accept=".pdf" class="slot-direct-file hidden" data-idx="${i}" /></label>
            ${slot ? `<button type="button" class="hdr-icon slot-clear-btn" data-idx="${i}" title="Clear">x</button>` : ""}
          </div>
        </div>
        <select class="slot-saved-select" data-idx="${i}">${buildSavedBgdOptionsHtml(slot?.savedId || "")}</select>
        <div class="bgd-meta">${metaHtml}</div>
      `;
      wrap.appendChild(row);
    }
    wrap.querySelectorAll(".slot-saved-select").forEach((sel) => sel.addEventListener("change", async (e) => {
      const idx = Number(e.target.dataset.idx);
      const found = state.savedBgds.find((x) => x.id === e.target.value);
      prof.slots[idx] = found ? { ...found, savedId: found.id } : null;
      if (idx === 0 && found) autoApplyPrimaryPdfToProfile(found);
      await saveState(); renderAllBgdSlots();
    }));
    wrap.querySelectorAll(".slot-direct-file").forEach((inp) => inp.addEventListener("change", async (e) => {
      const idx = Number(e.target.dataset.idx);
      const file = e.target.files?.[0];
      if (!file) return;
      const meta = await extractPdfMeta(file);
      prof.slots[idx] = { savedId: "", title: meta.applicantName || file.name, ...meta };
      if (idx === 0) autoApplyPrimaryPdfToProfile(meta);
      await addLog(`PDF ${idx + 1} loaded: ${meta.applicantName || file.name} | ${meta.bgd} | ${meta.center}`, "ok");
      renderAllBgdSlots();
    }));
    wrap.querySelectorAll(".slot-clear-btn").forEach((btn) => btn.addEventListener("click", async () => {
      prof.slots[Number(btn.dataset.idx)] = null;
      await saveState(); renderAllBgdSlots();
    }));
  };
  renderInto("runBgdSlots");
  renderInto("settingsWebfilesList");
  const warningText = getAllSlotIssuesText();
  for (const id of ["runMismatchAlert", "settingsMismatchAlert"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = warningText;
    el.classList.toggle("hidden", !warningText);
  }
  renderReadiness();
}

function renderSavedIds() {
  if ($("savedIdsCount")) $("savedIdsCount").textContent = `${state.savedIds.length} saved`;
  const dd = $("runSavedIdSelect");
  if (dd) dd.innerHTML = '<option value="">-- Load Saved ID --</option>' + state.savedIds.map((x) => `<option value="${x.id}">${x.title} (${x.mobile})</option>`).join("");
  const list = $("savedIdsList");
  if (!list) return;
  list.innerHTML = state.savedIds.length ? "" : '<div class="micro-hint">No saved IVAC IDs yet.</div>';
  state.savedIds.forEach((item) => {
    const card = document.createElement("div");
    card.className = "saved-item";
    card.innerHTML = `<div><div class="saved-title">${item.title}</div><div class="saved-sub">${item.mobile}</div></div><div class="row-gap-sm"><button type="button" class="btn btn-glass sm-btn load-id-btn" data-id="${item.id}" style="flex:0 0 auto;">Use</button><button type="button" class="hdr-icon del-id-btn" data-id="${item.id}">x</button></div>`;
    list.appendChild(card);
  });
  list.querySelectorAll(".load-id-btn").forEach((b) => b.addEventListener("click", async () => {
    const found = state.savedIds.find((x) => x.id === b.dataset.id);
    if (!found) return;
    activeProfile().ivacMobile = found.mobile;
    activeProfile().ivacPassword = found.password;
    hydrateProfileInputs(); await saveState(); switchTab("run");
  }));
  list.querySelectorAll(".del-id-btn").forEach((b) => b.addEventListener("click", async () => {
    state.savedIds = state.savedIds.filter((x) => x.id !== b.dataset.id);
    await saveState(); renderSavedIds();
  }));
}

function renderSavedBgds() {
  if ($("savedBgdsCount")) $("savedBgdsCount").textContent = `${state.savedBgds.length} saved`;
  const list = $("savedBgdsList");
  if (!list) return;
  list.innerHTML = state.savedBgds.length ? "" : '<div class="micro-hint">No saved BGD files yet.</div>';
  state.savedBgds.forEach((item) => {
    const card = document.createElement("div");
    card.className = "saved-item";
    card.innerHTML = `<div><div class="saved-title">${item.applicantName || item.title}</div><div class="saved-sub">${item.bgd} &middot; ${item.center}</div></div><button type="button" class="hdr-icon del-bgd-btn" data-id="${item.id}">x</button>`;
    list.appendChild(card);
  });
  list.querySelectorAll(".del-bgd-btn").forEach((b) => b.addEventListener("click", async () => {
    state.savedBgds = state.savedBgds.filter((x) => x.id !== b.dataset.id);
    await saveState(); renderSavedBgds();
  }));
  renderAllBgdSlots();
}

function renderTimer() {
  const m = String(Math.floor(state.timerSec / 60)).padStart(2, "0");
  const s = String(state.timerSec % 60).padStart(2, "0");
  if ($("timerChip")) $("timerChip").textContent = `${m}:${s}`;
}

function renderPreferredDates() {
  const prof = activeProfile();
  if ($("prefDateCount")) $("prefDateCount").textContent = `${prof.preferredDates.length} / 4`;
  const wrap = $("prefDatesList");
  if (!wrap) return;
  wrap.innerHTML = "";
  prof.preferredDates.forEach((dt) => {
    const chip = document.createElement("span");
    chip.className = "date-chip";
    chip.innerHTML = `${dt} <button type="button" data-dt="${dt}">x</button>`;
    chip.querySelector("button").addEventListener("click", async () => {
      prof.preferredDates = prof.preferredDates.filter((d) => d !== dt);
      await saveState(); renderPreferredDates();
    });
    wrap.appendChild(chip);
  });
}

function renderAutomationToggles() {
  const wrap = $("automationToggles");
  if (!wrap) return;
  wrap.innerHTML = "";
  const isUnlocked = Boolean(currentLicense);
  const paid = isPaidUser(currentLicense);
  AUTOMATION_ITEMS.forEach((item) => {
    const disabled = !isUnlocked || (item.proOnly && !paid);
    const row = document.createElement("div");
    row.className = "toggle-item";
    row.innerHTML = `<span>${item.label}${item.proOnly ? '<span class="pro-mini-tag">PRO</span>' : ""}</span><label class="switch"><input type="checkbox" class="lockable" data-key="${item.key}" ${state.automation[item.key] ? "checked" : ""} ${disabled ? "disabled" : ""} /><span class="slider"></span></label>`;
    row.querySelector("input").addEventListener("change", async (e) => {
      state.automation[item.key] = e.target.checked;
      await saveState();
    });
    wrap.appendChild(row);
  });
}

function hydrateProfileInputs() {
  const prof = activeProfile();
  if ($("profilePill")) $("profilePill").textContent = prof.name;
  if ($("webfileProfileLabel")) $("webfileProfileLabel").textContent = prof.name;
  if ($("ivacMobile")) $("ivacMobile").value = prof.ivacMobile || "";
  if ($("ivacPassword")) $("ivacPassword").value = prof.ivacPassword || "";
  if ($("missionSelect")) $("missionSelect").value = prof.mission || "Dhaka";
  if ($("centerSelect")) $("centerSelect").value = prof.center || "DHAKA";
  renderPreferredDates(); renderAllBgdSlots();
}

function renderLanguage() {
  const isBn = state.lang === "bn";
  $("langEnBtn")?.classList.toggle("active", !isBn);
  $("langBnBtn")?.classList.toggle("active", isBn);
  const dict = I18N[state.lang] || I18N.en;
  document.querySelectorAll("[data-i18n]").forEach((el) => { if (dict[el.dataset.i18n]) el.textContent = dict[el.dataset.i18n]; });
}

function switchTab(tabName) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === `tab-${tabName}`));
  $("stickyRunControls")?.classList.toggle("hidden", tabName !== "run");
}

function renderUpdateModal(verState) {
  const modal = $("updateModal");
  if (!modal) return;
  if (verState?.showUpdatePopup && verState.updateAvailable) {
    if ($("updateModalTitle")) $("updateModalTitle").textContent = `Update Pushed: v${verState.latestVersion}`;
    if ($("updateModalNotes")) $("updateModalNotes").textContent = verState.changelog || "New release ready.";
    if ($("updateDownloadBtn")) $("updateDownloadBtn").href = verState.downloadUrl || "#";
    modal.classList.remove("hidden");
  } else modal.classList.add("hidden");
}

function attachListeners() {
  document.querySelectorAll(".nav-btn").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  on("bannerActivateBtn", "click", () => { switchTab("license"); $("licenseKeyInput")?.focus(); });
  on("langEnBtn", "click", async () => { state.lang = "en"; renderLanguage(); await saveState(); });
  on("langBnBtn", "click", async () => { state.lang = "bn"; renderLanguage(); await saveState(); });
  on("cookieModalBtn", "click", () => $("cookieModal")?.classList.remove("hidden"));
  on("closeCookieModalBtn", "click", () => $("cookieModal")?.classList.add("hidden"));
  on("closeBtn", "click", () => window.close());
  on("clearLogBtn", "click", async () => { state.activityLogs = []; renderLogs(); await saveState(); });

  on("copyCookieSessionBtn", "click", async () => {
    if (!currentLicense) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = "Activate license first to copy session.";
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https?:/.test(tab.url)) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = "Open the target site tab first.";
      return;
    }
    const res = await chrome.runtime.sendMessage({ type: "EXPORT_COOKIES", url: tab.url });
    if (!res?.ok) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = res?.error || "Export failed.";
      return;
    }
    if ($("cookieExportOut")) $("cookieExportOut").value = res.token;
    await navigator.clipboard.writeText(res.token).catch(() => {});
    if ($("cookieActionMsg")) $("cookieActionMsg").textContent = `Copied ${res.count} cookies to clipboard.`;
    await addLog(`Session copied (${res.count} cookies)`, "ok");
  });

  on("pasteCookieSessionBtn", "click", async () => {
    if (!currentLicense) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = "Activate license first to paste session.";
      return;
    }
    const token = ($("cookieImportIn")?.value || "").trim() || (await navigator.clipboard.readText().catch(() => ""));
    if (!token) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = "Paste a cookie token first.";
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const res = await chrome.runtime.sendMessage({ type: "IMPORT_COOKIES", url: tab?.url || "", token });
    if (!res?.ok) {
      if ($("cookieActionMsg")) $("cookieActionMsg").textContent = res?.error || "Import failed.";
      await addLog(`Session paste failed: ${res?.error || "error"}`, "err");
      return;
    }
    if ($("cookieActionMsg")) $("cookieActionMsg").textContent = `Applied ${res.applied}/${res.total} cookies. Reloading tab...`;
    await addLog(`Session pasted (${res.applied}/${res.total} cookies)`, "ok");
    if (tab?.id) chrome.tabs.reload(tab.id).catch(() => {});
  });

  on("profilePill", "click", async () => { state.activeProfileIdx = (state.activeProfileIdx + 1) % state.profiles.length; hydrateProfileInputs(); await saveState(); });
  on("addProfileBtn", "click", async () => { state.profiles.push(createDefaultProfile(`Person ${state.profiles.length + 1}`)); state.activeProfileIdx = state.profiles.length - 1; hydrateProfileInputs(); await saveState(); });
  on("renameProfileBtn", "click", async () => { const next = prompt("Enter profile name:", activeProfile().name); if (next?.trim()) { activeProfile().name = next.trim(); hydrateProfileInputs(); await saveState(); } });
  on("runSavedIdSelect", "change", async (e) => { const found = state.savedIds.find((x) => x.id === e.target.value); if (!found) return; activeProfile().ivacMobile = found.mobile; activeProfile().ivacPassword = found.password; hydrateProfileInputs(); await saveState(); });
  on("copyMobileBtn", "click", async () => { if ($("ivacMobile")?.value) { await navigator.clipboard.writeText($("ivacMobile").value); showToast("Phone copied"); } });
  on("copyPassBtn", "click", async () => { if ($("ivacPassword")?.value) { await navigator.clipboard.writeText($("ivacPassword").value); showToast("Password copied"); } });
  on("toggleMobileEye", "click", () => { if ($("ivacMobile")) $("ivacMobile").type = $("ivacMobile").type === "password" ? "text" : "password"; });
  on("togglePassEye", "click", () => { if ($("ivacPassword")) $("ivacPassword").type = $("ivacPassword").type === "password" ? "text" : "password"; });
  on("ivacMobile", "change", async (e) => { activeProfile().ivacMobile = e.target.value; await saveState(); });
  on("ivacPassword", "change", async (e) => { activeProfile().ivacPassword = e.target.value; await saveState(); });

  const otpInputs = Array.from(document.querySelectorAll(".otp-digit"));
  async function submitOtpToPage() {
    if (!currentLicense) return;
    const code = otpInputs.map((i) => i.value.trim()).join("");
    if (code.length < 4) return showToast("Enter OTP digits first");
    const res = await sendToActiveTab({ type: "FILL_OTP", code });
    if (res?.ok) {
      await chrome.storage.local.remove(["pendingPhoneOtp"]);
      otpInputs.forEach((i) => { i.value = ""; });
      await addLog(`OTP send success (${code})`, "ok");
    } else {
      await addLog(`OTP send failed — open OTP page (${code})`, "err");
    }
  }
  otpInputs.forEach((inp, idx) => {
    inp.addEventListener("input", () => {
      const d = inp.value.replace(/\D/g, "");
      if (d.length > 1) { d.slice(0, 6).split("").forEach((ch, i) => { if (otpInputs[i]) otpInputs[i].value = ch; }); return; }
      inp.value = d;
      if (inp.value && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitOtpToPage(); } });
  });
  on("sendOtpBtn", "click", submitOtpToPage);

  on("startPauseBtn", "click", handleStartPauseResumeClick);
  on("stopBtn", "click", async () => { await stopAutomationOnly(); await addLog("Stopped by user", "warn"); });
  on("resetBtn", "click", fullResetWorkspace);

  on("missionSelect", "change", async (e) => { activeProfile().mission = e.target.value; await saveState(); });
  on("centerSelect", "change", async (e) => { activeProfile().center = e.target.value; await saveState(); });
  on("loadCentersBtn", "click", async () => { activeProfile().center = MISSION_TO_CENTER[activeProfile().mission] || "DHAKA"; if ($("centerSelect")) $("centerSelect").value = activeProfile().center; await saveState(); });
  on("autoDetectToggle", "change", async (e) => { state.autoDetect = e.target.checked; await saveState(); });
  on("addPrefDateBtn", "click", async () => { const v = $("prefDatePicker")?.value; if (v && !activeProfile().preferredDates.includes(v) && activeProfile().preferredDates.length < 4) { activeProfile().preferredDates.push(v); await saveState(); renderPreferredDates(); } });
  on("clearQueueBtn", "click", async () => { activeProfile().slots = [null, null, null, null]; await saveState(); renderAllBgdSlots(); });

  on("phoneOtpToggle", "change", async (e) => { state.phoneOtpEnabled = e.target.checked; await saveState(); if (state.phoneOtpEnabled) { await ensureUniqueClientKey(false); pollPhoneOtpOnce(); } });
  on("copyClientKeyBtn", "click", async () => { if (!isValidClientKey(state.clientKey)) await ensureUniqueClientKey(false); await navigator.clipboard.writeText(state.clientKey); showToast(`Copied: ${state.clientKey}`); });
  on("regenClientKeyBtn", "click", async () => { const k = await ensureUniqueClientKey(true); await addLog(`New Client Key generated: ${k}`, "ok"); });

  const paceMap = [["paceGap", "gap"], ["pace429Wait", "wait429"], ["paceMonths", "months"], ["paceMinGap", "minGap"], ["paceCooldown429", "cooldown429"], ["paceCooldownMin", "cooldownMin"]];
  paceMap.forEach(([id, key]) => on(id, "change", async (e) => { state.pacing[key] = Number(e.target.value || 1); await saveState(); }));

  on("saveIdBtn", "click", async () => { const title = ($("saveIdTitle")?.value || "").trim(), mobile = ($("saveIdMobile")?.value || "").trim(), password = $("saveIdPassword")?.value || ""; if (!title || !mobile) return; state.savedIds.unshift({ id: `id_${Date.now()}`, title, mobile, password }); $("saveIdTitle").value = ""; $("saveIdMobile").value = ""; $("saveIdPassword").value = ""; await saveState(); renderSavedIds(); });
  on("saveBgdFileInput", "change", async (e) => { const file = e.target.files?.[0]; if (!file) { pendingBgdUpload = null; return; } pendingBgdUpload = await extractPdfMeta(file); if ($("saveBgdTitle") && !pendingBgdUpload.applicantName) $("saveBgdTitle").value = file.name; if ($("saveBgdPreview")) { $("saveBgdPreview").textContent = `${pendingBgdUpload.bgd} | ${pendingBgdUpload.center}`; $("saveBgdPreview").classList.remove("hidden"); } });
  on("saveBgdBtn", "click", async () => { const title = ($("saveBgdTitle")?.value || "").trim() || pendingBgdUpload?.applicantName || ""; if (!title || !pendingBgdUpload) return; state.savedBgds.unshift({ id: `bgd_${Date.now()}`, title, ...pendingBgdUpload }); pendingBgdUpload = null; $("saveBgdTitle").value = ""; $("saveBgdFileInput").value = ""; $("saveBgdPreview")?.classList.add("hidden"); await saveState(); renderSavedBgds(); });

  on("licenseKeyInput", "input", (e) => { e.target.value = formatKeyInput(e.target.value); });
  on("activateKeyBtn", "click", async () => {
    const key = $("licenseKeyInput")?.value || "";
    const btn = $("activateKeyBtn");
    if (btn) { btn.disabled = true; btn.textContent = "VERIFYING..."; }
    await addLog("Activating license key...", "info", false);
    try {
      currentLicense = await activateLicenseKey(key);
      $("licenseKeyInput").value = "";
      keyVisible = false;
      startTampered = false;
      applyLicenseLockState("");
      await ensureUniqueClientKey(false);
      await addLog("License key activated & unlocked", "ok");
      syncActiveTab();
      switchTab("run");
    } catch (err) {
      applyLicenseLockState(err.message || "Invalid or blocked license key.");
      await addLog(`License activation failed: ${err.message}`, "err");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "ACTIVATE & UNLOCK"; }
    }
  });
  on("toggleKeyVisBtn", "click", () => { keyVisible = !keyVisible; applyLicenseLockState(""); });
  on("copyKeyBtn", "click", async () => { if (currentLicense?.license_key) { await navigator.clipboard.writeText(currentLicense.license_key); showToast("Copied"); } });
  on("removeKeyBtn", "click", async () => { await deactivateLicense(); currentLicense = null; keyVisible = false; applyLicenseLockState("License removed."); await addLog("License removed", "warn"); });
  on("reverifyBtn", "click", async () => { await syncRealtimeLicense(); await addLog(currentLicense ? "License re-verified: valid" : "License re-verify failed", currentLicense ? "ok" : "err"); });
  on("checkUpdateBtn", "click", async () => { const res = await chrome.runtime.sendMessage({ type: "SYNC_VERSION", manual: true }).catch(() => null); if (res?.ok) renderUpdateModal(res.state); });
  on("pingServerBtn", "click", async () => { const t0 = performance.now(); try { const res = await fetch(`${APP_CONFIG.API_BASE_URL}/version`, { cache: "no-store" }); if ($("licLatency")) $("licLatency").textContent = res.ok ? `${Math.round(performance.now() - t0)} ms` : "Error"; } catch { if ($("licLatency")) $("licLatency").textContent = "Offline"; } });
  on("volumeSlider", "input", async (e) => { state.volume = Number(e.target.value || 80); if ($("volumeValue")) $("volumeValue").textContent = `${state.volume}%`; await saveState(); });
  on("testSoundBtn", "click", () => { chrome.runtime.sendMessage({ type: "PLAY_ALERT", volume: state.volume / 100 }).catch(() => {}); });
  on("closeUpdateModalBtn", "click", () => $("updateModal")?.classList.add("hidden"));
  on("dismissUpdateBtn", "click", async () => { const res = await chrome.runtime.sendMessage({ type: "DISMISS_UPDATE_POPUP" }).catch(() => null); renderUpdateModal(res?.state); });
}

async function init() {
  attachListeners();
  try {
    const stored = await chrome.storage.local.get(["badshahStateV3", "remoteVersionState"]);
    if (stored.badshahStateV3) {
      state = {
        ...state,
        ...stored.badshahStateV3,
        automation: { ...state.automation, ...(stored.badshahStateV3.automation || {}) },
        pacing: { ...state.pacing, ...(stored.badshahStateV3.pacing || {}) }
      };
    }
    renderUpdateModal(stored.remoteVersionState);
  } catch {}
  state.runStatus = "idle";
  state.running = false;
  if ($("autoDetectToggle")) $("autoDetectToggle").checked = state.autoDetect;
  if ($("phoneOtpToggle")) $("phoneOtpToggle").checked = state.phoneOtpEnabled;
  if ($("volumeSlider")) $("volumeSlider").value = state.volume;
  if ($("volumeValue")) $("volumeValue").textContent = `${state.volume}%`;
  setProgress(state.progressPct || 0);
  renderLogs();
  renderLanguage();
  renderTimer();
  renderSavedIds();
  renderSavedBgds();
  hydrateProfileInputs();
  applyLicenseLockState("");
  installStartTamperGuard();
  startTabTracker();
  await syncRealtimeLicense();
  await ensureUniqueClientKey(false);
  startHeartbeat();
  startPhoneOtpPolling();
}

init();
