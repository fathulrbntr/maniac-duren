import { setFeedback } from "../ui/feedback.mjs";
import { periodField, bindDateRange } from "../ui/date-filter-ui.mjs";
import { filterDateRange } from "../sistem/filter-dates.mjs";
import { recordReadGuard } from "../ui/record-preview.mjs";
import { progressBadge } from "../ui/progress-ui.mjs";
import { filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { depositButtons, bindDeposits } from "../transaksi/cash-deposits-ui.mjs";
import { id, today, money, escape as e, receiptCode } from "../sistem/core.mjs";
import { activeShift } from "./cashier-shifts.mjs";
import { showReceipt } from "./cashier-ui.mjs";
import { canReadSettlement } from "./settlement.mjs";
import { showDailySettlement } from "./settlement-ui.mjs";
const time = (v) =>
  v
    ? new Date(v).toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        dateStyle: "medium",
        timeStyle: "short",
      }) + " WIB"
    : "—";
const outlet = (s, key) => s.stores.find((x) => x.id === key)?.name || "Outlet";
const canClose = (s, sh) =>
  sh.cashierId === s.me?.id || s.me?.role === "owner" || s.access?.finance;
const error = (d, x) => {
  d.querySelector("#form-error").textContent = x.message;
};
const submit = (d) => d.querySelector("[type=submit]");
const field = (label, html) => `<label class="field">${label}${html}</label>`;
const settlementButton = (s, store) =>
  canReadSettlement(s, store)
    ? `<button type="button" data-settlement-store="${e(store)}" title="Rekap hari ini">Rekap</button>`
    : "";
const cashInput = (name, value = "") =>
  `<input name="${name}" type="number" min="0" max="9000000000000000" step="any" value="${e(value)}" required inputmode="decimal">`;
const noteInput = () =>
  '<textarea name="note" maxlength="300" rows="3" placeholder="Catatan serah terima / penjelasan selisih"></textarea>';
