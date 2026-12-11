import { barcodeField } from "../ui/barcode-field.mjs";
import { filterControlContent } from "../ui/workflow-ui.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import {
  bindBarcodeInput,
  normalizeBarcode,
  readyBarcodeInput,
} from "../perangkat/barcode-scanner.mjs";
import { productLabel, findProduct } from "./branch-dispatch-ui.mjs";
import { escape as e, num, id } from "../sistem/core.mjs";
import { quantity, scalar } from "../kitchen/production.mjs";
import {
  field,
  options,
  recordTable,
  shipmentHeading,
  shipmentBarcodes,
  workflowList,
  pageActions,
  noteSegments,
  noteFigures,
} from "../sistem/supply-session-ui.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { outboundInventory, shipmentProgress } from "../sistem/warehouse-workflow.mjs";
import { outboundPage } from "./outbound-ui.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";
import { transferStatus } from "../sistem/warehouse-flow.mjs";

const statuses = {
  packing: "Dalam penyiapan",
  ready: "Menunggu persetujuan",
  approved: "Siap dikirim",
  cancelled: "Dibatalkan",
};
const statusLabel = (n) =>
  transferStatus[n.transferStatus] || statuses[n.status] || "Terkirim";
const unitOf = (r) => (r.unit === "kg_butir" ? "kg" : r.unit);
const btn = (key, label) =>
  `<button type="button" data-note-action="${key}" class="${key === "approve" || key === "ship" ? "primary" : key === "cancel" ? "danger" : ""}">${label}</button>`;

function branchNoteList(notes, archivedShipments = []) {
  const rows = notes.map((n) => {
    const progress = shipmentProgress(n.status, {
      transferStatus: n.transferStatus,
      hasPacking: n.items?.length || n.lines?.length,
    });
    return {
      progress,
      title: n.origin.name + " → " + n.destination.name,
      detail: [n.number, n.deliveryNo].filter(Boolean).join(" · "),
      badge: progressBadge(progress, statusLabel(n)),
      action: progressButton(progress, "branch-note", n.id, `nota transfer ${n.number}`),
    };
  });
  for (const t of archivedShipments)
    rows.push({
      progress: "cancelled",
      title: [t.origin?.name, t.destination?.name].filter(Boolean).join(" → "),
      detail: t.deliveryNo || t.invoiceNo,
      badge: progressBadge("cancelled", "Dibatalkan"),
      action: progressButton(
        "cancelled",
        "transfer",
        t.id,
        `kiriman ${t.deliveryNo || t.invoiceNo || ""}`,
      ),
    });
  return workflowList(rows);
}

function transferOverview(s, store, query, selected, expanded = false) {
  const priority = store ? ["approved", "packing"] : ["ready"];
  const notes = (s.branchNotes || []).filter((n) => !store || n.sourceId === store);
  const matches = (n) =>
    !query ||
    [n.number, n.deliveryNo, n.origin.name, n.destination.name, n.carrier]
      .join(" ")
      .toLowerCase()
      .includes(query);
  const stage = (n) => shipmentProgress(n.status, { transferStatus: n.transferStatus });
  const cancelled = notes.filter((n) => stage(n) === "cancelled");
  const active = notes
    .filter((n) => stage(n) !== "cancelled" && matches(n))
    .sort(
      (a, b) => Number(priority.includes(b.status)) - Number(priority.includes(a.status)),
    );
  // Newly opened notes (no scans yet) are still outstanding for the branch.
  const visible = active.filter(
    (n) =>
      selected === "all" ||
      (selected === "active" ? stage(n) !== "done" : stage(n) === "done"),
  );
  const count = (status) =>
    num(active.filter((n) => (n.transferStatus || n.status) === status).length) + " nota";
  const summary = noteFigures(
    "branch",
    `<span><strong>${num(visible.length)} nota</strong>
    <small>${{ all: "Total nota transfer", active: "Belum selesai", done: "Sudah diterima" }[selected]}</small></span>`,
    `
    <div class="note-totals">
      <div><span>${store ? "Perlu disiapkan" : "Menunggu persetujuan"}</span><strong>${count(store ? "packing" : "ready")}</strong></div>
      <div><span>${store ? "Siap dikirim" : "Dalam perjalanan"}</span><strong>${count(store ? "approved" : "in_transit")}</strong></div>
    </div>`,
    expanded,
  );
  const list = `<section class="panel note-list-panel"><h3>Daftar nota</h3>${branchNoteList(visible)}</section>`;
  // Older shipments can predate the branch-note workflow.
  const represented = new Set(
    cancelled.flatMap((n) => [n.id, n.transferId, n.deliveryNo]).filter(Boolean),
  );
  const wholesaleIds = new Set(
    (s.outboundOrders || []).filter((o) => o.kind === "wholesale").map((o) => o.id),
  );
  const archivedShipments = (s.transfers || []).filter(
    (t) =>
      t.status === "cancelled" &&
      (!store || t.sourceId === store) &&
      !wholesaleIds.has(t.id) &&
      !represented.has(t.id) &&
      !represented.has(t.deliveryNo),
  );
  const archive =
    cancelled.length || archivedShipments.length
      ? branchNoteList(cancelled, archivedShipments)
      : '<p class="empty">Belum ada nota transfer yang dibatalkan.</p>';
  return { summary, list, archive };
}

