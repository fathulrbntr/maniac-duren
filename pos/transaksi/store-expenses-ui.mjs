import { escape as e, id, money, today } from "../sistem/core.mjs";
import { pettyPanel, bindPetty } from "./petty-cash-ui.mjs";
import { activeShift } from "../cashier/cashier-shifts.mjs";

import { workflowList, sessionDialog } from "../sistem/supply-session-ui.mjs";
import { recordFacts } from "../ui/workflow-ui.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";

const tabs = [
  ["expenses", "Pengeluaran"],
  ["petty", "Petty cash"],
];
const selectedTabs = new Map();
const tabScope = (s, store) => JSON.stringify([s.me?.userId || s.me?.id, store]);
const field = (label, input) =>
  `<label class="field"><span>${label}</span>${input}</label>`;
const categories = [
  "Gaji",
  "Sewa",
  "Listrik & air",
  "Transportasi",
  "Operasional",
  "Lainnya",
];

// Both entry points use the same expense fields and payment methods.
export function expenseFields(contextFields = "", cashier = false, petty = false) {
  return `<div class="form-grid">${contextFields}${field("Kategori", `<select name="category" required>${cashier ? '<option value="">Pilih kategori</option>' : ""}${(petty ? categories.slice(3) : categories).map((x) => `<option>${e(x)}</option>`).join("")}</select>`)}${field("Nominal (Rp.)", '<input type="number" name="amount" min="0.01" max="1000000000000000" step="any" inputmode="decimal" required>')}${field("Pembayaran", '<select name="payment" required><option>Tunai</option><option>Transfer</option><option>QRIS</option></select>')}${field("Nomor bukti (opsional)", '<input name="reference" maxlength="100">')}</div>${field("Keterangan", '<textarea name="description" minlength="3" maxlength="500" required></textarea>')}`;
}

export function storeExpensesPage(s, store) {
  const branch = s.stores.find((x) => x.id === store && x.locationType === "store");
  if (!branch || !s.access?.sell || !(s.cashierExpenseVersion >= 128) || s.stockDemo)
    return '<p class="notice" data-feedback="error">Input pengeluaran belum tersedia di toko ini.</p>';
  const rows = (s.myStoreExpenses || []).filter((x) => x.store_id === store);
  const petty = s.pettyCashVersion >= 130;
  const balance = s.pettyBalances?.[store] || 0;
  const selected = (petty && selectedTabs.get(tabScope(s, store))) || "expenses";
  const navigation = petty
    ? `<div class="note-type-tabs" role="tablist" aria-label="Pengeluaran toko">${tabs.map(([key, label]) => `<button type="button" role="tab" id="expense-tab-${key}" data-expense-tab="${key}" aria-selected="${selected === key}" tabindex="${selected === key ? 0 : -1}" aria-controls="expense-panel-${key}">${label}</button>`).join("")}</div>`
    : "";
  const panel = (key, title, emptyHint) =>
    `id="expense-panel-${key}" data-expense-detail="${title}" data-empty-hint="${emptyHint}" ${petty ? `role="tabpanel" aria-labelledby="expense-tab-${key}"` : ""} ${selected !== key ? "hidden" : ""}`;
  const list = rows.length
    ? workflowList(
        rows.map((r) => {
          const stage = r.voided ? "cancelled" : "done";
          return {
            title: r.description,
            detail: [r.date, r.category].filter(Boolean).join(" · "),
            progress: stage,
            badge: `<strong>${money(r.amount)}</strong>${progressBadge(stage, r.voided ? "Dibatalkan" : "Tercatat")}`,
            action: progressButton(stage, "store-expense-detail", r.id, r.description),
          };
        }),
      )
    : '<p class="empty">Belum ada pengeluaran yang Anda catat di cabang ini.</p>';
  return `<div class="supply-workspace">${navigation}
    <section class="panel receipt-list-panel" ${panel("expenses", "Detail pengeluaran", "Pilih Catat untuk menambahkan biaya toko.")}>
      <header class="note-heading"><h2>Pengeluaran saya</h2></header>${list}
      <footer class="page-action-row">
      <form id="store-expense-form" data-page-editor="Catat pengeluaran"><p class="muted">${e(branch.name)} · ${e(s.me?.name)} · ${e(today())} WIB</p>${expenseFields("", true, petty)}
        <p class="muted" data-expense-source></p><p class="error" role="alert" data-expense-error></p>
        <button type="submit" class="primary" ${petty && balance <= 0 ? "disabled" : ""}>Simpan</button>
      </form></footer></section>
    ${petty ? `<div ${panel("petty", "Detail pengajuan petty cash", "Pilih Ajukan pengisian dana untuk meminta tambahan saldo.")}>${pettyPanel(s, store)}</div>` : ""}</div>`;
}