const summary = (sh) => {
  const t = sh.summary || {},
    payments = t.payments || [
      { payment: "Tunai", sales: t.cashSales, refunds: t.cashRefunds },
      { payment: "QRIS", sales: t.qrisSales, refunds: t.qrisRefunds },
      { payment: "Transfer", sales: t.transferSales, refunds: t.transferRefunds },
    ];
  return `<dl class="shift-totals"><dt>Uang awal</dt><dd>${money(sh.openingCash)}</dd><dt>Penjualan (${t.salesCount || 0} transaksi)</dt><dd>${money(t.sales || 0)}</dd><dt>Refund (${t.refundCount || 0} transaksi)</dt><dd>${money(-(t.refunds || 0))}</dd>${payments.map((x) => `<dt>${e(x.payment)} bersih</dt><dd>${money((x.sales || 0) - (x.refunds || 0))}</dd>`).join("")}${t.cashExpenses ? `<dt>Pengeluaran tunai shift</dt><dd>${money(-t.cashExpenses)}</dd>` : ""}<dt class="shift-total">Kas yang seharusnya</dt><dd class="shift-total">${money(t.expectedCash || 0)}</dd>${sh.closedAt ? `<dt>Kas aktual</dt><dd>${money(sh.closingCash)}</dd><dt>Selisih</dt><dd class="${t.difference ? "error" : ""}">${money(t.difference || 0)}</dd>` : ""}</dl>`;
};
export function shiftBanner(s, store, { compact = false } = {}) {
  if (s.access && !s.access.sell) return "";
  if (!(s.cashierShiftVersion >= 83))
    return '<aside class="shift-banner"><div><b>Shift kasir belum tersedia</b><p>Pasang database/cashier-shifts-083.sql lalu muat ulang POS.</p></div></aside>';
  const sh = activeShift(s),
    here = sh?.storeId === store;
  const secondary = settlementButton(s, store) + depositButtons(s, store);
  const shiftAction = `<button type="button" ${sh ? `data-shift-close="${e(sh.id)}"` : "data-shift-open"} class="${sh ? "" : "primary"}" title="${sh ? "Tutup kasir" : "Buka kasir"}">${sh ? "Tutup" : "Buka"}</button>`;
  const actions =
    compact && secondary
      ? shiftAction +
        `<details class="note-tools shift-more"><summary>Opsi kasir</summary><div>${secondary}</div></details>`
      : secondary + shiftAction;
  const description = sh
    ? `${e(outlet(s, sh.storeId))} · sejak ${e(time(sh.openedAt))}${here ? "" : " · tutup shift ini sebelum membuka di outlet lain."}`
    : compact
      ? ""
      : "Isi uang awal sebelum menerima pembayaran.";
  return `<aside class="shift-banner" data-progress="${sh ? "active" : "pending"}"><div><b>${sh ? `<span class="shift-dot"></span> Kasir buka · ${e(sh.cashierName)}` : "Kasir belum dibuka"}</b>${description ? `<p>${description}</p>` : ""}</div><div class="shift-banner-actions">${actions}</div></aside>`;
}
export function bindShiftBanner(ctx, store, root = document) {
  const more = root.querySelector(".shift-more");
  if (more) {
    more.onclick = (ev) => {
      if (ev.target.closest("button")) more.open = false;
    };
    more.onkeydown = (ev) => {
      if (ev.key === "Escape" && more.open) {
        more.open = false;
        more.querySelector("summary").focus();
      }
    };
    more.onfocusout = (ev) => {
      if (ev.relatedTarget && !more.contains(ev.relatedTarget)) more.open = false;
    };
  }
  bindDeposits(ctx, root);
  root
    .querySelectorAll("[data-settlement-store]")
    .forEach(
      (button) =>
        (button.onclick = () => showDailySettlement(ctx, button.dataset.settlementStore)),
    );
  root
    .querySelectorAll("[data-shift-open]")
    .forEach((b) => (b.onclick = () => openShiftDialog(ctx, store)));
  root
    .querySelectorAll("[data-shift-close]")
    .forEach((b) => (b.onclick = () => closeShiftDialog(ctx, b.dataset.shiftClose)));
}
export function openShiftDialog(ctx, store) {
  const s = ctx.getState();
  if (!(s.cashierShiftVersion >= 83))
    return ctx.toast("Pasang SQL cashier-shifts-083 terlebih dahulu.", "error");
  if (activeShift(s))
    return ctx.toast("Tutup shift sebelumnya terlebih dahulu.", "neutral");
  const d = ctx.modal(
    "Buka kasir",
    `<p><b>${e(s.me?.name)}</b><br>${e(outlet(s, store))}</p>${field("Uang awal di laci (Rp.)", cashInput("openingCash", 0))}${field("Catatan (opsional)", noteInput())}<p class="muted">Hitung uang tunai yang tersedia sebelum mulai melayani. Satu akun memiliki satu shift terbuka.</p>`,
    "Buka",
    { centered: true },
  );
  d.classList.add("shift-dialog");
  let saving = false;
  const requestId = id();
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return;
    saving = true;
    submit(d).disabled = true;
    try {
      const f = ev.currentTarget;
      await ctx.mutate(
        "cashier_shift_open",
        {
          id: requestId,
          storeId: store,
          openingCash: f.elements.openingCash.value,
          note: f.elements.note.value,
        },
        { throwOnError: true },
      );
      d.close();
      ctx.render();
      ctx.toast("Kasir dibuka. Siap menerima pembayaran.", "success");
    } catch (x) {
      error(d, x);
    } finally {
      saving = false;
      submit(d).disabled = false;
    }
  };
  return d;
}
export async function closeShiftDialog(ctx, key) {
  let sh;
  try {
    sh = (await ctx.readShifts({ shiftId: key })).shift;
    if (!sh || sh.closedAt) throw Error("Shift sudah ditutup. Perbarui halaman.");
  } catch (x) {
    return ctx.toast(x.message, "error");
  }
  const d = ctx.modal(
    "Tutup kasir",
    `<p><b>${e(sh.cashierName)}</b><br>${e(outlet(ctx.getState(), sh.storeId))} · ${e(time(sh.openedAt))}</p><div data-close-summary>${summary(sh)}</div><p class="muted">Kas seharusnya = uang awal + penjualan tunai − refund tunai. Pembayaran non-tunai dan petty cash terpisah dari laci kasir.</p><button type="button" data-recount title="Hitung ulang kas">Ulangi</button>${field("Uang tunai yang dihitung (Rp.)", cashInput("closingCash"))}<p data-cash-difference role="status">Hitung uang tunai di laci, lalu isi jumlah aktual.</p>${field("Catatan / alasan selisih", noteInput())}<p class="muted">Catatan wajib jika ada selisih atau menutup shift kasir lain. Setelah ditutup, buka shift baru untuk pembayaran berikutnya.</p>`,
    "Konfirmasi",
    { centered: true },
  );
  d.classList.add("shift-dialog");
  const f = d.querySelector("form"),
    actual = f.elements.closingCash,
    requestId = id();
  let saving = false,
    loading = false;
  const diff = () => {
    d.querySelector("[data-cash-difference]").textContent =
      actual.value === ""
        ? "Isi jumlah uang tunai aktual."
        : "Selisih: " + money(Number(actual.value) - sh.summary.expectedCash);
    f.elements.note.required =
      actual.value !== "" &&
      (Number(actual.value) !== sh.summary.expectedCash ||
        sh.cashierId !== ctx.getState().me?.id);
    f.elements.note.minLength = f.elements.note.required ? 3 : 0;
  };
  actual.oninput = diff;
  diff();
  d.querySelector("[data-recount]").onclick = async () => {
    if (saving || loading) return;
    loading = true;
    submit(d).disabled = true;
    try {
      const updated = (await ctx.readShifts({ shiftId: key })).shift;
      if (!updated || updated.closedAt)
        throw Error("Shift sudah ditutup. Tutup dialog lalu perbarui halaman.");
      sh = updated;
      d.querySelector("[data-close-summary]").innerHTML = summary(sh);
      d.querySelector("#form-error").textContent = "";
      diff();
    } catch (x) {
      error(d, x);
    } finally {
      loading = false;
      submit(d).disabled = false;
    }
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || loading) return;
    saving = true;
    submit(d).disabled = true;
    try {
      await ctx.mutate(
        "cashier_shift_close",
        {
          id: requestId,
          shiftId: key,
          expectedRevision: sh.revision,
          closingCash: actual.value,
          note: f.elements.note.value,
        },
        { throwOnError: true },
      );
      d.close();
      ctx.render();
      ctx.toast("Kasir ditutup. Rekap tersimpan di riwayat shift.", "success");
    } catch (x) {
      error(d, x);
    } finally {
      saving = false;
      submit(d).disabled = false;
    }
  };
  return d;
}
const options = (rows, selected) =>
  rows
    .map(
      (x) =>
        `<option value="${e(x.id)}" ${x.id === selected ? "selected" : ""}>${e(x.name)}</option>`,
    )
    .join("");
