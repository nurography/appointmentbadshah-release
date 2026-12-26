import { APP_CONFIG } from "./config.js";

const STORAGE_KEYS = {
  LICENSE_KEY: "activeLicenseKey",
  DEVICE_HASH: "deviceHash",
  DEVICE_TYPE: "deviceType",
  ENTITLEMENT_CACHE: "licenseEntitlementCache"
};

function detectDeviceType() {
  try {
    const nav = navigator || {};
    const ua = String(nav.userAgent || "").toLowerCase();
    const isMobileUa = /android|iphone|ipad|ipod|mobile/.test(ua);
    const isTouchMobile = Boolean(nav.maxTouchPoints && nav.maxTouchPoints > 1 && isMobileUa);
    if (isMobileUa || isTouchMobile) return "mobile";
    return "pc";
  } catch {
    return "unknown";
  }
}

export async function getOrCreateDeviceType() {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.DEVICE_TYPE]);
  if (stored[STORAGE_KEYS.DEVICE_TYPE]) return stored[STORAGE_KEYS.DEVICE_TYPE];
  const detected = detectDeviceType();
  await chrome.storage.local.set({ [STORAGE_KEYS.DEVICE_TYPE]: detected });
  return detected;
}

export async function getOrCreateDeviceHash() {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.DEVICE_HASH]);
  if (stored[STORAGE_KEYS.DEVICE_HASH]) return stored[STORAGE_KEYS.DEVICE_HASH];

  const raw = [
    navigator.userAgent || "",
    navigator.language || "",
    navigator.platform || "",
    screen?.width || "",
    screen?.height || "",
    crypto.randomUUID()
  ].join("|");

  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hash = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  await chrome.storage.local.set({ [STORAGE_KEYS.DEVICE_HASH]: hash });
  return hash;
}

export function normalizeLicenseKey(input) {
  return String(input || "").trim().toUpperCase();
}

export function isValidKeyFormat(key) {
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key);
}

export async function clearStoredLicense() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.LICENSE_KEY,
    STORAGE_KEYS.ENTITLEMENT_CACHE
  ]);
}

export async function activateLicenseKey(rawKey) {
  const key = normalizeLicenseKey(rawKey);
  if (!key) {
    throw new Error("Please enter a license key.");
  }
  if (!isValidKeyFormat(key)) {
    throw new Error("Invalid key format. Expected XXXX-XXXX-XXXX-XXXX.");
  }

  const deviceHash = await getOrCreateDeviceHash();
  const deviceType = await getOrCreateDeviceType();

  const res = await fetch(`${APP_CONFIG.API_BASE_URL}/auth/activate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-Hash": deviceHash,
      "X-Device-Type": deviceType
    },
    body: JSON.stringify({
      licenseKey: key,
      deviceHash,
      deviceType
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.license) {
    throw new Error(data.error || "License activation failed.");
  }

  const entitlement = {
    ...data.license,
    checked_at: Date.now()
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.LICENSE_KEY]: key,
    [STORAGE_KEYS.ENTITLEMENT_CACHE]: entitlement
  });

  return entitlement;
}

export async function checkRealtimeLicense() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.LICENSE_KEY,
    STORAGE_KEYS.ENTITLEMENT_CACHE
  ]);

  const key = normalizeLicenseKey(stored[STORAGE_KEYS.LICENSE_KEY]);
  if (!key) {
    return { active: false, license: null, reason: "" };
  }

  const deviceHash = await getOrCreateDeviceHash();
  const deviceType = await getOrCreateDeviceType();

  try {
    const res = await fetch(`${APP_CONFIG.API_BASE_URL}/me/entitlement`, {
      method: "GET",
      cache: "no-store",
      headers: {
        "X-License-Key": key,
        "X-Device-Hash": deviceHash,
        "X-Device-Type": deviceType
      }
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data.license) {
      const entitlement = {
        ...data.license,
        checked_at: Date.now()
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.ENTITLEMENT_CACHE]: entitlement });
      return { active: true, license: entitlement, reason: "" };
    }

    if (res.status === 401 || res.status === 403) {
      await clearStoredLicense();
      return {
        active: false,
        license: null,
        reason: data.error || "License is no longer active."
      };
    }

    const cached = stored[STORAGE_KEYS.ENTITLEMENT_CACHE];
    if (cached && Date.now() - Number(cached.checked_at || 0) < APP_CONFIG.ENTITLEMENT_CACHE_MS) {
      return { active: true, license: cached, reason: "" };
    }

    return { active: false, license: null, reason: data.error || "Unable to verify license." };
  } catch {
    const cached = stored[STORAGE_KEYS.ENTITLEMENT_CACHE];
    if (cached && Date.now() - Number(cached.checked_at || 0) < APP_CONFIG.ENTITLEMENT_CACHE_MS) {
      return { active: true, license: cached, reason: "" };
    }
    return { active: false, license: null, reason: "Network error while checking license." };
  }
}

export async function verifyStartRun() {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.LICENSE_KEY]);
  const key = normalizeLicenseKey(stored[STORAGE_KEYS.LICENSE_KEY]);
  if (!key) {
    return { allowed: false, code: "NO_KEY", error: "Activate a license key before starting." };
  }

  const deviceHash = await getOrCreateDeviceHash();
  const deviceType = await getOrCreateDeviceType();

  try {
    const res = await fetch(`${APP_CONFIG.API_BASE_URL}/start_run`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": key,
        "X-Device-Hash": deviceHash,
        "X-Device-Type": deviceType
      },
      body: JSON.stringify({
        licenseKey: key,
        deviceHash,
        deviceType
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data.allowed && data.license) {
      const entitlement = {
        ...data.license,
        checked_at: Date.now()
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.ENTITLEMENT_CACHE]: entitlement });
      return { allowed: true, license: entitlement };
    }

    if (data.code === "INVALID_KEY" || data.code === "DEVICE_RESET" || data.code === "KEY_BANNED") {
      await clearStoredLicense();
    }

    return {
      allowed: false,
      code: data.code || "DENIED",
      error: data.error || "START check denied.",
      banned_until: data.banned_until || null,
      ban_stage: data.ban_stage || 0
    };
  } catch {
    return { allowed: false, code: "NETWORK_ERROR", error: "Unable to verify START with server." };
  }
}

export async function deactivateLicense() {
  await clearStoredLicense();
}

export function isPaidUser(license) {
  if (!license) return false;
  return String(license.tier || "").toLowerCase() === "paid";
}
