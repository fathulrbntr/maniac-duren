import { companyName } from "./cash-flow.mjs";
import { escape as e, id, money } from "../sistem/core.mjs";
import {
  recordTable,
  sessionDialog,
  workflowList,
} from "../sistem/supply-session-ui.mjs";

import { recordFacts } from "../ui/workflow-ui.mjs";
import { progressButton, progressBadge } from "../ui/progress-ui.mjs";

const status = { pending: "Menunggu", paid: "Dicairkan", rejected: "Ditolak" };
const stages = { pending: "pending", paid: "done", rejected: "cancelled" };
const date = (value) =>
  new Date(value).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" });
export function pettyPanel(s, store, office = false, pending = null) {
  const rows = (s.pettyRequests || []).filter(
    (r) =>
      (office || r.store_id === store) &&
      (!pending ||
        (r.status === "pending" && (!pending.store || r.store_id === pending.store))),
  );
  const branch = (key) => s.stores.find((b) => b.id === key)?.name || "—";
  const hasPending = rows.some((r) => r.status === "pending");
  if (!office) {
    const list = rows.length
      ? workflowList(
          rows.map((r) => {
            const stage = stages[r.status] || "pending";
            return {
              title: r.reason,
              detail: date(r.requested_at),
              progress: stage,
              badge: `<strong>${money(r.amount)}</strong>${progressBadge(stage, status[r.status] || r.status)}`,
              action: progressButton(stage, "store-petty-detail", r.id, r.reason),
            };
          }),
        )
      : '<p class="empty">Belum ada pengajuan.</p>';
    return `<section class="panel receipt-list-panel"><header class="header-row"><div><small>Saldo petty cash</small><h2>${money(s.pettyBalances?.[store] || 0)}</h2></div>${hasPending ? '<span class="pill">Menunggu Back Office</span>' : ""}</header>
      <h3>Riwayat pengajuan</h3>${list}${hasPending ? "" : '<footer class="page-action-row"><button type="button" data-petty-action="petty_request" title="Ajukan pengisian dana">Ajukan</button></footer>'}</section>`;
  }
  const header = `<div class="supply-stats petty-balances"><div class="stat"><small>Saldo ${companyName}</small><strong>${s.retailBalance == null ? "—" : money(s.retailBalance)}</strong></div><div class="stat"><small>Pengajuan menunggu</small><strong>${rows.filter((r) => r.status === "pending").length}</strong></div></div>
       <section class="panel"><div class="header-row"><h2>Petty cash per toko</h2></div><div class="table-wrap petty-stores"><table><thead><tr><th>Toko</th><th class="numeric">Saldo petty cash</th></tr></thead><tbody>${Object.entries(
         s.pettyBalances || {},
       )
         .map(
           ([k, v]) =>
             `<tr><td>${e(branch(k))}</td><td class="numeric">${money(v)}</td></tr>`,
         )
         .join("")}</tbody></table></div></section>`;
  const requests = rows.length
    ? recordTable(
        ["Tanggal", "Toko", "Keperluan", "Jumlah", "Status"],
        rows.map((r) => {
          const progress = stages[r.status];
          return {
            progress,
            cells: [
              e(date(r.requested_at)),
              e(branch(r.store_id)),
              e(r.reason),
              money(r.amount),
              `${progressBadge(progress, status[r.status])}${r.reference ? `<small>${e(r.reference)}</small>` : ""}${r.status === "pending" ? `<div class="toolbar"><button data-petty-action="petty_pay" data-request="${e(r.id)}" title="Buka formulir pencairan">Buka</button><button data-petty-action="petty_reject" data-request="${e(r.id)}">Tolak</button></div>` : ""}`,
            ],
          };
        }),
      )
    : '<p class="empty">Belum ada pengajuan.</p>';
  return `${header}<section class="panel" data-preview-table="Pengajuan petty cash"><h3>Pengajuan petty cash</h3>${requests}</section><footer class="page-action-row"><button data-pt-expense title="Catat biaya operasional">Catat</button></footer>`;
}

export function bindPetty(s, store, ctx) {
  for (const button of document.querySelectorAll("[data-store-petty-detail]")) {
    button.onclick = () => {
      const row = s.pettyRequests.find(
        (r) => r.store_id === store && r.id === button.dataset.storePettyDetail,
      );
      if (!row) return;
      sessionDialog(
        ctx,
        "Detail pengajuan petty cash",
        recordFacts([
          ["Keperluan", row.reason],
          ["Jumlah", money(row.amount)],
          ["Tanggal", date(row.requested_at)],
          ["Status", status[row.status] || row.status],
          ["Referensi", row.reference],
        ]),
      );
    };
  }
  for (const button of document.querySelectorAll("[data-petty-action]")) {
    button.onclick = () => {
      const action = button.dataset.pettyAction;
      const request = s.pettyRequests?.find((r) => r.id === button.dataset.request);
      const creating = action === "petty_request";
      if (!creating && !request) return;
      const title = creating
        ? "Ajukan pengisian petty cash"
        : action === "petty_pay"
          ? `Catat pencairan dari ${companyName}`
          : "Tolak pengajuan";
      const d = ctx.modal(
        title,
        (creating
          ? '<label class="field">Jumlah pengajuan (Rp.)<input name="amount" type="number" inputmode="numeric" min="1" max="1000000000000000" step="1" required></label>'
          : `<p>${e(s.stores.find((b) => b.id === request.store_id)?.name)} · ${money(request.amount)}</p>`) +
          `<label class="field">${creating ? "Keperluan / rincian biaya" : action === "petty_pay" ? "Referensi pencairan dana" : "Alasan penolakan"}<textarea name="note" minlength="3" maxlength="300" required></textarea></label><p role="alert" class="error" data-petty-error></p>`,
        creating ? "Ajukan" : action === "petty_pay" ? "Simpan" : "Tolak",
      );
      const form = d.querySelector("form"),
        operation = id();
      form.onsubmit = async (event) => {
        event.preventDefault();
        const submit = form.querySelector('[type="submit"]');
        if (submit.disabled) return;
        submit.disabled = true;
        try {
          const fd = new FormData(form);
          const p = {
            id: operation,
            storeId: request?.store_id || store,
            note: fd.get("note"),
            ...(creating
              ? { amount: Number(fd.get("amount")) }
              : { requestId: request.id }),
          };
          if (await ctx.mutate(action, p, { throwOnError: true })) {
            d.close();
            ctx.render();
          }
        } catch (error) {
          form.querySelector("[data-petty-error]").textContent = error.message;
        } finally {
          submit.disabled = false;
        }
      };
    };
  }
}