const shiftTabs = [
  ["active", "Aktif", "Kasir aktif"],
  ["history", "Riwayat", "Riwayat tutup kasir"],
];
const selectedTabs = new Map();
const tabScope = (s, store) => JSON.stringify([s.me?.id, store]);
const pager = (key, offset, more) =>
  offset || more
    ? `<div class="shift-pager"><button type="button" data-${key}-prev ${offset ? "" : "disabled"}>Sebelumnya</button><span>Halaman ${Math.floor(offset / 20) + 1}</span><button type="button" data-${key}-next ${more ? "" : "disabled"}>Berikutnya</button></div>`
    : "";

function shiftRows(s, rows, active) {
  if (!rows.length)
    return `<p class="empty">${active ? "Tidak ada kasir aktif pada filter ini." : "Belum ada shift yang ditutup pada periode ini."}</p>`;
  return `<div data-list-rows="shift-${active ? "aktif" : "riwayat"}">${rows
    .map((sh) => {
      const difference = sh.summary.difference || 0;
      return `<button type="button" class="shift-record ${active ? "shift-card" : ""}" data-shift-detail="${e(sh.id)}"><span><strong>${e(sh.cashierName)}</strong><small>${e(outlet(s, sh.storeId))} · ${e(time(active ? sh.openedAt : sh.closedAt))}</small></span><span><strong>${money(active ? sh.summary.expectedCash : sh.closingCash)}</strong>${active ? "<small>Kas seharusnya</small>" : progressBadge(difference ? "attention" : "done", difference ? "Selisih " + money(difference) : "Kas sesuai")}</span></button>`;
    })
    .join("")}</div>`;
}

