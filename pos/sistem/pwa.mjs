import { setFeedback } from "../ui/feedback.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
// The service worker caches static application files only. Financial records are
// owned by the durable checkout outbox and are never deleted by worker updates.
let deferredPrompt = null;
let started = false;
let installed = false;
let prompting = false;
let errorMessage = "";
let standalone;

function isInstalled() {
  return installed || standalone?.matches || globalThis.navigator?.standalone === true;
}

export function installButton() {
  return `<div class="pos-install" data-pos-install-control hidden><button type="button" class="pos-install-button" data-pos-install aria-label="Pasang aplikasi Maniac Duren POS" title="Install aplikasi">${uiIcon("download")}<span>Pasang</span></button><span class="pos-install-status" data-pos-install-status role="status" hidden></span></div>`;
}

export function bindInstall() {
  if (typeof document === "undefined") return;
  const ready = !!deferredPrompt && !isInstalled();
  document.querySelectorAll("[data-pos-install-control]").forEach((control) => {
    control.hidden = isInstalled() || (!ready && !errorMessage);
    const button = control.querySelector("[data-pos-install]");
    button.hidden = !ready;
    button.disabled = prompting;
    const status = control.querySelector("[data-pos-install-status]");
    setFeedback(status, errorMessage, "error");
    status.hidden = !errorMessage;
  });
}

async function promptInstall(event) {
  if (!event.target.closest?.("[data-pos-install]")) return;
  if (!deferredPrompt || prompting || isInstalled()) return;
  const prompt = deferredPrompt;
  prompting = true;
  errorMessage = "";
  bindInstall();
  try {
    // Invoke during the user's click, before yielding, to preserve user activation.
    await prompt.prompt();
    await prompt.userChoice;
  } catch {
    if (!isInstalled())
      errorMessage = "Belum berhasil dipasang. Coba melalui menu browser → Install.";
  } finally {
    // Each event can be used once; wait for a fresh event after dismissal.
    if (deferredPrompt === prompt) deferredPrompt = null;
    prompting = false;
    bindInstall();
  }
}

// The app supplies its guard after startup, so an early update cannot interrupt
// session restoration or an operator entering a transaction.
let canReload = () => false;
export function setUpdateGuard(guard) {
  canReload = guard;
}

function watchReleases(worker, registration) {
  let pending = false,
    reloading = false,
    checking = false;
  let lastCheck = Date.now(),
    lastInput = Date.now();
  const checkInterval = 60_000;
  const inspect = () => worker.controller?.postMessage("pos-check-window-release");
  function apply() {
    if (
      pending &&
      !reloading &&
      !document.hidden &&
      navigator.onLine !== false &&
      Date.now() - lastInput >= 5000 &&
      canReload()
    ) {
      reloading = true;
      window.location.reload();
    }
  }
  async function check() {
    if (document.hidden || navigator.onLine === false) return;
    inspect();
    apply();
    if (checking || Date.now() - lastCheck < checkInterval) return;
    checking = true;
    lastCheck = Date.now();
    try {
      await registration.update();
    } catch {
      // Retry on the next check; the installed release remains usable offline.
    } finally {
      checking = false;
    }
  }
  worker.addEventListener("controllerchange", inspect);
  worker.addEventListener("message", (event) => {
    if (event.source !== worker.controller || event.data !== "pos-release-ready") return;
    pending = true;
    apply();
  });
  for (const type of ["pointerdown", "keydown", "input"])
    document.addEventListener(
      type,
      () => {
        lastInput = Date.now();
      },
      { capture: true, passive: true },
    );
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("online", () => {
    lastCheck = 0;
    void check();
  });
  document.addEventListener("visibilitychange", check);
  window.setInterval(check, checkInterval);
  window.setInterval(() => {
    if (pending) apply();
  }, 5000);
  inspect();
}

export function startPWA() {
  if (started || typeof window === "undefined" || typeof document === "undefined")
    return false;
  started = true;
  if (globalThis.navigator?.serviceWorker?.register)
    navigator.serviceWorker
      .register("/pos/sw.js", { scope: "/pos/", updateViaCache: "none" })
      .then((registration) => watchReleases(navigator.serviceWorker, registration))
      .catch(() => {
        // Installation may be unavailable/offline; the active page and its
        // durable checkout journal must keep working without a page reload.
      });
  standalone = window.matchMedia?.("(display-mode: standalone)");
  standalone?.addEventListener?.("change", bindInstall);
  window.addEventListener("beforeinstallprompt", (event) => {
    if (isInstalled()) return;
    event.preventDefault();
    deferredPrompt = event;
    errorMessage = "";
    bindInstall();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferredPrompt = null;
    errorMessage = "";
    bindInstall();
  });
  document.addEventListener("click", promptInstall);
  bindInstall();
  return true;
}
