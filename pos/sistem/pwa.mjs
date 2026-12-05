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
  return `<div class="pos-install" data-pos-install-control hidden><button type="button" class="pos-install-button" data-pos-install aria-label="Install aplikasi Maniac Duren POS" title="Install aplikasi">${uiIcon("download")}<span>Install aplikasi</span></button><span class="pos-install-status" data-pos-install-status role="status" hidden></span></div>`;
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
    status.textContent = errorMessage;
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

export function startPWA() {
  if (started || typeof window === "undefined" || typeof document === "undefined")
    return false;
  started = true;
  if (globalThis.navigator?.serviceWorker?.register)
    navigator.serviceWorker
      .register("/pos/sw.js", { scope: "/pos/", updateViaCache: "none" })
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
