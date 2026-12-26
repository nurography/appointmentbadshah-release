import { APP_CONFIG } from "./config.js";

function compareSemver(a, b) {
  const pa = String(a || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

async function resetRunningStateOnBoot() {
  try {
    const { badshahStateV3 } = await chrome.storage.local.get(["badshahStateV3"]);
    if (badshahStateV3 && (badshahStateV3.running || badshahStateV3.runStatus !== "idle")) {
      badshahStateV3.running = false;
      badshahStateV3.runStatus = "idle";
      await chrome.storage.local.set({ badshahStateV3 });
    }
  } catch {
    // Ignore storage error
  }
}

async function syncRemoteVersion(manualTrigger = false) {
  const res = await fetch(`${APP_CONFIG.API_BASE_URL}/version`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to sync version.");
  const remote = await res.json();

  const prev = (await chrome.storage.local.get(["remoteVersionState"])).remoteVersionState || {};
  const isNewer = compareSemver(remote.latest_version, APP_CONFIG.VERSION) > 0;
  const pushedChanged = Boolean(remote.updated_at && remote.updated_at !== prev.lastPushedAt);

  const shouldShowPopup =
    isNewer &&
    (manualTrigger ||
      pushedChanged ||
      !prev.dismissedForVersion ||
      prev.dismissedForVersion !== remote.latest_version);

  const state = {
    currentVersion: APP_CONFIG.VERSION,
    latestVersion: remote.latest_version,
    minVersion: remote.min_version,
    downloadUrl: remote.download_url || "",
    changelog: remote.changelog || "",
    announcement: remote.announcement || "",
    lastPushedAt: remote.updated_at || "",
    updateAvailable: isNewer,
    showUpdatePopup: shouldShowPopup,
    dismissedForVersion: shouldShowPopup ? "" : prev.dismissedForVersion || "",
    syncedAt: Date.now()
  };

  await chrome.storage.local.set({ remoteVersionState: state });
  chrome.action.setBadgeText({ text: isNewer ? "NEW" : "" });
  return state;
}

async function ensureOffscreen() {
  const url = chrome.runtime.getURL("offscreen.html");
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [url]
  });
  if (contexts.length > 0) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["AUDIO_PLAYBACK"],
    justification: "Play alert chimes."
  });
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
  resetRunningStateOnBoot();
  chrome.alarms.create("versionSyncAlarm", { periodInMinutes: APP_CONFIG.VERSION_ALARM_MINUTES });
  syncRemoteVersion(false).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  resetRunningStateOnBoot();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "versionSyncAlarm") syncRemoteVersion(false).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "SYNC_VERSION") {
    syncRemoteVersion(Boolean(msg.manual))
      .then((state) => sendResponse({ ok: true, state }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === "DISMISS_UPDATE_POPUP") {
    chrome.storage.local.get(["remoteVersionState"]).then(({ remoteVersionState }) => {
      if (!remoteVersionState) return sendResponse({ ok: true });
      const next = {
        ...remoteVersionState,
        showUpdatePopup: false,
        dismissedForVersion: remoteVersionState.latestVersion
      };
      chrome.storage.local
        .set({ remoteVersionState: next })
        .then(() => sendResponse({ ok: true, state: next }));
    });
    return true;
  }

  if (msg?.type === "PLAY_ALERT") {
    ensureOffscreen()
      .then(() =>
        chrome.runtime.sendMessage({
          target: "offscreen",
          type: "PLAY_SOUND",
          volume: msg.volume ?? 0.8
        })
      )
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === "EXPORT_COOKIES") {
    (async () => {
      try {
        const targetUrl = String(msg.url || "").trim();
        if (!targetUrl) return sendResponse({ ok: false, error: "Active tab URL missing." });
        if (!chrome.cookies?.getAll) {
          return sendResponse({ ok: false, error: "Cookies API unavailable. Reload extension." });
        }
        const cookies = await chrome.cookies.getAll({ url: targetUrl });
        if (!cookies.length) {
          return sendResponse({ ok: false, error: "No cookies found on this site." });
        }
        const payload = {
          v: 1,
          exportedAt: Date.now(),
          origin: new URL(targetUrl).origin,
          cookies: cookies.map((c) => ({
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path || "/",
            secure: Boolean(c.secure),
            httpOnly: Boolean(c.httpOnly),
            sameSite: c.sameSite || "lax",
            expirationDate: c.expirationDate
          }))
        };
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
        sendResponse({ ok: true, count: cookies.length, token: `AB_COOKIE_V1:${encoded}` });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || "Cookie export failed." });
      }
    })();
    return true;
  }

  if (msg?.type === "IMPORT_COOKIES") {
    (async () => {
      try {
        const raw = String(msg.token || "").trim();
        if (!raw.startsWith("AB_COOKIE_V1:")) {
          return sendResponse({ ok: false, error: "Invalid cookie token format." });
        }
        if (!chrome.cookies?.set) {
          return sendResponse({ ok: false, error: "Cookies API unavailable. Reload extension." });
        }
        const jsonStr = decodeURIComponent(escape(atob(raw.slice("AB_COOKIE_V1:".length))));
        const payload = JSON.parse(jsonStr);
        const list = Array.isArray(payload.cookies) ? payload.cookies : [];
        if (!list.length) {
          return sendResponse({ ok: false, error: "Token contains no cookies." });
        }
        const fallbackOrigin = String(msg.url || payload.origin || "").trim();
        let applied = 0;
        for (const c of list) {
          try {
            const scheme = c.secure ? "https://" : "http://";
            const host = String(c.domain || "").replace(/^\./, "");
            const url = host ? `${scheme}${host}${c.path || "/"}` : fallbackOrigin;
            const details = {
              url,
              name: c.name,
              value: c.value,
              path: c.path || "/",
              secure: Boolean(c.secure),
              httpOnly: Boolean(c.httpOnly),
              sameSite: ["no_restriction", "lax", "strict", "unspecified"].includes(c.sameSite)
                ? c.sameSite
                : "lax"
            };
            if (c.domain && !String(c.name).startsWith("__Host-")) details.domain = c.domain;
            if (c.expirationDate) details.expirationDate = Number(c.expirationDate);
            await chrome.cookies.set(details);
            applied += 1;
          } catch {
            // Skip browser-rejected restricted cookie
          }
        }
        sendResponse({ ok: applied > 0, applied, total: list.length });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || "Cookie import failed." });
      }
    })();
    return true;
  }

  return false;
});