const selectedTabs = new Map();
const tabKey = (s, store, space) =>
  JSON.stringify([s.me?.userId || s.me?.id, s.dataEpoch, space, store]);
export function branchNotesWorkspace(s, store, space, canSend, deliveryFilter) {
  const office = space === "backoffice";
  const wholesale = selectedTabs.get(tabKey(s, store, space))?.kind === "wholesale";
  const overview = transferOverview(s, office ? null : store, "", "all");
  const create = (type, attr) =>
    `<button type="button" class="primary" data-create-kind="${type}" ${attr} ${wholesale === (type === "wholesale") ? "" : "hidden"}><span aria-hidden="true">+</span> Buat nota</button>`;
  const filter = `<details class="page-filter note-filter" name="branch-options" data-document-for="notes"><summary class="filter-trigger">${filterControlContent()}</summary>
        <form class="panel filter-fields" role="search" aria-label="Cari nota transfer" data-branch-filter>
          ${field("Cari nota", '<input type="search" data-branch-search placeholder="Nomor nota, cabang, atau pengirim">')}
          <div class="field"><span>Status transfer</span>${noteSegments(
            "branch-stage",
            "Status transfer",
            [
              ["all", "Semua"],
              ["active", "Aktif"],
              ["done", "Selesai"],
            ],
            "all",
          )}</div>
          <div class="filter-actions"><button type="button" data-branch-reset>Reset filter</button><button type="submit" class="primary">Terapkan</button></div>
        </form>
      </details>`;
  const primary = office
    ? canSend
      ? create("transfer", "data-transfer-new") +
        create("wholesale", 'data-outbound-new="wholesale"')
      : ""
    : '<button type="button" data-transfer-check>Periksa transaksi</button>';
  return `<section class="supply-workspace note-office" data-branch-workspace>
    <header class="note-heading">
      <div class="note-type-tabs" role="group" aria-label="Jenis nota">
        <button type="button" data-note-tab="transfer" aria-pressed="${!wholesale}" aria-controls="transfer-notes">Transfer stok</button>
        <button type="button" data-note-tab="wholesale" aria-pressed="${wholesale}" aria-controls="wholesale-notes">Wholesale</button>
      </div>
      ${pageActions(primary, '<button type="button" data-supply-refresh>Perbarui</button>', "Tindakan nota lainnya")}
    </header>
    <div id="transfer-notes" class="outgoing-notes" data-note-pane="transfer" ${wholesale ? "hidden" : ""}>
      <section class="note-summary transfer-summary" aria-label="Ringkasan transfer">
        <div class="note-toolbar document-toolbar">
          <div class="note-document-tabs segmented-control" role="group" aria-label="Daftar dokumen">
            ${[
              ["notes", "Daftar nota"],
              ["delivery", "Surat jalan"],
              ["cancelled", "Dibatalkan"],
            ]
              .map(
                ([key, label]) =>
                  `<button type="button" data-note-section-tab="${key}" aria-pressed="${key === "notes"}">${label}</button>`,
              )
              .join("")}
          </div>
          ${filter}${deliveryFilter}
        </div>
        <div class="outgoing-notes" data-branch-summary data-document-for="notes">${overview.summary}</div>
      </section>
      <div class="outgoing-notes" data-branch-list data-note-section="notes">${overview.list}</div>
      <section class="panel note-list-panel" data-note-section="cancelled" hidden><h3>Nota transfer dibatalkan</h3><div data-branch-archive>${overview.archive}</div></section>
      <section class="panel note-list-panel" data-note-section="delivery" hidden><h3>Surat jalan transfer</h3><div data-transfer-list></div></section>
    </div>
    <div id="wholesale-notes" data-note-pane="wholesale" ${wholesale ? "" : "hidden"}>${outboundPage(s, store, space, "wholesale", false)}</div>
  </section>`;
}

