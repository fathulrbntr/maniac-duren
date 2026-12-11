import { periodField, bindDateRange } from "../ui/date-filter-ui.mjs";
import { quickPeriods, filterDateRange } from "../sistem/filter-dates.mjs";
import { filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { escape as e, money, num, today, receiptCode } from "../sistem/core.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";
import {
  transactions,
  cashierTransactions,
  stockReport,
  expenseReport,
  label,
} from "../laporan/reports.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";

export function historyRows(s, store, workspace) {
  const a = s.access || {};
  const central = workspace === "backoffice" && a.backoffice;
  const scope = (id) =>
    !!id && (s.stores || []).some((x) => x.id === id) && (central || id === store);
  const rows = [];
  const add = (r) => {
    if (scope(r.storeId) && r.date) rows.push(r);
  };
  const sales = a.reports
    ? transactions(s)
    : a.sell && store
      ? cashierTransactions(s, store)
      : [];
  for (const t of sales)
    add({
      type: "Transaksi",
      title: "Penjualan POS",
      date: t.date,
      time: t.order?.paid_at || t.createdAt || "",
      storeId: t.storeId,
      ref: t.id,
      receipt: "#" + receiptCode(t.id),
      sub: t.payment || "Pembayaran tidak tercatat",
      amount: Number(t.total),
      value: money(t.total),
      tone: "success",
      details: t.lines.map((l) => [l.name, num(l.qty) + " " + (l.unit || "")]),
    });
  if (a.reports || a.sell) {
    const seen = new Set();
    for (const t of [...(s.orders || []), ...(s.sales || [])]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (
        !(t.voided || t.status === "cancelled") ||
        !(a.reports || (s.me?.id && t.cashierId === s.me.id))
      )
        continue;
      const meta = t.void_meta;
      const time =
        t.voidedAt ||
        t.cancelled_at ||
        (s.events || []).find((event) => event.id === meta?.eventId)?.created_at ||
        "";
      add({
        type: "Transaksi",
        title: "Pembatalan transaksi",
        date: meta?.date || (time ? time.slice(0, 10) : t.business_date || t.date),
        time,
        storeId: t.store_id || t.storeId,
        ref: t.id,
        receipt: "#" + receiptCode(t.id),
        sub: meta?.reason || t.voidReason || "Dibatalkan",
        value: "",
        tone: "danger",
        details: [
          ["Diajukan oleh", meta?.requestedName],
          ["Disetujui oleh", meta?.approvedName],
          ["Diselesaikan oleh", meta?.byName],
          [
            "Pengembalian stok",
            meta
              ? meta.returnStock
                ? "Barang layak jual dikembalikan"
                : "Tidak dikembalikan"
              : null,
          ],
        ].filter(([, value]) => value != null && value !== ""),
      });
      for (const correction of meta?.stockCorrections || [])
        add({
          type: "Transaksi",
          title: "Koreksi stok void",
          date: correction.date,
          time:
            (s.events || []).find((event) => event.id === correction.eventId)
              ?.created_at || "",
          storeId: t.store_id || t.storeId,
          ref: correction.eventId,
          receipt: "#" + receiptCode(t.id),
          sub: correction.reason,
          value: "",
          tone: correction.returnStock ? "success" : "danger",
          details: [
            ["Dikoreksi oleh", correction.byName],
            ["Sebelum", correction.previousReturnStock ? "Kembali ke stok" : "Waste"],
            ["Sesudah", correction.returnStock ? "Kembali ke stok" : "Waste"],
            ["Pembayaran", "Refund tidak diulang"],
          ],
        });
    }
  }
  if (a.trace || a.viewStock || a.stock || a.receive || a.produce || a.waste) {
    const events = new Map((s.events || []).map((x) => [x.id, x]));
    for (const j of stockReport(s, {
      from: "0000-01-01",
      to: "9999-12-31",
      store: central ? "" : store,
    }).details) {
      const event = events.get(j.event_id);
      const qty = Number(j.qty);
      add({
        type: "Stok",
        title: j.label,
        date: j.date,
        time: event?.created_at || j.created_at || "",
        storeId: j.store_id,
        ref: j.event_id || j.lot_id,
        sub: j.product,
        value: (qty > 0 ? "+" : "") + num(qty) + " " + j.unit,
        tone: qty > 0 ? "success" : qty < 0 ? "danger" : "",
        details: [
          ["Batch", j.lot_id],
          ["Dokumen stok awal", j.openingStockId],
          ["Supplier", j.supplier],
          ["Butir", j.pieces],
          ["Barcode", j.barcode || event?.payload?.barcode],
        ].filter((x) => x[1] != null),
      });
    }
  }
  if (a.finance)
    for (const x of expenseReport(s, {
      from: "0000-01-01",
      to: "9999-12-31",
      store: central ? "" : store,
    }).rows) {
      if (x.kind !== "expense") continue;
      add({
        type: "Keuangan",
        title: x.category || "Pengeluaran",
        date: x.date,
        time: x.created_at || "",
        storeId: x.storeId,
        ref: x.id,
        sub: x.description || x.reference || "",
        amount: x.amount == null ? null : -Math.abs(Number(x.amount)),
        value: x.amount == null ? "—" : money(-Math.abs(Number(x.amount))),
        tone: "danger",
        details: [],
      });
    }
  const day = (time) =>
    time
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Jakarta",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(time))
      : "";
  const dated = (r, time, date) => {
    if (time && Number.isFinite(Date.parse(time)))
      add({ ...r, time, date: date || day(time) });
  };
  if (a.sell || a.reports || a.finance)
    for (const sh of s.cashierShifts || []) {
      if (!(a.reports || a.finance || sh.cashierId === s.me?.id)) continue;
      const base = {
        type: "Kasir",
        storeId: sh.storeId,
        ref: sh.id,
        sub: sh.cashierName || "Kasir",
        tone: "",
        details: [],
      };
      dated({ ...base, title: "Buka kasir", value: money(sh.openingCash) }, sh.openedAt);
      dated(
        {
          ...base,
          title: "Tutup kasir",
          sub: sh.closedName || base.sub,
          value: money(sh.closingCash),
        },
        sh.closedAt,
      );
    }
  if (a.finance || a.sell)
    for (const r of s.pettyRequests || []) {
      const base = {
        type: "Keuangan",
        storeId: r.store_id,
        ref: r.id,
        sub: r.reason || "",
        value: money(r.amount),
        tone: "",
        details: [["Status", r.status]],
      };
      dated({ ...base, title: "Pengajuan petty cash" }, r.requested_at);
    }
  for (const r of s.attendance || []) {
    if (!(central || r.employee_id === s.me?.id)) continue;
    const base = {
      type: "Karyawan",
      storeId: r.store_id,
      ref: r.id || r.employee_id,
      sub:
        (s.employees || []).find((x) => x.id === r.employee_id)?.name ||
        (r.employee_id === s.me?.id ? s.me.name : r.employee_id),
      value: "",
      tone: "",
      details: [],
    };
    dated({ ...base, title: "Check-in" }, r.clock_in, r.work_date);
    dated({ ...base, title: "Check-out terakhir" }, r.clock_out, r.work_date);
  }
  return rows.sort(
    (a, b) =>
      b.date.localeCompare(a.date) || String(b.time).localeCompare(String(a.time)),
  );
}
let filters = { type: "Semua", period: "all", from: "", to: "", store: "", query: "" };
let scopeKey = "";
export function historyPage(s, store, workspace) {
  const key = [s.me?.id, workspace, store].join(":");
  if (key !== scopeKey) {
    scopeKey = key;
    filters = { type: "Semua", period: "all", from: "", to: "", store: "", query: "" };
  }
  const locations = (s.stores || []).filter(
    (x) => (workspace === "backoffice" && s.access?.backoffice) || x.id === store,
  );
  return `<style>
.activity-history{display:grid;gap:14px;min-width:0}
.activity-history>header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0}
.activity-history>header h2{font-size:clamp(18px,4vw,23px);margin:0;letter-spacing:-.025em}
.activity-history #history-export{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:8px 13px;border-radius:999px;white-space:nowrap}
.activity-history .history-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:190px;text-align:center;padding:24px;opacity:.75}
.activity-history .history-empty small{font-size:12px}
.activity-history .history-day h3{font-size:13px;opacity:.7;margin:12px 0 8px}
.activity-history .history-row{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px 8px;border-radius:12px}
.activity-history .history-copy{flex:1;min-width:0}
.activity-history .history-copy small{display:block;overflow-wrap:anywhere}
.activity-history .history-row strong{flex-shrink:0;font-size:13px}
.activity-history #history-more[hidden]{display:none}
</style><section class="activity-history panel"><header><h2>Riwayat aktivitas</h2><button type="button" id="history-export" aria-label="Unduh laporan"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg><span>Unduh</span></button></header><div class="list-view-toolbar"><div class="history-tabs segmented-control" role="group" aria-label="Jenis riwayat">${["Semua", "Transaksi", ...(s.access?.finance || s.access?.sell ? ["Keuangan"] : []), "Stok", "Kasir", "Karyawan"].map((t) => `<button type="button" data-history-type="${t}" aria-pressed="${filters.type === t}">${t}</button>`).join("")}</div></div><div class="list-filter-bar"><input id="history-query" type="search" aria-label="Cari riwayat" placeholder="Cari riwayat…" value="${e(filters.query)}"><details class="history-filter page-filter"><summary class="filter-trigger">${filterControlContent()}</summary><div class="history-fields filter-fields">${periodField(filters.period, { all: { value: "all", label: "Semua tanggal" } })}<label class="filter-field"><span>Dari</span><input id="history-from" type="date" value="${e(filters.from)}"></label><label class="filter-field"><span>Sampai</span><input id="history-to" type="date" value="${e(filters.to)}"></label><label class="filter-field" ${locations.length < 2 ? "hidden" : ""}><span>Cabang</span><select id="history-store"><option value="">Semua cabang yang dapat diakses</option>${locations.map((x) => `<option value="${e(x.id)}" ${filters.store === x.id ? "selected" : ""}>${e(x.name)}</option>`).join("")}</select></label></div></details></div><div id="history-list"></div><button type="button" id="history-more">Lainnya</button></section>`;
}
export function bindHistory(s, store, workspace, ctx) {
  const root = document.querySelector(".activity-history");
  if (!root) return;
  let rows = historyRows(s, store, workspace);
  let limit = 50,
    visible = [];
  const get = (id) => root.querySelector("#history-" + id);
  bindLiveData(root, s, (fresh) => {
    s = fresh;
    rows = historyRows(s, store, workspace);
    draw();
  });
  function draw() {
    const q = filters.query.toLowerCase();
    visible = rows.filter(
      (r) =>
        (filters.type === "Semua" || r.type === filters.type) &&
        (!filters.from || r.date >= filters.from) &&
        (!filters.to || r.date <= filters.to) &&
        (!filters.store || r.storeId === filters.store) &&
        (!q ||
          [
            r.title,
            r.sub,
            r.ref,
            r.receipt,
            label(s, "stores", r.storeId),
            ...r.details.flat(),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
    const groups = new Map();
    visible.slice(0, limit).forEach((r, i) => {
      if (!groups.has(r.date)) groups.set(r.date, []);
      groups.get(r.date).push([r, i]);
    });
    get("list").innerHTML =
      [...groups]
        .map(
          ([date, items]) =>
            `<section class="history-day"><h3>${date === today() ? "Hari ini · " : ""}${e(date)}</h3>${items.map(([r, i]) => `<button type="button" class="history-row" data-history-index="${i}" data-record-id="${e(JSON.stringify([r.type, r.ref, r.date, r.time, r.title]))}"><span class="history-icon">${uiIcon(r.type === "Stok" ? "box" : "receipt")}</span><span class="history-copy"><b>${e(r.title)}</b><small>${e(label(s, "stores", r.storeId))} · ${e(r.sub)}</small></span><strong data-tone="${r.tone}">${e(r.value)}</strong></button>`).join("")}</section>`,
        )
        .join("") ||
      '<div class="history-empty"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2"/></svg><b>Belum ada aktivitas</b><small>Riwayat yang tersedia akan muncul di sini.</small></div>';
    get("more").hidden = visible.length <= limit;
  }
  root.querySelectorAll("[data-history-type]").forEach(
    (b) =>
      (b.onclick = () => {
        filters.type = b.dataset.historyType;
        root
          .querySelectorAll("[data-history-type]")
          .forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        limit = 50;
        draw();
      }),
  );
  const preset = root.querySelector("[data-range-preset]");
  bindDateRange(preset, get("from"), get("to"), () => {
    filters.period = preset.value;
    filters.from = get("from").value;
    filters.to = get("to").value;
    limit = 50;
    draw();
  });
  for (const k of ["from", "to", "store", "query"])
    get(k).addEventListener(k === "query" ? "input" : "change", () => {
      filters[k] = get(k).value;
      limit = 50;
      draw();
    });
  get("more").onclick = () => {
    limit += 50;
    draw();
  };
  get("list").onclick = (ev) => {
    const b = ev.target.closest("[data-history-index]");
    if (!b) return;
    const r = visible[Number(b.dataset.historyIndex)];
    if (!r) return;
    const d = ctx.modal(
      e(r.title),
      `<div class="history-detail"><strong class="record-value">${e(r.value)}</strong>${recordFacts(
        [
          ["Tanggal", r.date],
          ["Waktu", r.time],
          ["Cabang", label(s, "stores", r.storeId)],
          [r.receipt ? "Kode struk" : "Referensi", r.receipt || r.ref],
          ["Keterangan", r.sub],
          ...r.details,
        ],
      )}</div>`,
      "Tutup",
    );
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      d.close();
    };
  };
  get("export").onclick = () => {
    const now = new Date();
    const months = Array.from({ length: 3 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      return [
        d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"),
        d.toLocaleDateString("id-ID", { month: "long", year: "numeric" }),
      ];
    });
    const d = ctx.modal(
      "Unduh laporan",
      `<style>.statement-fields{display:flex!important;flex-direction:column;gap:16px;min-width:0}.statement-fields label{min-width:0}.statement-fields select,.statement-fields input[type=date]{width:100%;min-width:0}.statement-period{border:0;margin:0;padding:0;min-width:0}.statement-period legend{margin-bottom:8px}.statement-period label{display:flex!important;flex-direction:row!important;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-bottom:1px solid #8882;min-height:48px;overflow-wrap:normal;word-break:normal}.statement-period label span{flex:1;min-width:0}.statement-period input[type=radio]{appearance:auto!important;width:20px!important;height:20px!important;min-width:20px!important;min-height:20px!important;flex:0 0 20px!important;margin:0!important;padding:0!important;accent-color:#79c8ae}.statement-period label:last-child{border-bottom:0}.statement-period-list{border-radius:16px;background:color-mix(in srgb,currentColor 5%,transparent)}#statement-custom:not([hidden]){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}#statement-custom[hidden],#statement-error:empty{display:none!important}.statement-fields .muted{font-size:12px;margin:0}</style><div class="statement-fields"><label>Jenis laporan<select id="statement-type">${["Semua", "Transaksi", ...(s.access?.finance || s.access?.sell ? ["Keuangan"] : []), "Stok", "Kasir", "Karyawan"].map((t) => `<option ${t === filters.type ? "selected" : ""}>${t}</option>`).join("")}</select></label><label>Cabang<select id="statement-store">${get("store").innerHTML}</select></label><fieldset class="statement-period"><legend>Pilih periode</legend><div class="statement-period-list">${[...months, ...Object.entries(quickPeriods), ["custom", "Pilih tanggal"]].map(([v, l], i) => `<label><span>${e(l)}</span><input type="radio" name="statement-month" value="${v}" ${i === 0 ? "checked" : ""}></label>`).join("")}</div></fieldset><div id="statement-custom" hidden><label>Dari<input type="date" id="statement-from"></label><label>Sampai<input type="date" id="statement-to"></label></div><p class="muted">Maks. 3 tahun · Simpan PDF melalui dialog cetak.</p><p id="statement-error" role="alert"></p></div>`,
      "Unduh",
    );
    const el = (id) => d.querySelector("#statement-" + id);
    const singleLocation = get("store").options.length <= 2;
    el("store").closest("label").hidden = singleLocation;
    el("store").value = singleLocation ? get("store").options[1]?.value || "" : filters.store;
    el("store").options[0].textContent = "Semua cabang";
    d.querySelectorAll('[name="statement-month"]').forEach(
      (x) =>
        (x.onchange = () => {
          el("custom").hidden = x.value !== "custom";
        }),
    );
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      const month = d.querySelector('[name="statement-month"]:checked').value;
      let from = el("from").value,
        to = el("to").value;
      if (Object.hasOwn(quickPeriods, month)) {
        ({ from, to } = filterDateRange(month, today()));
      } else if (month !== "custom") {
        const [y, m] = month.split("-").map(Number);
        from = month + "-01";
        to = month + "-" + new Date(y, m, 0).getDate();
      }
      const max = new Date(from + "T00:00:00Z");
      max.setUTCFullYear(max.getUTCFullYear() + 3);
      if (!from || !to || from > to || new Date(to + "T00:00:00Z") >= max) {
        el("error").textContent = "Pilih rentang tanggal yang valid, maksimal 3 tahun.";
        return;
      }
      const type = el("type").value,
        location = el("store").value;
      const selected = rows.filter(
        (r) =>
          (type === "Semua" || r.type === type) &&
          (!location || r.storeId === location) &&
          r.date >= from &&
          r.date <= to,
      );
      const w = window.open("", "_blank");
      if (!w) {
        el("error").textContent = "Izinkan pop-up untuk membuka laporan.";
        return;
      }
      const incoming = selected.reduce((a, r) => a + (r.amount > 0 ? r.amount : 0), 0),
        outgoing = selected.reduce((a, r) => a + (r.amount < 0 ? -r.amount : 0), 0);
      w.document.write(
        `<!doctype html><html lang="id"><meta charset="utf-8"><title>Riwayat Maniac Duren ${e(from)} - ${e(to)}</title><style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#222}h1{color:#426b29;margin:0}header{border-bottom:2px solid #426b29;padding-bottom:12px}.summary{display:flex;gap:8px;margin:16px 0}.summary div{flex:1;background:#f1f4ef;padding:12px;border-radius:8px}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}th,td{text-align:left;padding:9px 5px;border-bottom:1px solid #ddd;overflow-wrap:anywhere}tr{break-inside:avoid}th{background:#eef2eb}td:last-child,th:last-child{text-align:right}footer{margin-top:20px;color:#426b29;border-top:2px solid;padding-top:10px}@media print{button{display:none}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style><body><header><h1>MANIAC DUREN</h1>PT. Altara Rasa Nusantara · E-Statement</header><h2>Riwayat ${e(type)}</h2><p>Periode: ${e(from)} – ${e(to)} · ${e(location ? label(s, "stores", location) : "Semua lokasi yang dapat diakses")}</p><div class="summary"><div>Aktivitas<br><b>${selected.length}</b></div>${type !== "Stok" ? `<div>Penjualan tercatat<br><b>${e(money(incoming))}</b></div>${s.access?.finance ? `<div>Pengeluaran tercatat<br><b>${e(money(outgoing))}</b></div>` : ""}` : ""}</div><table><thead><tr><th>Tanggal / waktu</th><th>Aktivitas / keterangan</th><th>Cabang</th><th>Referensi</th><th>Nilai</th></tr></thead><tbody>${selected.map((r) => `<tr><td>${e(r.date)}<br>${e(r.time)}</td><td>${e(r.title)}<br>${e(r.sub)}</td><td>${e(label(s, "stores", r.storeId))}</td><td>${e(r.receipt || r.ref || "")}</td><td>${e(r.value)}</td></tr>`).join("") || '<tr><td colspan="5">Tidak ada aktivitas.</td></tr>'}</tbody></table><footer>MANIAC DUREN · maniacduren.com<br>Ringkasan berdasarkan aktivitas yang tersedia, bukan rekonsiliasi saldo kas.</footer><button onclick="window.print()">Cetak / Simpan PDF</button></body></html>`,
      );
      w.document.close();
      w.focus();
      w.print();
      d.close();
    };
  };
  draw();
}
