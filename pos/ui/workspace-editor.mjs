let activeEditor;

export function workspaceEditorMedia() {
  return matchMedia(
    "(min-width: 600px) and (min-height: 540px), (min-width: 960px) and (hover: hover)",
  );
}

export function measureEditor(header) {
  if (!header) return;
  const box = header.getBoundingClientRect();
  const rail = header.parentElement.querySelector(".flat-report .report-menu");
  const width =
    rail && workspaceEditorMedia().matches
      ? box.right - rail.getBoundingClientRect().right - 22
      : Math.min(box.width * 0.65, Math.max(box.width / 2, box.width - 320));
  document.body.style.setProperty("--editor-width", Math.round(width) + "px");
  document.body.style.setProperty("--editor-top", Math.ceil(box.height) + 10 + "px");
}

export async function closeWorkspaceEditor() {
  if (!activeEditor?.dialog.open) return true;
  const { dialog, requestClose } = activeEditor;
  if (document.querySelector("dialog:modal") && !dialog.matches(":modal")) return false;
  await requestClose();
  return !dialog.open;
}

// A native modal makes the header inert. Move its existing control into reach until the modal closes.
export function bindDialogRefresh(dialog) {
  const app = document.getElementById("app");
  const place = () => {
    const theme = app.querySelector(".workspace-tools [data-theme-toggle]");
    const headerButton = theme?.parentElement.querySelector("#pos-refresh");
    const dialogButton = dialog.querySelector("#pos-refresh");
    if (dialogButton && (!theme || headerButton)) dialogButton.remove();
    if (dialog.matches(":modal") && headerButton) {
      dialog.querySelector(".modal-head .close").before(headerButton);
    } else if (!dialog.matches(":modal") && theme && dialogButton && !headerButton) {
      theme.before(dialogButton);
    }
    if (!dialog.open) observer.disconnect();
  };
  const observer = new MutationObserver(place);
  observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  observer.observe(app, { childList: true });
  place();
}

