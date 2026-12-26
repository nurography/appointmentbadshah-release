(() => {
  const HOST = location.hostname.toLowerCase();
  const IS_LIVE = HOST === "appointment.ivacbd.com" || HOST.endsWith(".ivacbd.com");
  const IS_DEMO =
    HOST === "appointmentivacbd.vercel.app" ||
    ((location.protocol === "file:" || HOST === "localhost" || HOST === "127.0.0.1") &&
      (location.href.toLowerCase().includes("ivac") ||
        /(index|signin|verify-otp|dashboard|appointment-notice|mission|time-slot|payment|gateway|wallet-pay)/.test(
          location.href.toLowerCase()
        )));

  if (!IS_LIVE && !IS_DEMO) return;

  const flags = {
    homeClicked: false,
    credsFilled: false,
    signInClicked: false,
    otpSubmitted: false,
    dashboardTakeClicked: false,
    uploadedIndex: 0,
    uploadRetries: 0,
    lastUploadAt: 0,
    filesUploaded: false,
    uploadConfirmed: false,
    saveContinueClicked: false,
    missionSelected: false,
    centerSelected: false,
    missionSubmitted: false,
    paymentNotified: false
  };

  let usedFileInputs = new WeakSet();
  let isBusy = false;
  let loopTimer = null;
  let dateCursor = 0;
  let lastPageSig = "";
  let cooldownUntil = 0;

  function rand(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function humanDelay(minDemo, maxDemo) {
    const mult = IS_LIVE ? 1.35 : 1.0;
    return sleep(rand(Math.round(minDemo * mult), Math.round(maxDemo * mult)));
  }

  function normalizeCenter(raw) {
    const c = String(raw || "").toUpperCase().trim();
    if (c === "CHITTAGONG") return "CHATTOGRAM";
    if (c === "JESSORE") return "JASHORE";
    if (c === "JFP") return "DHAKA";
    return c || "UNKNOWN";
  }

  function normalizeName(raw) {
    return String(raw || "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isSlotExpired(createdDateIso) {
    if (!createdDateIso) return false;
    const [y, m, d] = createdDateIso.split("-").map(Number);
    if (!y || !m || !d) return false;
    const fileDate = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.floor((today - fileDate) / 86400000) > 30;
  }

  function getValidUploadQueue(profile) {
    const slots = profile.slots || [];
    const primaryCenter = normalizeCenter(slots[0]?.center || "");
    const seenBgds = new Set();
    const seenNames = new Set();
    const queue = [];

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot || !slot.fileDataUrl) continue;
      if (slot.skipUpload) continue;
      if (isSlotExpired(slot.createdDateIso)) continue;

      const slotCenter = normalizeCenter(slot.center || "");
      if (
        i > 0 &&
        primaryCenter !== "UNKNOWN" &&
        slotCenter !== "UNKNOWN" &&
        slotCenter !== primaryCenter
      ) {
        continue;
      }

      const bgdKey =
        slot.bgd && slot.bgd !== "NO-BGD" && slot.bgd !== "MANUAL"
          ? slot.bgd.toUpperCase()
          : "";
      if (bgdKey && seenBgds.has(bgdKey)) continue;

      const nameKey = normalizeName(slot.applicantName || slot.title || "");
      if (nameKey && nameKey.length >= 3 && seenNames.has(nameKey)) continue;

      if (bgdKey) seenBgds.add(bgdKey);
      if (nameKey && nameKey.length >= 3) seenNames.add(nameKey);
      queue.push(slot);
    }

    return queue;
  }

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity) <= 0.08
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isClickable(el) {
    if (!isVisible(el) || el.disabled) return false;
    if (el.getAttribute("aria-disabled") === "true") return false;
    const style = window.getComputedStyle(el);
    if (style.pointerEvents === "none") return false;
    if (parseFloat(style.opacity) < 0.65) return false;
    return true;
  }

  function humanClick(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      // Ignore scroll errors
    }
    const events = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
    for (const evName of events) {
      el.dispatchEvent(
        new MouseEvent(evName, {
          bubbles: true,
          cancelable: true,
          view: window
        })
      );
    }
    return true;
  }

  function setNativeValue(el, value) {
    if (!el) return;
    el.focus();
    const proto =
      el.tagName === "SELECT"
        ? HTMLSelectElement.prototype
        : el.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function findClickableByText(patterns, root = document) {
    const candidates = Array.from(
      root.querySelectorAll("button, a, input[type='submit'], input[type='button'], [role='button']")
    );
    for (const pat of patterns) {
      const rx = typeof pat === "string" ? new RegExp(pat, "i") : pat;
      const found = candidates.find((el) => {
        if (!isClickable(el)) return false;
        const text = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
        if (/logout|sign\s*out|go\s*back\b/i.test(text)) return false;
        return rx.test(text);
      });
      if (found) return found;
    }
    return null;
  }

  function isPageLoading() {
    const buttons = Array.from(document.querySelectorAll("button")).filter(isVisible);
    const btnLoading = buttons.some((b) =>
      /reserving|verifying|processing|please wait|loading|checking|uploading/i.test(b.innerText || "")
    );
    if (btnLoading) return true;

    const bodyTxt = (document.body?.innerText || "").toLowerCase();
    return (
      bodyTxt.includes("loading available dates") ||
      bodyTxt.includes("verifying...") ||
      bodyTxt.includes("reserving...")
    );
  }

  function detectRateLimit() {
    const txt = (document.body?.innerText || "").toLowerCase();
    return /429|too many requests|rate limit|try again later/.test(txt);
  }

  function getPageApplicantCount() {
    const bodyTxt = document.body?.innerText || "";
    const m = bodyTxt.match(/total\s+number\s+of\s+applicants\s*:\s*(\d+)/i);
    return m ? parseInt(m[1], 10) : null;
  }

  function getPageOtpStatus() {
    const singleBoxes = Array.from(document.querySelectorAll("input")).filter(
      (el) =>
        isVisible(el) &&
        el.type !== "checkbox" &&
        el.type !== "radio" &&
        el.type !== "hidden" &&
        (el.maxLength === 1 || /otp-?box|otp-?digit/i.test(el.className))
    );

    if (singleBoxes.length >= 4) {
      const digits = singleBoxes
        .map((b) => (b.value || "").replace(/\D/g, ""))
        .join("");
      return { hasOtpFields: true, digits, singleBoxes, singleInput: null };
    }

    const singleInput = Array.from(
      document.querySelectorAll("input[type='text'], input[type='tel'], input[type='number']")
    ).find((el) => {
      if (!isVisible(el)) return false;
      const meta = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`;
      return /\botp\b|verification\s*code|6-?digit|enter\s*code/i.test(meta);
    });

    if (singleInput) {
      const digits = (singleInput.value || "").replace(/\D/g, "");
      return { hasOtpFields: true, digits, singleBoxes: [], singleInput };
    }

    return { hasOtpFields: false, digits: "", singleBoxes: [], singleInput: null };
  }

  function findModalCloseOrDismiss(includeSlotErrorButtons = false) {
    const saveContinueVisible = findClickableByText(["save\\s*&\\s*continue", "save and continue"]);
    if (saveContinueVisible) return null;

    const directSelectors = [
      "[aria-label*='close' i]",
      "button.close",
      ".modal-close",
      ".close-btn",
      ".btn-close",
      "[id*='close' i]",
      "[onclick*='close' i]",
      ".swal2-confirm"
    ].join(", ");

    const direct = Array.from(document.querySelectorAll(directSelectors)).find((el) => {
      if (!isClickable(el)) return false;
      const modalTxt = (el.closest("div, section, dialog")?.innerText || "").toLowerCase();
      if (modalTxt.includes("please confirm your details") || modalTxt.includes("save & continue")) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    if (direct) return direct;

    const allEls = Array.from(document.querySelectorAll("button, span, a, div")).filter(isClickable);
    const crossBtn = allEls.find((el) => {
      const text = (el.innerText || "").trim();
      const rect = el.getBoundingClientRect();
      const isSmall = rect.width <= 52 && rect.height <= 52;
      const containerTxt = (el.closest("div, section, dialog")?.innerText || "").toLowerCase();
      if (containerTxt.includes("please confirm your details") || containerTxt.includes("save & continue")) {
        return false;
      }

      if (isSmall && /^[×✕✖xX]$/.test(text)) return true;

      if (isSmall && el.tagName === "BUTTON" && !text && el.querySelector("svg")) {
        if (/important notice|advisory|notice|alert|slot|held|unavailable|error|warning/.test(containerTxt)) {
          return true;
        }
      }
      return false;
    });
    if (crossBtn) return crossBtn;

    const modalPatterns = includeSlotErrorButtons
      ? ["try another", "try again", "i understand", "got it", "^ok$", "okay", "close", "dismiss", "accept"]
      : ["i understand", "got it", "accept", "agree", "^ok$", "close notice"];

    return findClickableByText(modalPatterns);
  }

  function clickSimulatedTurnstile() {
    const boxes = Array.from(document.querySelectorAll("input[type='checkbox']")).filter(isClickable);
    const cfBox = boxes.find((cb) => {
      if (cb.checked) return false;
      const ctx = (cb.closest("label, div, section")?.innerText || "").toLowerCase();
      return /human|verify|cloudflare|robot|agree|terms/.test(ctx);
    });
    if (cfBox) {
      humanClick(cfBox);
      return true;
    }
    return false;
  }

  function dataUrlToFile(dataUrl, fileName) {
    const parts = String(dataUrl || "").split(",");
    if (parts.length < 2) return null;
    const mimeMatch = parts[0].match(/data:([^;]+);/);
    const mime = mimeMatch ? mimeMatch[1] : "application/pdf";
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName || "webfile.pdf", { type: mime });
  }

  function injectSingleFile(fileInput, slot) {
    if (!fileInput || !slot?.fileDataUrl) return false;
    const fileObj = dataUrlToFile(slot.fileDataUrl, slot.fileName);
    if (!fileObj) return false;
    try {
      fileInput.value = "";
    } catch {
      // Ignore readonly reset restriction
    }
    const dt = new DataTransfer();
    dt.items.add(fileObj);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function selectOptionByText(selectEl, targetText) {
    if (!selectEl || !targetText) return false;
    const target = targetText.toUpperCase();
    const options = Array.from(selectEl.options || []);
    const matched = options.find((opt) => {
      if (!opt.value || opt.disabled) return false;
      const txt = `${opt.value} ${opt.textContent}`.toUpperCase();
      return txt.includes(target);
    });
    if (!matched) return false;
    if (selectEl.value !== matched.value) {
      setNativeValue(selectEl, matched.value);
    }
    return true;
  }

  function detectStage() {
    const path = `${location.pathname}${location.search}`.toLowerCase();

    if (/payment|gateway|wallet-pay|odepay|bkash|nagad|sslcommerz|invoice/.test(path)) {
      return "PAYMENT";
    }
    if (/time-slot|slot/.test(path)) return "SLOT";
    if (/mission/.test(path)) return "MISSION";
    if (/appointment-notice|webfile/.test(path)) return "UPLOAD";
    if (/dashboard/.test(path)) return "DASHBOARD";
    if (/verify-otp|otp/.test(path)) return "OTP";
    if (/signin|login/.test(path)) return "SIGNIN";

    const bodyTxt = (document.body?.innerText || "").toLowerCase();
    if (
      /pay now|select payment|payment summary|mobile banking|bkash|nagad/.test(bodyTxt) &&
      !document.querySelector("input[type='file']")
    ) {
      return "PAYMENT";
    }
    if (getPageOtpStatus().hasOtpFields && !document.querySelector("input[type='password']")) {
      return "OTP";
    }
    if (document.querySelector("input[type='password']") && isVisible(document.querySelector("input[type='password']"))) {
      return "SIGNIN";
    }
    if (document.querySelector("input[type='file']")) {
      return "UPLOAD";
    }
    if (/select an appointment date|available dates|reserve now|reserve slot/.test(bodyTxt)) {
      return "SLOT";
    }
    const visibleSelects = Array.from(document.querySelectorAll("select")).filter(isVisible);
    if (visibleSelects.length >= 1 && /select a mission|ivac center|confirm mission/.test(bodyTxt)) {
      return "MISSION";
    }
    if (/important notice|take appointment|take your appointment/.test(bodyTxt)) {
      return path === "/" || path.includes("index") ? "HOME" : "DASHBOARD";
    }
    return "HOME";
  }

  function resetAllFlags() {
    flags.homeClicked = false;
    flags.credsFilled = false;
    flags.signInClicked = false;
    flags.otpSubmitted = false;
    flags.dashboardTakeClicked = false;
    flags.uploadedIndex = 0;
    flags.uploadRetries = 0;
    flags.lastUploadAt = 0;
    flags.filesUploaded = false;
    flags.uploadConfirmed = false;
    flags.saveContinueClicked = false;
    flags.missionSelected = false;
    flags.centerSelected = false;
    flags.missionSubmitted = false;
    flags.paymentNotified = false;
    usedFileInputs = new WeakSet();
    dateCursor = 0;
  }

  function resetFlagsIfPageChanged(stage) {
    const sig = `${location.pathname}|${stage}`;
    if (sig !== lastPageSig) {
      lastPageSig = sig;
      resetAllFlags();
    }
  }

  // =========================================================
  // STAGE HANDLERS
  // =========================================================
  async function handleHome(auto) {
    if (auto.autoClosePopups) {
      const popupBtn = findModalCloseOrDismiss(false);
      if (popupBtn) {
        humanClick(popupBtn);
        await humanDelay(350, 650);
        return;
      }
    }
    if (!auto.autoNavigate || flags.homeClicked) return;

    const btn = findClickableByText([
      "take your appointment",
      "take appointment",
      "book appointment",
      "sign in"
    ]);
    if (btn) {
      flags.homeClicked = true;
      await humanDelay(250, 550);
      humanClick(btn);
    }
  }

  async function handleSignIn(profile, auto) {
    if (!auto.autoSignIn) return;

    if (!flags.credsFilled) {
      const passInput = Array.from(document.querySelectorAll("input[type='password']")).find(isVisible);
      const textInputs = Array.from(
        document.querySelectorAll("input[type='tel'], input[type='email'], input[type='text']")
      ).filter((el) => {
        if (!isVisible(el) || el.maxLength === 1) return false;
        const meta = `${el.name} ${el.id} ${el.placeholder}`;
        return !/\botp\b|verification\s*code/i.test(meta);
      });

      const phoneInput =
        textInputs.find((el) => /phone|mobile|email|user/i.test(`${el.name} ${el.id} ${el.placeholder}`)) ||
        textInputs[0];

      if (phoneInput && profile.ivacMobile && !phoneInput.value) {
        setNativeValue(phoneInput, profile.ivacMobile);
        await humanDelay(250, 500);
      }
      if (passInput && profile.ivacPassword && !passInput.value) {
        setNativeValue(passInput, profile.ivacPassword);
        await humanDelay(250, 500);
      }
      if ((phoneInput && phoneInput.value) || (passInput && passInput.value)) {
        flags.credsFilled = true;
      }
    }

    clickSimulatedTurnstile();

    const otpStatus = getPageOtpStatus();
    if (otpStatus.hasOtpFields && otpStatus.digits.length < 6) {
      return;
    }

    if (flags.credsFilled && !flags.signInClicked) {
      if (isPageLoading()) return;
      const submitBtn = findClickableByText(["^sign\\s*in$", "sign in", "login", "send otp", "continue", "submit"]);
      if (submitBtn) {
        flags.signInClicked = true;
        await humanDelay(350, 700);
        if (isClickable(submitBtn) && !isPageLoading()) {
          humanClick(submitBtn);
        }
      }
    }
  }

  async function submitOtpOnceIfReady() {
    if (flags.otpSubmitted) return false;

    const otpStatus = getPageOtpStatus();
    const requiredLen = otpStatus.singleBoxes.length >= 4 ? otpStatus.singleBoxes.length : 4;
    if (!otpStatus.hasOtpFields || otpStatus.digits.length < requiredLen) {
      return false;
    }

    clickSimulatedTurnstile();
    if (isPageLoading()) return false;

    const submitBtn = findClickableByText([
      "verify\\s*&\\s*sign\\s*in",
      "verify\\s*otp",
      "^verify$",
      "^sign\\s*in$",
      "sign in",
      "confirm",
      "submit",
      "continue"
    ]);
    if (!submitBtn) return false;

    flags.otpSubmitted = true;
    await humanDelay(250, 500);
    if (isClickable(submitBtn) && !isPageLoading()) {
      humanClick(submitBtn);
    }
    return true;
  }

  async function consumePendingPhoneOtpIfFresh() {
    if (flags.otpSubmitted) return false;
    const otpStatus = getPageOtpStatus();
    if (!otpStatus.hasOtpFields) return false;

    try {
      const data = await chrome.storage.local.get(["pendingPhoneOtp", "badshahStateV3"]);
      const st = data.badshahStateV3;
      const pending = data.pendingPhoneOtp;
      if (!st?.phoneOtpEnabled || !pending?.code) return false;

      if (Date.now() - Number(pending.receivedAt || 0) > 90000) {
        await chrome.storage.local.remove(["pendingPhoneOtp"]);
        return false;
      }

      await chrome.storage.local.remove(["pendingPhoneOtp"]);
      return await handleOtpFillFromExtension(pending.code);
    } catch {
      return false;
    }
  }

  async function handleOtpStage(auto) {
    clickSimulatedTurnstile();
    if (await consumePendingPhoneOtpIfFresh()) return;
    if (!auto.autoOtpFill && !auto.autoSignIn) return;
    await submitOtpOnceIfReady();
  }

  async function handleOtpFillFromExtension(code) {
    const clean = String(code || "").replace(/\D/g, "").slice(0, 6);
    if (clean.length < 4) return false;

    const otpStatus = getPageOtpStatus();
    if (!otpStatus.hasOtpFields) return false;

    if (otpStatus.singleBoxes.length >= 4) {
      for (let i = 0; i < otpStatus.singleBoxes.length && i < clean.length; i++) {
        setNativeValue(otpStatus.singleBoxes[i], clean[i]);
        await sleep(rand(45, 95));
      }
    } else if (otpStatus.singleInput) {
      setNativeValue(otpStatus.singleInput, clean);
    }

    await chrome.storage.local.remove(["pendingPhoneOtp"]).catch(() => {});
    clickSimulatedTurnstile();

    for (let attempt = 0; attempt < 20; attempt++) {
      if (flags.otpSubmitted) return true;
      await sleep(350);
      const clicked = await submitOtpOnceIfReady();
      if (clicked) return true;
    }
    return true;
  }

  async function handleDashboard(auto) {
    if (auto.autoClosePopups) {
      const closeBtn = findModalCloseOrDismiss(false);
      if (closeBtn) {
        await humanDelay(250, 500);
        humanClick(closeBtn);
        await humanDelay(450, 750);
        return;
      }
    }

    if (auto.autoNavigate && !flags.dashboardTakeClicked) {
      const takeBtn = findClickableByText([
        "take your appointment",
        "take appointment",
        "book appointment",
        "new appointment",
        "upload webfile",
        "proceed"
      ]);
      if (takeBtn) {
        flags.dashboardTakeClicked = true;
        await humanDelay(300, 600);
        humanClick(takeBtn);
      }
    }
  }

  async function handleUpload(profile, auto) {
    const saveContinueBtn = findClickableByText(["save\\s*&\\s*continue", "save and continue"]);
    if (saveContinueBtn && !flags.saveContinueClicked) {
      if (isPageLoading()) return;
      flags.saveContinueClicked = true;
      await humanDelay(300, 600);
      humanClick(saveContinueBtn);
      return;
    }

    if (auto.autoClosePopups) {
      const closeBtn = findModalCloseOrDismiss(false);
      if (closeBtn) {
        humanClick(closeBtn);
        await humanDelay(350, 600);
        return;
      }
    }

    const validQueue = getValidUploadQueue(profile);

    if (auto.autoUploadPdf && !flags.filesUploaded && validQueue.length > 0) {
      if (flags.lastUploadAt && Date.now() - flags.lastUploadAt < 1000) return;

      if (flags.uploadedIndex < validQueue.length) {
        const nextSlot = validQueue[flags.uploadedIndex];
        const bodyUpper = (document.body?.innerText || "").toUpperCase();

        if (
          nextSlot.bgd &&
          nextSlot.bgd !== "NO-BGD" &&
          nextSlot.bgd !== "MANUAL" &&
          bodyUpper.includes(nextSlot.bgd.toUpperCase())
        ) {
          flags.uploadedIndex += 1;
          flags.uploadRetries = 0;
          return;
        }

        const allInputs = Array.from(document.querySelectorAll("input[type='file']"));

        if (flags.uploadedIndex === 0 && allInputs.length === 1 && allInputs[0].multiple && validQueue.length > 1) {
          const dt = new DataTransfer();
          validQueue.forEach((s) => {
            const f = dataUrlToFile(s.fileDataUrl, s.fileName);
            if (f) dt.items.add(f);
          });
          allInputs[0].files = dt.files;
          allInputs[0].dispatchEvent(new Event("input", { bubbles: true }));
          allInputs[0].dispatchEvent(new Event("change", { bubbles: true }));
          usedFileInputs.add(allInputs[0]);
          flags.uploadedIndex = validQueue.length;
          flags.lastUploadAt = Date.now();
          return;
        }

        const unusedInput = allInputs.find((inp) => !usedFileInputs.has(inp));
        if (unusedInput) {
          injectSingleFile(unusedInput, nextSlot);
          usedFileInputs.add(unusedInput);
          flags.uploadedIndex += 1;
          flags.uploadRetries = 0;
          flags.lastUploadAt = Date.now();
          await humanDelay(650, 1050);
          return;
        }

        const beforeCount = getPageApplicantCount();
        if (allInputs.length > 0 && flags.uploadRetries === 0) {
          const lastInput = allInputs[allInputs.length - 1];
          injectSingleFile(lastInput, nextSlot);
          flags.lastUploadAt = Date.now();
          await humanDelay(850, 1200);

          const afterCount = getPageApplicantCount();
          const newBodyUpper = (document.body?.innerText || "").toUpperCase();
          const bgdAppeared =
            nextSlot.bgd &&
            nextSlot.bgd !== "NO-BGD" &&
            newBodyUpper.includes(nextSlot.bgd.toUpperCase());

          if ((beforeCount !== null && afterCount !== null && afterCount > beforeCount) || bgdAppeared) {
            flags.uploadedIndex += 1;
            flags.uploadRetries = 0;
            return;
          }
          flags.uploadRetries += 1;
        }

        if (flags.uploadRetries <= 2) {
          const addBtn = Array.from(document.querySelectorAll("button, a, [role='button']")).find((el) => {
            if (!isClickable(el)) return false;
            if (el.querySelector("input[type='file']")) return false;
            const txt = (el.innerText || "").trim();
            return /add\s*(another|secondary|additional|more|new)?\s*(applicant|member|webfile|file)/i.test(txt);
          });

          if (addBtn) {
            humanClick(addBtn);
            flags.uploadRetries += 1;
            flags.lastUploadAt = Date.now();
            await humanDelay(600, 950);
            return;
          }
        }

        flags.filesUploaded = true;
      } else {
        flags.filesUploaded = true;
      }
    }

    const currentCount = getPageApplicantCount();
    if (!flags.filesUploaded && validQueue.length === 0 && currentCount && currentCount > 0) {
      flags.filesUploaded = true;
    }

    clickSimulatedTurnstile();

    if ((auto.autoNavigate || auto.autoConfirmPopup) && flags.filesUploaded && !flags.uploadConfirmed) {
      if (isPageLoading()) return;
      if (flags.lastUploadAt && Date.now() - flags.lastUploadAt < 900) return;

      const confirmBtn = findClickableByText([
        "confirm all information is correct",
        "confirm all information",
        "confirm details",
        "continue",
        "next"
      ]);
      if (confirmBtn) {
        flags.uploadConfirmed = true;
        await humanDelay(350, 650);
        humanClick(confirmBtn);
      }
    }
  }

  async function handleMission(profile, auto) {
    if (auto.autoClosePopups) {
      const closeBtn = findModalCloseOrDismiss(false);
      if (closeBtn) {
        humanClick(closeBtn);
        await humanDelay(300, 550);
        return;
      }
    }

    const selects = Array.from(document.querySelectorAll("select")).filter(isVisible);

    if (auto.autoMissionCenter && selects.length > 0) {
      const missionSel =
        selects.find((s) => /mission|division/i.test(`${s.name} ${s.id}`)) || selects[0];
      const centerSel =
        selects.find((s) => /center|ivac/i.test(`${s.name} ${s.id}`)) || selects[1];

      if (missionSel && !flags.missionSelected) {
        flags.missionSelected =
          selectOptionByText(missionSel, profile.mission || "Dhaka") || Boolean(missionSel.value);
        if (flags.missionSelected) await humanDelay(350, 650);
      }
      if (centerSel && !flags.centerSelected) {
        flags.centerSelected =
          selectOptionByText(centerSel, profile.center || "DHAKA") || Boolean(centerSel.value);
        if (flags.centerSelected) await humanDelay(300, 550);
      }
    }

    if (auto.autoNavigate && !flags.missionSubmitted) {
      if (isPageLoading()) return;
      const readyToProceed =
        selects.length === 0 ||
        flags.centerSelected ||
        selects.every((s) => Boolean(s.value));

      if (readyToProceed) {
        const nextBtn = findClickableByText([
          "confirm mission\\s*&\\s*ivac center",
          "confirm mission",
          "save\\s*&\\s*continue",
          "continue",
          "next",
          "proceed",
          "find slot",
          "confirm"
        ]);
        if (nextBtn) {
          flags.missionSubmitted = true;
          await humanDelay(350, 650);
          humanClick(nextBtn);
        }
      }
    }
  }

  function getOrderedAvailableDates(preferredDates = []) {
    const candidates = Array.from(
      document.querySelectorAll(
        "button, td, div[data-date], .date-card, .slot-date, .calendar-day, .day-cell"
      )
    ).filter((el) => {
      if (!isClickable(el)) return false;
      const cls = `${el.className || ""}`.toLowerCase();
      const txt = (el.innerText || "").trim();
      if (!txt || txt.length > 30) return false;
      if (/^[<>‹›←→]$/.test(txt)) return false;
      if (/disabled|unavailable|full|booked|past|sold|closed|empty|inactive|other-month/i.test(cls)) {
        return false;
      }
      if (/reserve|book|confirm|back|cancel|logout|profile|prev|next|today|verifying|success/i.test(txt)) {
        return false;
      }
      const isPureDayNum = /^([1-9]|[12]\d|3[01])$/.test(txt);
      const hasDateAttr = el.hasAttribute("data-date");
      const hasDateClass = /available|open|date-btn|date-card|slot-day|calendar-day|day-cell|selected/i.test(cls);
      return hasDateAttr || hasDateClass || isPureDayNum;
    });

    const unique = candidates.filter(
      (el) => !candidates.some((other) => other !== el && el.contains(other))
    );

    if (!preferredDates.length) return unique;

    const prioritized = [];
    const rest = [...unique];

    for (const pref of preferredDates) {
      const dayNum = pref.split("-")[2]?.replace(/^0/, "");
      const idx = rest.findIndex((el) => {
        const raw = `${el.getAttribute("data-date") || ""} ${el.innerText || ""}`.trim();
        return raw.includes(pref) || (dayNum && raw === dayNum);
      });
      if (idx !== -1) prioritized.push(rest.splice(idx, 1)[0]);
    }
    return [...prioritized, ...rest];
  }

  async function handleSlotRotation(profile, auto, pacing) {
    if (!auto.autoSlotRotation) return;
    if (isPageLoading()) return;

    if (detectRateLimit()) {
      const waitSec = Math.max(5, Number(pacing?.wait429 || 20));
      cooldownUntil = Date.now() + waitSec * 1000;
      return;
    }

    const errorPopupBtn = findModalCloseOrDismiss(true);
    if (errorPopupBtn) {
      await humanDelay(300, 600);
      humanClick(errorPopupBtn);
      dateCursor += 1;
      const retryMin = IS_LIVE ? Math.max(1500, Number(pacing?.minGap || 3) * 400) : 700;
      const retryMax = IS_LIVE ? retryMin + 1200 : 1300;
      cooldownUntil = Date.now() + rand(retryMin, retryMax);
      return;
    }

    const dates = getOrderedAvailableDates(profile.preferredDates || []);
    if (dates.length === 0) return;

    const targetDate = dates[dateCursor % dates.length];
    humanClick(targetDate);
    await humanDelay(400, 700);

    const timeSlotBtn = findClickableByText([
      "\\d{1,2}:\\d{2}\\s*(am|pm)?",
      "morning|afternoon|slot\\s*1"
    ]);
    if (timeSlotBtn && timeSlotBtn !== targetDate) {
      humanClick(timeSlotBtn);
      await humanDelay(300, 500);
    }

    clickSimulatedTurnstile();
    if (isPageLoading()) return;

    const reserveBtn = findClickableByText([
      "reserve\\s*now",
      "reserve\\s*slot",
      "^reserve$",
      "book\\s*slot",
      "confirm\\s*slot",
      "proceed\\s*to\\s*pay",
      "confirm\\s*&\\s*pay",
      "continue"
    ]);

    if (reserveBtn) {
      await humanDelay(250, 500);
      humanClick(reserveBtn);
      dateCursor += 1;
      cooldownUntil = Date.now() + rand(1500, 2200);
    } else {
      dateCursor += 1;
      cooldownUntil = Date.now() + rand(650, 1100);
    }
  }

  async function handlePaymentReached() {
    if (flags.paymentNotified) return;
    flags.paymentNotified = true;
    stopLoop();
    try {
      const stored = await chrome.storage.local.get(["badshahStateV3"]);
      const st = stored.badshahStateV3;
      if (st) {
        st.running = false;
        st.runStatus = "idle";
        await chrome.storage.local.set({ badshahStateV3: st });
      }
      chrome.runtime.sendMessage({
        type: "PLAY_ALERT",
        volume: (st?.volume ?? 80) / 100
      }).catch(() => {});
    } catch {
      // Ignore messaging error
    }
  }

  // =========================================================
  // MAIN EXECUTION LOOP (STRICTLY ONLY WHEN USER PRESSED START/RESUME)
  // =========================================================
  async function runTick() {
    if (isBusy || Date.now() < cooldownUntil) return;
    isBusy = true;

    try {
      const data = await chrome.storage.local.get(["activeLicenseKey", "badshahStateV3"]);
      const state = data.badshahStateV3;

      if (!data.activeLicenseKey || !state || !state.running || state.runStatus !== "running") {
        stopLoop();
        return;
      }

      const stage = detectStage();
      resetFlagsIfPageChanged(stage);

      if (stage === "PAYMENT") {
        await handlePaymentReached();
        return;
      }

      const profiles = state.profiles || [];
      const profile = profiles[state.activeProfileIdx || 0] || profiles[0] || {};
      const auto = state.automation || {};
      const pacing = state.pacing || {};

      if (stage === "HOME") await handleHome(auto);
      else if (stage === "SIGNIN") await handleSignIn(profile, auto);
      else if (stage === "OTP") await handleOtpStage(auto);
      else if (stage === "DASHBOARD") await handleDashboard(auto);
      else if (stage === "UPLOAD") await handleUpload(profile, auto);
      else if (stage === "MISSION") await handleMission(profile, auto);
      else if (stage === "SLOT") await handleSlotRotation(profile, auto, pacing);
    } catch {
      // Keep page resilient on extension reload
    } finally {
      isBusy = false;
    }
  }

  function startLoop() {
    if (loopTimer) clearInterval(loopTimer);
    runTick();
    loopTimer = setInterval(runTick, 650);
  }

  function stopLoop() {
    if (loopTimer) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "START_AUTOMATION") {
      resetAllFlags();
      cooldownUntil = 0;
      startLoop();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === "RESUME_AUTOMATION") {
      cooldownUntil = 0;
      startLoop();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === "PAUSE_AUTOMATION" || msg.type === "STOP_AUTOMATION") {
      stopLoop();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === "FILL_OTP") {
      handleOtpFillFromExtension(msg.code)
        .then((ok) => sendResponse({ ok }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });

  // On page load: resume only if RUNNING, or consume a fresh Phone OTP if already on the OTP page
  chrome.storage.local.get(["activeLicenseKey", "badshahStateV3"]).then((data) => {
    const st = data.badshahStateV3;
    if (!data.activeLicenseKey || !st) return;

    if (st.running && st.runStatus === "running") {
      startLoop();
    } else if (st.phoneOtpEnabled && detectStage() === "OTP") {
      consumePendingPhoneOtpIfFresh();
    }
  }).catch(() => {});
})();