function bindNoteWorkspace(root, s, store, ctx, openNote) {
  const key = tabKey(s, store, ctx.workspace);
  const pageTitle = root.closest("main")?.querySelector(".workspace-title h1");
  let { kind, section } = selectedTabs.get(key) || { kind: "transfer", section: "notes" };
  const documentTabs = root.querySelector(".note-document-tabs");
  const select = () => {
    selectedTabs.set(key, { kind, section });
    if (pageTitle)
      pageTitle.textContent = kind === "transfer" ? "Nota transfer" : "Nota wholesale";
    for (const button of root.querySelectorAll("[data-note-tab]"))
      button.setAttribute("aria-pressed", String(button.dataset.noteTab === kind));
    for (const button of root.querySelectorAll("[data-note-section-tab]"))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.noteSectionTab === section),
      );
    for (const pane of root.querySelectorAll("[data-note-pane]")) {
      pane.hidden = pane.dataset.notePane !== kind;
      if (!pane.hidden) {
        const toolbar = pane.querySelector(".document-toolbar");
        if (documentTabs.parentElement !== toolbar) toolbar.prepend(documentTabs);
      }
    }
    for (const panel of root.querySelectorAll("[data-note-section], [data-document-for]"))
      panel.hidden = (panel.dataset.noteSection || panel.dataset.documentFor) !== section;
    for (const btn of root.querySelectorAll("[data-create-kind]"))
      btn.hidden = btn.dataset.createKind !== kind;
    root.querySelector(".note-tools").open = false;
  };
  select();
  for (const button of root.querySelectorAll("[data-note-tab], [data-note-section-tab]"))
    button.onclick = () => {
      kind = button.dataset.noteTab || kind;
      section = button.dataset.noteSectionTab || section;
      select();
    };
  const form = root.querySelector("[data-branch-filter]");
  const trigger = form.closest("details").querySelector("summary");
  const search = form.querySelector("[data-branch-search]");
  const list = root.querySelector("[data-branch-list]");
  let selected = "all",
    query = "";
  const draw = (current) => {
    const overview = transferOverview(
      current,
      ctx.workspace === "backoffice" ? null : store,
      query,
      selected,
      root.querySelector("[data-branch-summary] details")?.open,
    );
    root.querySelector("[data-branch-summary]").innerHTML = overview.summary;
    list.innerHTML = overview.list;
    root.querySelector("[data-branch-archive]").innerHTML = overview.archive;
    trigger.innerHTML = filterControlContent(
      Number(Boolean(query)) + Number(selected !== "all"),
    );
  };
  const apply = () => {
    selected = form.elements["branch-stage"].value;
    query = search.value.trim().toLowerCase();
    draw(ctx.getState());
  };
  search.oninput = apply;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    apply();
    form.closest("details").open = false;
    trigger.focus();
  };
  form.querySelector("[data-branch-reset]").onclick = () => {
    form.reset();
    apply();
  };
  for (const input of form.elements["branch-stage"]) input.onchange = apply;
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-branch-note]");
    if (button) openNote(button);
  });
  bindLiveData(root, s, draw);
}
function noteDialog(ctx, title, body, submit) {
  const d = ctx.modal(e(title), body, submit);
  d.classList.add("supply-modal", "branch-dispatch");
  return d;
}
// Keep the same operation on an uncertain response. The normal mutation route reconciles retries.
function bindSubmit(d, ctx, task) {
  let working = false;
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (working) return;
    working = true;
    const error = d.querySelector("#form-error");
    error.textContent = "";
    try {
      const result = await task(ev);
      if (!result) return;
      await ctx.mutate(result.action, result.payload, { throwOnError: true });
      d.close();
      ctx.render();
      ctx.toast(result.message);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      working = false;
    }
  };
}
export function openBranchEstimate(s, ctx) {
  const stores = s.stores.filter((l) => l.locationType === "store");
  const senders = (s.people || s.employees || []).filter(
    (p) => p.id && p.name && p.active !== false,
  );
  const products = s.products.filter(
    (p) => p.itemType !== "recipe" && (p.stockUnit === "kg_butir" || scalar(p)),
  );
  const request = id();
  const d = noteDialog(
    ctx,
    "Buat nota transfer",
    `<div class="form-grid">
    ${field("Toko asal", `<select name="fromStoreId" required><option value="">Pilih toko asal</option>${options(stores)}</select>`)}
    ${field("Toko tujuan", '<select name="toStoreId" required disabled><option value="">Pilih toko tujuan</option></select>')}
    ${field("Pengirim", `<select name="senderId" required><option value="">Pilih karyawan</option>${options(senders)}</select>`)}
    </div>
    <div data-lines></div><button type="button" data-add-line>+ Tambah produk</button>
    ${field("Catatan", '<textarea name="note" maxlength="500" rows="2"></textarea>')}`,
    "Simpan",
  );
  const form = d.querySelector("form"),
    origin = form.elements.fromStoreId,
    target = form.elements.toStoreId;
  const rows = new Set();
  let stock = outboundInventory(s, "");
  function describe(r) {
    const p = findProduct(products, r.product.value);
    const fruit = p?.stockUnit === "kg_butir";
    r.label.textContent = p
      ? fruit
        ? "Estimasi berat (kg)"
        : "Jumlah diminta (" + p.stockUnit + ")"
      : "Jumlah diminta";
    r.qty.step = p && ["pcs", "porsi"].includes(p.stockUnit) ? "1" : "any";
    r.qty.min = r.qty.step === "1" ? "1" : "0.000001";
    const available = p
      ? stock.batches
          .filter((b) => b.productId === p.id)
          .reduce((n, b) => n + (fruit ? b.available.grams / 1000 : b.available.qty), 0)
      : 0;
    r.stock.textContent =
      p && origin.value
        ? `Stok tersedia ${num(available)} ${fruit ? "kg" : p.stockUnit}`
        : "";
  }
  function toggleRemove() {
    for (const button of form.querySelectorAll("[data-remove]"))
      button.hidden = rows.size < 2;
  }
  function addRow() {
    const el = document.createElement("section");
    el.className = "form-grid";
    el.dataset.transferLine = "";
    el.innerHTML = `${field("Produk", `<input data-product required autocomplete="off" placeholder="Ketik nama atau SKU">`)}
    <label class="field"><span data-label>Jumlah diminta</span><input data-qty type="number" min="0.000001" step="any" required></label>
    <button type="button" data-remove>Hapus</button><small class="muted" data-stock></small>`;
    form.querySelector("[data-lines]").append(el);
    const r = {
      product: el.querySelector("[data-product]"),
      qty: el.querySelector("[data-qty]"),
      label: el.querySelector("[data-label]"),
      stock: el.querySelector("[data-stock]"),
    };
    bindProductFilter(r.product, () => products, productLabel);
    rows.add(r);
    toggleRemove();
    r.product.oninput = () => describe(r);
    r.product.onchange = () => {
      const p = findProduct(products, r.product.value);
      if (p) r.product.value = productLabel(p);
      describe(r);
    };
    el.querySelector("[data-remove]").onclick = () => {
      el.remove();
      rows.delete(r);
      toggleRemove();
    };
    return r;
  }
  origin.onchange = () => {
    target.innerHTML =
      '<option value="">Pilih toko tujuan</option>' +
      options(stores.filter((l) => l.id !== origin.value));
    target.disabled = !origin.value;
    stock = outboundInventory(ctx.getState(), origin.value);
    rows.forEach(describe);
  };
  form.querySelector("[data-add-line]").onclick = () => addRow().product.focus();
  addRow();
  bindSubmit(d, ctx, async () => {
    const lines = [...rows].map((r) => {
      const p = findProduct(products, r.product.value);
      if (!p) throw Error("Pilih barang dari daftar SKU.");
      return { productId: p.id, qty: quantity(r.qty.value, p.stockUnit) };
    });
    if (new Set(lines.map((l) => l.productId)).size !== lines.length)
      throw Error("Setiap SKU cukup diisi satu kali.");
    if (!(await confirmAction("Terbitkan nota agar toko asal mulai menyiapkan barang?")))
      return;
    return {
      action: "branch_note_create",
      payload: {
        id: request,
        storeId: origin.value,
        toStoreId: target.value,
        senderEmployeeId: form.elements.senderId.value,
        note: form.elements.note.value.trim(),
        lines,
      },
      message: "Nota transfer diterbitkan untuk toko asal.",
    };
  });
  return d;
}
function viewRows(n) {
  return n.requested.map((r) => {
    const lines = n.lines.filter((l) => l.productId === r.productId);
    const fruit = r.unit === "kg_butir",
      actual = lines.reduce((v, l) => v + (fruit ? l.kg : l.qty), 0);
    const delta = Number((actual - r.qty).toFixed(6)),
      unit = e(unitOf(r));
    const prepared = n.status !== "packing" || n.lines.length > 0;
    return [
      e(r.name),
      `${num(r.qty)} ${unit}`,
      `${prepared ? num(actual) + " " + unit : "—"}${fruit && prepared ? `<small>${num(lines.reduce((v, l) => v + l.pieces, 0))} butir</small>` : ""}`,
      prepared ? (delta > 0 ? "+" : "") + num(delta) + " " + unit : "—",
    ];
  });
}
function noteHeading(n) {
  const stage = shipmentProgress(n.status, {
    transferStatus: n.transferStatus,
    hasPacking: n.items?.length || n.lines?.length,
  });
  return shipmentHeading("Rute kiriman", progressBadge(stage, statusLabel(n)), [
    ["Dari", n.origin.name], ["Ke", n.destination.name], ["Pengirim", n.carrier],
    ["Surat jalan", n.deliveryNo], ["Catatan", n.note],
  ]);
}
function openPacking(s, n, ctx) {
  const stock = outboundInventory(s, n.sourceId, n.id),
    codes = new Map(n.items.map((i) => [i.barcode, i]));
  const fruitRequested = new Set(
    n.requested.filter((r) => r.unit === "kg_butir").map((r) => r.productId),
  );
  const d = noteDialog(
    ctx,
    n.number,
    noteHeading(n) +
      (fruitRequested.size
        ? `<section class="record-section incoming-inspection"><div class="record-section-title"><h3>Penyiapan barcode</h3><strong data-packed-count></strong></div><div class="supply-scan">${barcodeField('<input data-scan autocomplete="off" aria-label="Scan barcode buah" placeholder="Scan barcode buah">')}<button type="button" data-add-code>Scan</button></div><p data-scan-result role="status"></p></section>`
        : "") +
      '<section class="record-section"><h3>Rincian barang</h3>' + recordTable(
        ["Barang", "Permintaan", "Aktual"],
        n.requested.map((r) => [
          e(r.name),
          `${num(r.qty)} ${e(unitOf(r))}`,
          r.unit === "kg_butir"
            ? `<b data-total="${e(r.productId)}"></b>`
            : `<input data-quantity="${e(r.productId)}" type="number" min="0" step="${["pcs", "porsi"].includes(r.unit) ? "1" : "any"}" aria-label="Jumlah aktual ${e(r.name)}" value="${n.lines.filter((l) => l.productId === r.productId).reduce((v, l) => v + l.qty, 0) || ""}">`,
        ]),
      ) +
      "</section>" + (fruitRequested.size
        ? shipmentBarcodes(codes.size, '<div data-codes class="supply-scan-list"></div>')
        : "") + '<p role="status" data-pack-status></p>',
    "Ajukan ke Back Office",
  );
  const form = d.querySelector("form"),
    scan = form.querySelector("[data-scan]");
  for (const input of form.querySelectorAll("[data-quantity]")) {
    const r = n.requested.find((line) => line.productId === input.dataset.quantity);
    const available = stock.batches
      .filter((b) => b.productId === r.productId && b.unit === r.unit)
      .reduce((sum, b) => sum + b.available.qty, 0);
    input.max = String(Number(available.toFixed(6)));
    const info = document.createElement("small");
    info.textContent = "Stok tersedia " + num(available) + " " + r.unit;
    input.after(info);
  }
  d.classList.add("shipment-detail");
  const footer = form.querySelector(".modal-actions");
  if (d.hasAttribute("data-record-detail")) footer.querySelector(".close")?.remove();
  footer.insertAdjacentHTML("beforeend", '<button type="button" data-pack-check>Periksa transaksi</button>');
  const check = footer.querySelector("[data-pack-check]");
  footer.prepend(check);
  const status = form.querySelector("[data-pack-status]");
  const initial = ctx.retryStatus().pending;
  let revision = n.revision;
  let draftId;
  if (initial) {
    status.textContent = "Ada transaksi tertunda di perangkat ini.";
    const saved = initial.payload;
    if (
      ["branch_note_pack", "branch_note_draft"].includes(initial.action) &&
      saved.noteId === n.id &&
      saved.revision === revision &&
      saved.dataEpoch === s.dataEpoch &&
      Array.isArray(saved.barcodes) &&
      saved.barcodes.every((code) =>
        fruitRequested.has(stock.fruitByBarcode.get(code)?.productId),
      ) &&
      Array.isArray(saved.quantities) &&
      saved.quantities.every((q) =>
        n.requested.some((r) => r.productId === q.productId && r.unit !== "kg_butir"),
      )
    ) {
      codes.clear();
      for (const code of saved.barcodes) codes.set(code, stock.fruitByBarcode.get(code));
      for (const input of form.querySelectorAll("[data-quantity]"))
        input.value =
          saved.quantities.find((q) => q.productId === input.dataset.quantity)?.qty ?? "";
      if (initial.action === "branch_note_draft") draftId = initial.id;
      status.textContent =
        "Data tertunda dipulihkan dari perangkat. Periksa sebelum melanjutkan.";
    }
  }
  const draft = document.createElement("button");
  draft.type = "submit";
  draft.textContent = "Simpan";
  draft.dataset.draft = "true";
  form
    .querySelector(".modal-actions")
    .insertBefore(draft, form.querySelector('.modal-actions [type="submit"]'));
  function updateCodes() {
    for (const total of form.querySelectorAll("[data-total]")) {
      const items = [...codes.values()].filter(
        (i) => i.productId === total.dataset.total,
      );
      total.textContent = `${items.length} butir · ${num(items.reduce((v, i) => v + i.grams, 0) / 1000)} kg`;
    }
    const list = form.querySelector("[data-codes]");
    if (list) {
      form.querySelector("[data-barcode-count]").textContent = num(codes.size);
      form.querySelector("[data-packed-count]").textContent = num(codes.size) + " butir";
      list.innerHTML = [...codes.values()]
        .reverse()
        .map(
          (i) =>
            `<div><code>${e(i.barcode)}</code><span>${num(i.grams / 1000)} kg</span><button type="button" data-remove-code="${e(i.barcode)}">Hapus</button></div>`,
        )
        .join("") || '<p class="empty">Belum ada barcode.</p>';
    }
  }
  if (scan) {
    const feedback = form.querySelector("[data-scan-result]");
    const add = bindBarcodeInput(scan, {
      onScan(raw, settings) {
        const code = normalizeBarcode(raw, settings);
        if (codes.has(code)) throw Error("Barcode sudah disiapkan.");
        const item = stock.fruitByBarcode.get(code);
        if (!item) throw Error("Barcode tidak tersedia di toko asal.");
        if (!fruitRequested.has(item.productId))
          throw Error("SKU buah ini tidak diminta di nota.");
        codes.set(code, item);
        d.dataset.dirty = "true";
        scan.value = "";
        feedback.className = "positive";
        feedback.textContent = `Tercatat · ${code} · ${num(item.grams / 1000)} kg`;
        updateCodes();
      },
      onError(message) {
        feedback.className = "error";
        feedback.textContent = message;
      },
    });
    form.querySelector("[data-add-code]").onclick = add;
    form.querySelector("[data-codes]").onclick = (ev) => {
      const b = ev.target.closest("[data-remove-code]");
      if (!b) return;
      codes.delete(b.dataset.removeCode);
      d.dataset.dirty = "true";
      updateCodes();
    };
    readyBarcodeInput(scan);
  }
  updateCodes();
  const syncRevision = () => {
    const state = ctx.getState();
    const current = state.branchNotes?.find((x) => x.id === n.id);
    if (!current || state.dataEpoch !== s.dataEpoch)
      throw Error("Data nota berubah. Periksa ulang nota di cabang asal.");
    if (current.status !== "packing") {
      for (const el of form.querySelectorAll(
        'input,button[type="submit"],[data-add-code],[data-remove-code]',
      ))
        el.disabled = true;
      throw Error(
        n.number +
          " · " +
          statusLabel(current) +
          ". Tersimpan di server " +
          current.items.length +
          " barcode. Jangan ajukan ulang.",
      );
    }
    if (current.revision === revision) return;
    if (
      current.revision === revision + 1 &&
      draftId &&
      state.supplyEvents?.some(
        (event) => event.id === draftId && event.action === "branch_note_draft",
      )
    ) {
      revision = current.revision;
      draftId = null;
      return;
    }
    throw Error(
      "Nota di server telah berubah. Bandingkan hasil scan sebelum membuka ulang nota.",
    );
  };
  check.onclick = async () => {
    if (check.disabled) return;
    check.disabled = true;
    status.textContent = "Memeriksa transaksi…";
    const error = form.querySelector("#form-error");
    error.textContent = "";
    try {
      const message = await ctx.recoverPendingOperation({ packingNoteId: n.id });
      if (!d.open) return;
      syncRevision();
      status.textContent = message || "Periksa kembali status transaksi.";
    } catch (err) {
      status.textContent = err.message;
    } finally {
      check.disabled = false;
    }
  };
  bindSubmit(d, ctx, async (ev) => {
    if (check.disabled) return;
    syncRevision();
    if (ctx.retryStatus().pending) {
      status.textContent =
        "Periksa pengiriman sebelumnya untuk melanjutkan. Hasil scan tetap di sini.";
      check.scrollIntoView({ block: "center" });
      check.focus();
      throw Error(
        "Tekan Periksa transaksi untuk mengonfirmasi pengiriman sebelumnya. Hasil scan tetap di sini.",
      );
    }
    if (scan?.value.trim())
      throw Error("Tambahkan atau kosongkan barcode yang masih ada di kolom scan.");
    const quantities = [...form.querySelectorAll("[data-quantity]")]
      .filter((input) => Number(input.value) !== 0)
      .map((input) => {
        const r = n.requested.find((x) => x.productId === input.dataset.quantity);
        return { productId: r.productId, qty: quantity(input.value, r.unit) };
      });
    const draftOnly = ev.submitter === draft;
    if (!draftOnly) {
      if (!codes.size && !quantities.length)
        throw Error("Siapkan setidaknya satu barang.");
      if (
        !(await confirmAction("Ajukan jumlah aktual ini ke Back Office untuk disetujui?"))
      )
        return;
    }
    const request = id();
    if (draftOnly) draftId = request;
    return {
      action: draftOnly ? "branch_note_draft" : "branch_note_pack",
      payload: {
        id: request,
        noteId: n.id,
        revision,
        barcodes: [...codes.keys()],
        quantities,
      },
      message: draftOnly
        ? "Progres penyiapan tersimpan."
        : "Penyiapan diajukan ke Back Office.",
    };
  });
  return d;
}
function openReview(n, ctx, office) {
  const actions = [];
  if (office && ["packing", "ready", "approved"].includes(n.status))
    actions.push(btn("cancel", "Batalkan nota"));
  if (n.deliveryNo && n.status !== "cancelled" && n.transferStatus !== "cancelled")
    actions.push(btn("print", "Cetak surat jalan"));
  if (office && n.status === "ready")
    actions.push(
      btn("return", "Kembalikan ke toko"),
      btn("approve", "Setujui dan terbitkan surat jalan"),
    );
  if (!office && n.status === "approved")
    actions.push(btn("ship", "Konfirmasi barang dikirim"));
  const d = noteDialog(
    ctx,
    n.number,
    `${noteHeading(n)}
    <section class="record-section transfer-comparison"><h3>Rincian barang</h3>${recordTable(
      ["Produk", "Diminta", "Aktual", "Selisih"],
      viewRows(n).map(([product, requested, actual, delta]) => [
        product,
        requested,
        actual,
        delta === "—"
          ? delta
          : `<b class="${/^0(?:[,.]0+)?\s/.test(delta) ? "clean-match" : "clean-difference"}">${delta}</b>`,
      ]),
    )}</section>
    ${n.items?.length ? shipmentBarcodes(n.items.length, recordTable(["Barcode", "Berat"], n.items.map((i) => [
      `<code>${e(i.barcode)}</code>`, `${num(i.grams / 1000)} kg`,
    ]))) : ""}`,
    "Tutup",
  );
  const form = d.querySelector("form");
  d.classList.add("shipment-detail");
  const footer = form.querySelector(".modal-actions");
  footer.innerHTML = actions.join("");
  footer.hidden = !actions.length;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    d.close();
  };
  let busy = false;
  const prompts = {
    approve: "Setujui jumlah aktual dan terbitkan surat jalan?",
    return: "Kembalikan nota ke toko asal untuk memperbaiki penyiapan?",
    ship: "Barang sudah berangkat? Stok aktual akan berpindah ke dalam perjalanan.",
    cancel: "Batalkan nota dan lepaskan stok yang disiapkan?",
  };
  form.querySelectorAll("[data-note-action]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (busy) return;
        const action = b.dataset.noteAction;
        if (action === "print")
          return ctx.printOutbound(
            {
              ...n,
              createdAt: n.issuedAt,
              status: n.transferStatus || n.status,
              invoiceNo: null,
            },
            "delivery",
          );
        busy = true;
        try {
          if (!(await confirmAction(prompts[action]))) return;
          await ctx.mutate(
            "branch_note_" + action,
            { id: id(), noteId: n.id, revision: n.revision },
            { throwOnError: true },
          );
          d.close();
          ctx.render();
          ctx.toast(
            {
              approve: "Surat jalan diterbitkan.",
              return: "Nota dikembalikan ke toko asal.",
              ship: "Kiriman dalam perjalanan.",
              cancel: "Nota transfer dibatalkan.",
            }[action],
          );
        } catch (err) {
          form.querySelector("#form-error").textContent = err.message;
        } finally {
          busy = false;
        }
      }),
  );
  return d;
}
export function bindBranchNotes(s, store, ctx) {
  const check = document.querySelector("[data-transfer-check]");
  if (check)
    check.onclick = async () => {
      if (check.disabled) return;
      check.disabled = true;
      try {
        const message = await ctx.recoverPendingOperation();
        if (message) ctx.toast(message);
      } finally {
        check.disabled = false;
      }
    };
  const office = ctx.workspace === "backoffice" && s.access?.backoffice;
  const openNote = (b) => {
    const fresh = ctx.getState(),
      n = fresh.branchNotes?.find((x) => x.id === b.dataset.branchNote);
    if (
      !n ||
      fresh.stockDemo ||
      (!office &&
        (ctx.workspace !== "store" || n.sourceId !== store || !fresh.access.stock))
    )
      return;
    if (!office && n.status === "packing") openPacking(fresh, n, ctx);
    else openReview(n, ctx, office);
  };
  const root = document.querySelector("[data-branch-workspace]");
  if (root) bindNoteWorkspace(root, s, store, ctx, openNote);
  else
    for (const b of document.querySelectorAll("[data-branch-note]"))
      b.onclick = () => openNote(b);
}