export function bindStoreExpenses(s, store, ctx) {
  const form = document.querySelector("#store-expense-form");
  if (!form) return;
  const petty = s.pettyCashVersion >= 130;
  if (petty) {
    bindPetty(s, store, ctx);
    const buttons = [...document.querySelectorAll("[data-expense-tab]")];
    for (const [index, tab] of buttons.entries()) {
      tab.onclick = () => {
        selectedTabs.set(tabScope(s, store), tab.dataset.expenseTab);
        for (const button of buttons) {
          const active = button === tab;
          button.setAttribute("aria-selected", String(active));
          button.tabIndex = active ? 0 : -1;
          document.getElementById(button.getAttribute("aria-controls")).hidden = !active;
        }
      };
      tab.onkeydown = (event) => {
        const next = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[
          event.key
        ];
        if (next == null) return;
        event.preventDefault();
        buttons[next].focus();
        buttons[next].click();
      };
    }
  }
  for (const button of document.querySelectorAll("[data-store-expense-detail]")) {
    button.onclick = () => {
      const row = s.myStoreExpenses.find(
        (r) => r.store_id === store && r.id === button.dataset.storeExpenseDetail,
      );
      if (!row) return;
      sessionDialog(
        ctx,
        "Detail pengeluaran",
        recordFacts([
          ["Keterangan", row.description],
          ["Nominal", money(row.amount)],
          ["Tanggal", row.date],
          ["Kategori", row.category],
          ["Pembayaran", row.payment],
          ["Nomor bukti", row.reference],
          ["Status", row.voided ? "Dibatalkan" : "Tercatat"],
        ]),
      );
    };
  }
  const payment = form.elements.namedItem("payment"),
    submit = form.querySelector('[type="submit"]'),
    error = form.querySelector("[data-expense-error]"),
    shift = activeShift(s, store),
    requestId = id();
  const describe = () => {
    form.querySelector("[data-expense-source]").textContent = petty
      ? "Pengeluaran dibayar dari petty cash toko. Jika saldo kurang, ajukan pengisian ke Back Office."
      : payment.value === "Tunai"
        ? shift
          ? "Dibayar dari laci shift Anda. Nominal mengurangi kas shift dan kas tunai toko."
          : "Dibayar dari kas tunai toko. Pengeluaran ini dicatat di luar shift kasir."
        : "Dibayar dari dana nontunai toko.";
  };
  payment.onchange = describe;
  describe();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (submit.disabled) return;
    error.textContent = "";
    const p = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    try {
      if (
        await ctx.mutate(
          "cashier_expense_save",
          {
            ...p,
            id: requestId,
            storeId: store,
            amount: Number(p.amount),
            ...(petty
              ? { funding: "petty" }
              : { shiftId: p.payment === "Tunai" ? shift?.id || null : null }),
          },
          { throwOnError: true },
        )
      ) {
        form.dataset.dirty = "false";
        ctx.render();
        ctx.toast("Pengeluaran toko tersimpan.", "success");
      }
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
}