function entryList(s, shift, rows) {
  if (!rows.length) return '<p class="empty">Belum ada transaksi pada shift ini.</p>';
  return `<div class="shift-log" data-list-rows="shift-transaksi">${rows
    .map((x) => {
      const refund = x.kind === "refund";
      const detail = [
        x.cashierName !== shift.cashierName && x.cashierName,
        x.storeId !== shift.storeId && outlet(s, x.storeId),
        time(x.createdAt),
      ]
        .filter(Boolean)
        .join(" · ");
      return `<button type="button" class="shift-record" data-shift-receipt="${e(x.sourceId)}" data-source="${e(x.sourceKind)}" title="Buka struk #${e(receiptCode(x.sourceId))}"><span><strong>#${e(receiptCode(x.sourceId))}</strong><small>${e(detail)}</small></span><span><strong>${money(refund ? -x.amount : x.amount)}</strong><small>${refund ? "Refund" : "Penjualan"} · ${e(x.payment)}</small></span></button>`;
    })
    .join("")}</div>`;
}

const pageBanner = (s, store) =>
  s.access && !s.access.sell
    ? settlementButton(s, store) + depositButtons(s, store)
    : shiftBanner(s, store, { compact: true });

function bindTabs(buttons, select) {
  for (const [i, b] of buttons.entries()) {
    b.onclick = () => select(b);
    b.onkeydown = (event) => {
      const n = buttons.length,
        next = {
          ArrowLeft: (i + n - 1) % n,
          ArrowRight: (i + 1) % n,
          Home: 0,
          End: n - 1,
        }[event.key];
      if (next == null) return;
      event.preventDefault();
      buttons[next].focus({ preventScroll: true });
      buttons[next].click();
    };
  }
}

export function shiftsPage(s, store) {
  const selected = selectedTabs.get(tabScope(s, store)) || "active";
  return `<section class="shifts-page supply-workspace">
    <div class="note-summary"><div class="list-view-toolbar">
    <div class="segmented-control" role="tablist" aria-label="Shift kasir">${shiftTabs.map(([key, label]) => `<button type="button" role="tab" id="shift-tab-${key}" data-shift-tab="${key}" aria-controls="shift-panel-${key}" aria-selected="${key === selected}" tabindex="${key === selected ? 0 : -1}">${label}</button>`).join("")}</div>
      <details class="page-filter"><summary class="filter-trigger">${filterControlContent()}</summary><form data-shift-filters class="panel filter-fields">${field("Outlet", `<select name="storeId"><option value="">Semua outlet</option>${options(s.stores, "")}</select>`)}${field("Kasir", '<select name="cashierId"><option value="">Semua kasir</option></select>')}${periodField("monthToDate", { monthToDate: true })}${field("Dari tanggal", `<input name="from" type="date" required>`)}${field("Sampai tanggal", `<input name="to" type="date" required>`)}<div class="filter-actions"><button type="submit">Tampilkan</button></div></form></details>
    </div></div>
    <div data-shift-banner ${selected !== "active" ? "hidden" : ""}>${pageBanner(s, store)}</div>
    <div data-shifts-data aria-busy="true">${shiftTabs.map(([key, , heading]) => `<section class="panel" role="tabpanel" id="shift-panel-${key}" aria-labelledby="shift-tab-${key}" ${selected !== key ? "hidden" : ""}><h3>${heading}</h3><div data-shift-list="${key}"></div></section>`).join("")}</div>
    <div class="shift-tools"><small class="muted" data-shifts-status role="status">Memuat data shift…</small></div></section>`;
}
export function bindShiftsPage(ctx, store) {
  const root = document.querySelector(".shifts-page");
  if (!root) return;
  const form = root.querySelector("[data-shift-filters]"),
    host = root.querySelector("[data-shifts-data]"),
    status = root.querySelector("[data-shifts-status]"),
    banner = root.querySelector("[data-shift-banner]"),
    buttons = [...root.querySelectorAll("[data-shift-tab]")],
    scope = tabScope(ctx.getState(), store);
  let historyOffset = 0,
    loading = false,
    readVersion = 0,
    period,
    filters = { storeId: "", cashierId: "" };
  const preset = form.querySelector("[data-range-preset]");
  const syncDates = bindDateRange(preset, form.elements.from, form.elements.to);
  let selectedPeriod = "monthToDate",
    customPeriod;
  const syncPeriod = (restoreInputs = false) => {
    const next =
      selectedPeriod === "custom"
        ? customPeriod
        : filterDateRange(selectedPeriod, today());
    const changed = next.from !== period?.from || next.to !== period?.to;
    if (restoreInputs) {
      preset.value = selectedPeriod;
      preset.dispatchEvent(new Event("select-sync"));
    }
    if (changed || restoreInputs) {
      form.elements.from.value = next.from;
      form.elements.to.value = next.to;
      syncDates();
    }
    if (changed) {
      period = next;
      historyOffset = 0;
      host.querySelector('[data-shift-list="history"]').replaceChildren();
    }
    return changed;
  };
  const select = (key) => {
    selectedTabs.set(scope, key);
    for (const b of buttons) {
      const active = b.dataset.shiftTab === key;
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
      root.querySelector("#" + b.getAttribute("aria-controls")).hidden = !active;
    }
    banner.hidden = key !== "active";
    preset.disabled = key === "active";
    preset.closest("label").hidden = preset.disabled;
    for (const date of [form.elements.from, form.elements.to]) {
      date.disabled = key === "active";
    }
    if (syncPeriod(true)) refresh();
  };
  bindTabs(buttons, (button) => select(button.dataset.shiftTab));
  bindShiftBanner(ctx, store, root);
  const refresh = async () => {
    const version = ++readVersion;
    if (loading || !root.isConnected) return false;
    syncPeriod();
    loading = true;
    host.setAttribute("aria-busy", "true");
    try {
      const data = await ctx.readShifts({ ...filters, ...period, historyOffset });
      if (!root.isConnected || version !== readVersion) return;
      const s = ctx.getState();
      banner.innerHTML = pageBanner({ ...s, cashierShifts: data.active }, store);
      bindShiftBanner(ctx, store, root);
      const active = data.active.filter(
        (x) =>
          (!filters.storeId || x.storeId === filters.storeId) &&
          (!filters.cashierId || x.cashierId === filters.cashierId),
      );
      const people = new Map(
        [
          ...(s.people || []),
          ...(s.employees || []),
          ...data.active.map((x) => ({ id: x.cashierId, name: x.cashierName })),
          ...data.history.map((x) => ({ id: x.cashierId, name: x.cashierName })),
          ...data.entries.map((x) => ({ id: x.cashierId, name: x.cashierName })),
        ].map((x) => [x.id, x]),
      );
      const selected = form.elements.cashierId.value;
      for (const x of people.values())
        if (![...form.elements.cashierId.options].some((o) => o.value === x.id)) {
          const option = new Option(x.name, x.id);
          form.elements.cashierId.add(option);
        }
      form.elements.cashierId.value = selected;
      root.querySelector('[data-shift-list="active"]').innerHTML = shiftRows(
        s,
        active,
        true,
      );
      root.querySelector('[data-shift-list="history"]').innerHTML =
        shiftRows(s, data.history.slice(0, 20), false) +
        pager("history", historyOffset, data.history.length > 20);
      setFeedback(status, "Diperbarui " + time(data.fetchedAt), "success");
      bindDetails(ctx, host);
      for (const [suffix, delta] of [
        ["prev", -20],
        ["next", 20],
      ])
        host.querySelector(`[data-history-${suffix}]`)?.addEventListener("click", () => {
          if (loading) return;
          historyOffset = Math.max(0, historyOffset + delta);
          refresh();
        });
    } catch (x) {
      if (root.isConnected && version === readVersion)
        setFeedback(status, x.message, "error");
      return false;
    } finally {
      loading = false;
      if (root.isConnected && version !== readVersion) {
        refresh();
      } else if (root.isConnected) {
        host.setAttribute("aria-busy", "false");
      }
    }
  };
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (loading) return;
    const { from, to, storeId, cashierId } = Object.fromEntries(new FormData(form));
    if (from && from > to) {
      setFeedback(
        status,
        "Tanggal awal harus sebelum atau sama dengan tanggal akhir.",
        "error",
      );
      return;
    }
    form.closest("details").open = false;
    if (from && to) {
      selectedPeriod = preset.value;
      customPeriod = selectedPeriod === "custom" ? { from, to } : undefined;
    }
    filters = { storeId, cashierId };
    historyOffset = 0;
    refresh();
  };
  ctx.onPageRefresh?.(refresh);
  select(selectedTabs.get(scope) || "active");
}
function bindDetails(ctx, root) {
  root
    .querySelectorAll("[data-shift-detail]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          showShiftDetail(ctx, b.dataset.shiftDetail, recordReadGuard(b))),
    );
  root.querySelectorAll("[data-shift-receipt]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          let s = ctx.getState();
          const kind = b.dataset.source,
            key = b.dataset.shiftReceipt;
          if (!(kind === "order" ? s.orders : s.sales)?.some((x) => x.id === key)) {
            await ctx.refresh();
            if (!b.isConnected || !root.closest("dialog")?.open || b.closest("[hidden]"))
              return;
            s = ctx.getState();
          }
          if (!(kind === "order" ? s.orders : s.sales)?.some((x) => x.id === key))
            throw Error("Struk tidak tersedia untuk akun ini. Hubungi pengelola.");
          b.disabled = false;
          b.focus({ preventScroll: true });
          if (kind === "order") showReceipt(ctx, key);
          else ctx.showLegacyReceipt(key);
        } catch (x) {
          ctx.toast(x.message, "error");
        } finally {
          b.disabled = false;
        }
      }),
  );
}
async function showShiftDetail(ctx, key, current) {
  try {
    const data = await ctx.readShifts({ shiftId: key }),
      sh = data.shift;
    if (!current()) return;
    if (!sh) throw Error("Shift tidak ditemukan");
    const d = ctx.modal(
      "Detail shift kasir",
      `<div class="segmented-control shift-detail-tabs" role="tablist" aria-label="Detail shift kasir">
        <button type="button" role="tab" id="shift-detail-tab-summary" aria-controls="shift-detail-summary" data-shift-detail-tab="summary" aria-selected="true">Ringkasan</button>
        <button type="button" role="tab" id="shift-detail-tab-entries" aria-controls="shift-detail-entries" data-shift-detail-tab="entries" aria-selected="false" tabindex="-1">Transaksi</button>
      </div><section role="tabpanel" id="shift-detail-summary" aria-labelledby="shift-detail-tab-summary">${recordFacts(
        [
          ["Kasir", sh.cashierName],
          ["Outlet", outlet(ctx.getState(), sh.storeId)],
          ["Dibuka", time(sh.openedAt)],
          ...(sh.closedAt
            ? [
                ["Ditutup", time(sh.closedAt)],
                ["Ditutup oleh", sh.closedName],
              ]
            : []),
        ],
      )}
      <section><h3>Ringkasan kas</h3>${summary(sh)}</section>${
        sh.openingNote || sh.closingNote
          ? recordFacts([
              ["Catatan awal", sh.openingNote],
              ["Catatan penutupan", sh.closingNote],
            ])
          : ""
      }
      </section><section role="tabpanel" id="shift-detail-entries" class="shift-detail-entries" aria-labelledby="shift-detail-tab-entries" hidden><h3>Transaksi shift</h3><p class="muted">${e(sh.cashierName)} · ${e(outlet(ctx.getState(), sh.storeId))} · ${e(time(sh.openedAt))}</p><div data-detail-log></div></section>`,
      "Tutup",
    );
    d.classList.add("shift-detail-dialog");
    const tabs = [...d.querySelectorAll("[data-shift-detail-tab]")];
    bindTabs(tabs, (selected) => {
      for (const tab of tabs) {
        const active = tab === selected;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        d.querySelector("#" + tab.getAttribute("aria-controls")).hidden = !active;
      }
    });
    if (!sh.closedAt && canClose(ctx.getState(), sh)) {
      const actions = d.querySelector(".modal-actions");
      actions.innerHTML =
        '<button type="button" data-close-selected-shift title="Tutup kasir">Tutup</button>';
      actions.querySelector("button").onclick = () => closeShiftDialog(ctx, sh.id);
    }
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      d.close();
    };
    let offset = 0,
      loading = false;
    const display = (rows) => {
      const host = d.querySelector("[data-detail-log]");
      host.innerHTML =
        entryList(ctx.getState(), sh, rows.slice(0, 20)) +
        pager("detail", offset, rows.length > 20);
      bindDetails(ctx, host);
      for (const [suffix, delta] of [
        ["prev", -20],
        ["next", 20],
      ])
        host
          .querySelector(`[data-detail-${suffix}]`)
          ?.addEventListener("click", async () => {
            if (loading) return;
            loading = true;
            const next = Math.max(0, offset + delta);
            try {
              const fresh = await ctx.readShifts({ shiftId: key, offset: next });
              offset = next;
              if (d.open) display(fresh.entries);
            } catch (x) {
              error(d, x);
            } finally {
              loading = false;
            }
          });
    };
    display(data.entries);
  } catch (x) {
    ctx.toast(x.message, "error");
  }
}
