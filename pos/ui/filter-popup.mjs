// The panel stays in its own form/workspace. The top layer prevents clipping by
// scrollable record lists and lets editable dropdowns open above the filter.
export function installFilterPopups() {
  let active;
  function release() {
    if (!active) return;
    const { panel, events, bounds, changes } = active;
    active = undefined;
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    events.abort();
    bounds.disconnect();
    changes.disconnect();
    if (panel.hidePopover && panel.matches(":popover-open")) panel.hidePopover();
    panel.removeAttribute("popover");
    panel.removeAttribute("data-filter-popup");
    for (const key of [
      "--filter-left",
      "--filter-top",
      "--filter-height",
      "--filter-width",
    ])
      panel.style.removeProperty(key);
  }
  function close(restoreFocus = false) {
    if (!active) return;
    const { trigger } = active;
    release();
    if (trigger.matches("summary")) trigger.parentElement.open = false;
    else if (trigger.isConnected && trigger.getAttribute("aria-expanded") === "true")
      trigger.click();
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  function sync(trigger) {
    const disclosure = trigger.matches("summary") ? trigger.parentElement : null;
    const open = disclosure
      ? disclosure.open
      : trigger.getAttribute("aria-expanded") === "true";
    if (!open || !trigger.isConnected) {
      if (active?.trigger === trigger) release();
      return;
    }
    if (active?.trigger === trigger) return;
    close();
    const target = disclosure
      ? trigger.nextElementSibling
      : document.getElementById(trigger.getAttribute("aria-controls"));
    const panel = target?.closest(".inv-filters") || target;
    if (!panel) return;
    const events = new AbortController();
    const opts = { signal: events.signal };
    function place() {
      if (!trigger.isConnected || !trigger.getClientRects().length) return close();
      const box = trigger.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft || 0) + 8,
        top = (viewport?.offsetTop || 0) + 8;
      const width = (viewport?.width || window.innerWidth) - 16;
      const bottom = top + (viewport?.height || window.innerHeight) - 16;
      const panelWidth = Math.min(448, width);
      const below = bottom - box.bottom - 5,
        above = box.top - top - 5;
      if (box.bottom <= top || box.top >= bottom) return close();
      const up = below < Math.min(panel.scrollHeight + 2, 320) && above > below;
      panel.style.setProperty("--filter-width", panelWidth + "px");
      panel.style.setProperty(
        "--filter-left",
        Math.max(left, Math.min(box.right - panelWidth, left + width - panelWidth)) +
          "px",
      );
      panel.style.setProperty(
        "--filter-height",
        Math.max(0, Math.min(up ? above : below, 540)) + "px",
      );
      panel.style.setProperty(
        "--filter-top",
        (up ? box.top - panel.offsetHeight - 5 : box.bottom + 5) + "px",
      );
    }
    const bounds = new ResizeObserver(place);
    const changes = new MutationObserver(() => {
      if (!trigger.isConnected || !panel.isConnected) return release();
      if (
        disclosure ? !disclosure.open : trigger.getAttribute("aria-expanded") !== "true"
      )
        release();
    });
    active = { trigger, panel, events, bounds, changes };
    panel.dataset.filterPopup = "";
    if (panel.showPopover) {
      panel.setAttribute("popover", "manual");
      panel.showPopover();
    }
    place();
    if (!active) return;
    bounds.observe(trigger);
    bounds.observe(panel);
    changes.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "aria-expanded"],
    });
    document.addEventListener(
      "scroll",
      (event) => {
        if (!panel.contains(event.target)) place();
      },
      { ...opts, capture: true },
    );
    window.addEventListener("resize", place, opts);
    window.visualViewport?.addEventListener("resize", place, opts);
    window.visualViewport?.addEventListener("scroll", place, opts);
  }
  document.addEventListener(
    "toggle",
    (event) => {
      if (!event.target.matches("details")) return;
      const trigger = event.target.querySelector(":scope > summary.filter-trigger");
      if (trigger) sync(trigger);
    },
    true,
  );
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button.filter-trigger");
    if (button) sync(button);
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        active &&
        !active.panel.contains(event.target) &&
        !active.trigger.contains(event.target)
      )
        close();
    },
    true,
  );
  // A barcode reader or keyboard can move to the list search without pointerdown.
  document.addEventListener("focusin", (event) => {
    if (
      active &&
      event.target.matches('input[type="search"]') &&
      !active.panel.contains(event.target)
    )
      close();
  });
  document.addEventListener("keydown", (event) => {
    if (!active || event.defaultPrevented) return;
    if (event.key === "Tab" && !event.shiftKey && event.target === active.trigger) {
      const first = [
        ...active.panel.querySelectorAll("input, select, button, summary"),
      ].find((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
      if (first) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    }
  });
}