// Keep the same form and its scan/upload listeners when a device changes orientation.
export function showWorkspaceEditor(dialog, requestClose) {
  const shell = document.querySelector("#pos-main");
  if (!shell || document.querySelector("dialog[open]")) {
    dialog.showModal();
    return;
  }
  const media = workspaceEditorMedia();
  const app = document.getElementById("app");
  // Native close can arrive after the next page has already bound its previews.
  dialog.dataset.editorPage = app.querySelector(".shell").dataset.page;
  const opener = document.activeElement;
  // A report row drills into the active report. Closing it restores that report.
  const fromRecord =
    opener?.hasAttribute("data-current-record") && !opener.closest(".report-detail");
  if (fromRecord) dialog.dataset.previewRecord = opener.dataset.currentRecord;
  const events = new AbortController();
  const options = { signal: events.signal };
  if (fromRecord) {
    dialog.dataset.recordDetail = "";
    const picker = document.createElement("button");
    picker.type = "button";
    picker.className = "record-list-picker";
    picker.textContent = "Daftar";
    picker.setAttribute("aria-label", "Lihat daftar");
    picker.onclick = async () => {
      dialog.dataset.pickRecord = "";
      await requestClose();
      if (dialog.open) delete dialog.dataset.pickRecord;
    };
    dialog.querySelector(".modal-head")?.append(picker);
  }
  let presentationCloses = 0;
  let switching = false;

  const measure = () => measureEditor(app.querySelector("#pos-main > .topbar"));
  const resize = new ResizeObserver(measure);
  const observeHeader = () => {
    resize.disconnect();
    const header = app.querySelector("#pos-main > .topbar");
    if (header) resize.observe(header);
    measure();
  };
  const shellChanges = new MutationObserver(observeHeader);
  shellChanges.observe(app, { childList: true });
  observeHeader();

  const present = () => {
    if (dialog.dataset.editorLayout && !dialog.open) return;
    const mode = media.matches ? "panel" : "center";
    if (dialog.open && dialog.dataset.editorLayout === mode) return;
    // A nested native dialog must keep its place at the top of the browser's modal stack.
    if (document.querySelector("dialog:modal") && !dialog.matches(":modal")) return;
    if ([...document.querySelectorAll("dialog:modal")].some((node) => node !== dialog))
      return;
    const focus = dialog.contains(document.activeElement) ? document.activeElement : null;
    const scroll = dialog.scrollTop;
    if (dialog.open) {
      presentationCloses++;
      dialog.close();
    }
    dialog.dataset.editorLayout = mode;
    if (media.matches) dialog.show();
    else dialog.showModal();
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    dialog.scrollTop = scroll;
  };
  dialog.addEventListener(
    "close",
    (event) => {
      if (presentationCloses) {
        presentationCloses--;
        event.stopImmediatePropagation();
        return;
      }
      if (activeEditor?.dialog === dialog) activeEditor = undefined;
      resize.disconnect();
      shellChanges.disconnect();
      events.abort();
      opener?.removeAttribute("data-editor-selected");
      if (opener?.isConnected && document.activeElement === document.body)
        opener.focus({ preventScroll: true });
    },
    { capture: true },
  );
  activeEditor = { dialog, requestClose };
  opener?.setAttribute("data-editor-selected", "");
  media.addEventListener("change", present, options);
  document.addEventListener(
    "close",
    (event) => {
      if (event.target !== dialog && dialog.open)
        queueMicrotask(() => dialog.open && present());
    },
    { capture: true, ...options },
  );

  // List filters stay usable. Leaving the record uses its normal busy, dirty and scan guards.
  app.addEventListener(
    "click",
    (event) => {
      if (!dialog.open || dialog.dataset.editorLayout !== "panel") return;
      const target = event.target.closest?.(
        "button, a, summary, input, select, textarea, label, tr, [role=button], [tabindex]",
      );
      if (
        !target ||
        target.closest(
          "[data-sidebar-toggle], #active-store, #office-branch, #pos-refresh",
        )
      )
        return;
      // The active navigation item and tab already point to this detail.
      if (
        target.closest('[data-view][aria-current="page"]')?.dataset.view ===
          app.querySelector(".shell")?.dataset.page ||
        target.closest(
          '[data-note-section-tab][aria-pressed="true"], .document-toolbar button[aria-pressed="true"], .list-view-toolbar button[aria-pressed="true"], [role="tab"][aria-selected="true"]',
        )
      )
        return;
      // Clicking the selected row keeps its existing detail and pending form state.
      if (
        fromRecord &&
        target.hasAttribute("data-current-record") &&
        target.dataset.currentRecord === dialog.dataset.previewRecord
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        dialog.querySelector("[data-editor-refocus]")?.focus();
        return;
      }
      const filter = target.closest(
        ".list-filter-bar, .recipe-search, .filter-fields, .page-filter, .note-figures, .inv-search, .filter-trigger, .history-filter, .page-actions > summary",
      );
      if (filter && !dialog.hasAttribute("data-page-form")) return;
      if (switching) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const result = requestClose();
      if (!dialog.open) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      switching = true;
      Promise.resolve(result).then(() => {
        switching = false;
        if (!dialog.open && target.isConnected && !target.disabled) target.click();
      });
    },
    { capture: true, ...options },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        dialog.open &&
        dialog.dataset.editorLayout === "panel" &&
        !document.querySelector("dialog:modal") &&
        !event.target.closest?.('[aria-expanded="true"][role="combobox"]')
      ) {
        event.preventDefault();
        if (!fromRecord) requestClose(true);
      }
    },
    options,
  );
  present();
}

// Keep feature-specific submit handlers, button states, form ownership and validation intact.
export function bindPageEditors(root, modal, render) {
  for (const form of root.querySelectorAll("form[data-page-editor]")) {
    const title = form.dataset.pageEditor;
    const opener = document.createElement("button");
    opener.type = "button";
    opener.className = "primary";
    opener.title = title;
    opener.textContent = title.split(" ")[0];
    opener.dataset.openPageEditor = form.id || title;
    form.before(opener);
    form.hidden = true;
    let reopenFresh = false;
    opener.onclick = () => {
      if (reopenFresh) {
        render();
        document
          .querySelector(
            `[data-open-page-editor="${CSS.escape(opener.dataset.openPageEditor)}"]`,
          )
          ?.click();
        return;
      }
      opener.disabled = true;
      const dialog = modal(title, "");
      dialog.dataset.pageForm = "";
      const actions = dialog.querySelector(".modal-actions");
      const submit = form.querySelector('[type="submit"]');
      const originalSubmitPosition = document.createComment("submit");
      if (submit) {
        if (submit.matches(":disabled")) submit.disabled = true;
        submit.before(originalSubmitPosition);
        actions.querySelector('[type="submit"]').replaceWith(submit);
      }
      dialog.querySelector("form").replaceWith(form);
      form.append(actions);
      form.hidden = false;
      dialog.addEventListener(
        "close",
        () => {
          if (!opener.isConnected) return;
          opener.disabled = false;
          if (submit) originalSubmitPosition.replaceWith(submit);
          actions.remove();
          form.hidden = true;
          form.dataset.dirty = "false";
          opener.after(form);
          reopenFresh = true;
        },
        { once: true },
      );
      (
        form.querySelector(
          "input:not([hidden]):not([type=hidden]):not(:disabled), select:not([hidden], .sku-select-source, :disabled)",
        ) || form.querySelector("button")
      )?.focus();
    };
  }
}
