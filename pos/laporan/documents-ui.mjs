import { uploadField, listFilter } from "../ui/workflow-ui.mjs";
import { recordReadGuard } from "../ui/record-preview.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import { escape as e, id, today, money, num, receiptCode } from "../sistem/core.mjs";
import { transactions, label } from "./reports.mjs";
import { printWindow, letterheadHTML } from "./report-export.mjs";
import { activeShift } from "../cashier/cashier-shifts.mjs";
import { storedCashRounding } from "../cashier/cash-rounding.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
export const documentKinds = {
  PO: "Purchase Order",
  PUR: "Pembelian Barang",
  INV: "Invoice",
  DO: "Delivery Order / Surat Jalan",
};
const statusNames = {
  draft: "Draft",
  issued: "Terbit",
  cancelled: "Dibatalkan",
};
const field = (title, html) =>
  `<label class="field"><span>${title}</span>${html}</label>`;
const opts = (rows, value = "") =>
  rows
    .map(
      (x) =>
        `<option value="${e(x.id)}" ${x.id === value ? "selected" : ""}>${e(x.name)}</option>`,
    )
    .join("");
let kind = "",
  status = "",
  query = "",
  outlet = "",
  page = 0;
const can = (s, k) => !s.access || (k === "DO" ? s.access.stock : s.access.finance);
export function documentsPage(s, store = "") {
  const archive = s.pettyCashVersion >= 130 && !s.stockDemo;
  const introduction = archive
    ? `<div class="intro"><div><h2>Arsip dokumen</h2><p>Dokumen yang dibuat melalui Admin Dokumen sebelum alur nota supplier digunakan.</p></div><div class="doc-toolbar">${s.me?.role === "owner" ? '<button id="letterhead">Kop surat</button>' : ""}<button id="documents-refresh">Perbarui</button></div></div>`
    : `${s.warehouseVersion && !s.stockDemo ? '<p class="notice">Distribusi stok memakai <button type="button" data-view="transfers">Pengiriman & Tagihan</button>. Nota masuk durian dibuat di <button type="button" data-view="supplierNotes">Nota Supplier</button>. Dokumen di bawah untuk administrasi dan cetak referensi.</p>' : ""}<div class="intro"><div><h2>Admin Dokumen</h2><p class="muted">PO → pembelian · transaksi POS → invoice / surat jalan · transfer → surat jalan.</p></div><div class="doc-toolbar">${s.me?.role === "owner" ? `<button id="letterhead" ${s.reportsAdminVersion >= 71 ? "" : "disabled"}>Kop surat</button>` : ""}<button id="documents-refresh">Perbarui</button>${s.stockDemo && (!s.access || (s.access.finance && s.access.stock && s.access.sell)) ? `<button type="button" id="documents-examples" ${s.stockDemo.documentExamples?.[store || s.stores[0]?.id] || !activeShift(s, store || s.stores[0]?.id) ? "disabled" : ""}>Buat contoh dokumen</button>` : ""}</div></div>${s.reportsAdminVersion >= 71 ? "" : '<p class="notice">Jalankan database/reports-admin-071.sql untuk mengaktifkan penyimpanan dokumen.</p>'}${s.stockDemo ? '<p class="notice">Latihan dokumen: simpan draft, terbitkan, cetak/PDF, dan batalkan. Semua hasil diberi label DEMO. Pembelian dan transfer hanya mengubah stok demo di tab ini.</p>' + (!activeShift(s, store || s.stores[0]?.id) ? '<p class="notice">Untuk membuat contoh dokumen, <button type="button" data-view="orders">buka kasir demo</button> di outlet aktif terlebih dahulu.</p>' : "") : ""}<div class="doc-toolbar">${Object.entries(
        documentKinds,
      )
        .filter(
          ([k]) => can(s, k) && !(s.warehouseVersion && !s.stockDemo && k === "PUR"),
        )
        .map(
          ([k, v]) =>
            `<button class="primary" data-new-document="${k}" ${s.reportsAdminVersion >= 71 ? "" : "disabled"}>+ ${v}</button>`,
        )
        .join("")}</div>`;
  return `${introduction}<section class="panel" style="margin-top:18px">${listFilter(field("Cari nomor / referensi", '<input id="doc-search" type="search" placeholder="Nomor surat atau ID transaksi…">'), `${field(
    "Jenis",
    `<select id="doc-kind"><option value="">Semua jenis</option>${Object.entries(
      documentKinds,
    )
      .filter(([k]) => can(s, k))
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select>`,
  )}${field(
    "Status",
    `<select id="doc-status"><option value="">Semua status</option>${Object.entries(
      statusNames,
    )
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select>`,
  )}${field("Toko", `<select id="doc-store"><option value="">Semua toko yang dapat diakses</option>${opts(s.stores)}</select>`)}`)}<div id="documents-list"></div></section>`;
}
function documentReference(d, label, fallback = d.source_id || "—") {
  if (label && label !== d.source_id) return label;
  if (d.source_id && ["order", "sale"].includes(d.source_type))
    return "#" + receiptCode(d.source_id);
  return label || fallback;
}
export function documentPrint(d) {
  const b = d.body || {},
    h = d.header || {},
    delivery = d.kind === "DO",
    lines = b.lines || [];
  // Delivery snapshots intentionally contain quantities without prices.
  const subtotal = delivery
      ? 0
      : lines.reduce((n, l) => n + Number(l.total ?? Number(l.qty) * Number(l.price)), 0),
    total = Number(d.total || 0),
    rounding = storedCashRounding(b),
    discount = delivery
      ? 0
      : Math.max(
          0,
          sumProducts([[subtotal], [Number(b.shipping || 0)], [rounding], [-total]]),
        );
  return (
    (d.demo ? '<p class="badge"><b>DEMO · BUKAN DOKUMEN RESMI</b></p>' : "") +
    letterheadHTML(h) +
    (d.sourceCancelled
      ? '<p class="badge">TRANSAKSI SUMBER DIBATALKAN — dokumen ini adalah arsip.</p>'
      : "") +
    `<div class="meta"><div><h2>${e(documentKinds[d.kind])}</h2><p><b>${e(d.number || "DRAFT · BELUM TERBIT")}</b><br>Tanggal: ${e(d.document_date)}<br>Status: ${e(statusNames[d.status])}</p></div><div><h3>Kepada</h3><p><b>${e(b.party || "—")}</b><br>${e(b.address || "")}</p></div></div><p>Referensi: ${e(documentReference(d, b.sourceLabel || b.reference))}${b.reference && b.sourceLabel ? "<br>Nota supplier: " + e(b.reference) : ""}${b.dueDate ? "<br>Jatuh tempo: " + e(b.dueDate) : ""}</p><table><thead><tr><th>No.</th><th>Barang</th><th>Jumlah</th><th>Satuan</th><th>Butir</th>${delivery ? "" : "<th>Harga</th><th>Jumlah (Rp)</th>"}</tr></thead><tbody>${lines.map((l, i) => `<tr><td>${i + 1}</td><td>${e(l.name || l.productId || "—")}</td><td>${num(l.qty)}</td><td>${e(l.unit)}</td><td>${l.pieces ? num(l.pieces) : "—"}</td>${delivery ? "" : `<td>${money(l.price || 0)}</td><td>${money(l.total ?? Number(l.qty) * Number(l.price))}</td>`}</tr>`).join("")}</tbody></table>${delivery ? "" : `<div class="totals"><p>Subtotal: ${money(subtotal)}${b.shipping ? "<br>Ongkir: " + money(b.shipping) : ""}${discount ? "<br>Diskon: " + money(discount) : ""}${rounding ? "<br>Pembulatan: " + money(rounding) : ""}</p><h3>Total: ${money(total)}</h3>${d.kind === "INV" ? `<p>Lunas · ${e(b.payment || "POS")}</p>` : ""}</div>`}<p>${e(b.note || "")}</p>${d.cancel_reason ? `<p>Dibatalkan: ${e(d.cancel_reason)}</p>` : ""}<div class="signature"><div>Dibuat oleh<span></span>${e(h.signer || h.name || "")}</div><div>${delivery ? "Diterima oleh" : "Disetujui / diterima"}<span></span>Nama & tanda tangan</div></div><footer>${e(h.footer || "")}<br>${e(d.number || "DRAFT")}</footer>`
  );
}

function previewDraft(d, s) {
  const b = d.body;
  if (["order", "sale"].includes(d.source_type)) {
    const tx = transactions(s).find(
      (x) => x.id === d.source_id && x.kind === d.source_type,
    );
    if (tx) {
      b.lines = tx.lines.map((l) => ({ ...l, total: l.total }));
      b.payment = tx.payment;
      b.cash_rounding = tx.rounding;
      b.cash_rounding_rule = tx.order?.cash_rounding_rule || null;
      d.total = tx.total;
    }
  } else if (["receipt", "unit_receipt", "movement"].includes(d.source_type)) {
    const x = (
      d.source_type === "receipt"
        ? s.lots
        : d.source_type === "unit_receipt"
          ? s.unitLots
          : s.movements
    ).find((x) => x.id === d.source_id);
    if (x) {
      const p = s.products.find((p) => p.id === x.productId),
        qty = Number(x.receivedKg ?? x.receivedQty ?? x.kg),
        total = x.totalCost ?? (x.unitCost == null ? 0 : qty * x.unitCost);
      b.lines = [
        {
          name: p?.name,
          productId: x.productId,
          qty,
          unit: x.unit || "kg",
          pieces: x.receivedPieces ?? x.pieces,
          price: total / qty,
          total,
        },
      ];
      d.total = total;
      b.party =
        b.party ||
        label(
          s,
          d.kind === "DO" ? "stores" : "suppliers",
          d.kind === "DO" ? x.toStoreId : x.supplierId,
        );
    }
  } else {
    b.lines = (b.lines || []).map((l) => {
      const lot = [...s.lots, ...s.unitLots].find((x) => x.id === l.lotId),
        p = s.products.find((p) => p.id === (l.productId || lot?.productId));
      return {
        ...l,
        name: p?.name || "Pilih barang",
        unit: p?.stockUnit === "kg_butir" ? "kg" : p?.stockUnit,
        total: Number(l.qty) * Number(l.price || 0),
      };
    });
    d.total = b.lines.reduce((a, l) => a + l.total, 0) + Number(b.shipping || 0);
    b.party =
      b.party ||
      label(
        s,
        d.source_type === "transfer" ? "stores" : "suppliers",
        d.source_type === "transfer" ? b.toStoreId : b.supplierId,
      );
  }
}

export function bindDocuments(s, store, ctx) {
  const $ = (q) => document.querySelector(q);
  $("#doc-kind").value = kind;
  $("#doc-status").value = status;
  $("#doc-search").value = query;
  $("#doc-store").value = outlet;
  const run = (fn) => async () => {
    try {
      await fn();
    } catch (err) {
      ctx.toast(err.message);
    }
  };
  const draw = () => {
    const q = query.trim().toLowerCase(),
      rows = (s.documents || []).filter(
        (d) =>
          (!kind || d.kind === kind) &&
          (!status || d.status === status) &&
          (!outlet || d.store_id === outlet) &&
          (!q ||
            [d.number, d.id, d.source_id, d.sourceLabel, d.party, d.reference]
              .join(" ")
              .toLowerCase()
              .includes(q)),
      ),
      max = Math.max(0, Math.ceil(rows.length / 30) - 1);
    page = Math.min(page, max);
    $("#documents-list").innerHTML =
      `<div class="table-wrap"><table><thead><tr><th>Nomor / tanggal</th><th>Dokumen</th><th>Toko</th><th>Status</th><th>Total</th><th>Aksi</th></tr></thead><tbody>${
        rows
          .slice(page * 30, page * 30 + 30)
          .map((d) => {
            const progress = { draft: "pending", issued: "done", cancelled: "cancelled" }[
              d.status
            ];
            return `<tr data-progress="${progress}"><td><span class="doc-number">${e(d.number || "Draft · " + d.id.slice(0, 8))}</span><small>${e(d.document_date)}</small></td><td>${e(documentKinds[d.kind])}${d.source_id ? `<small>Ref. ${e(documentReference(d, d.sourceLabel, d.source_id.slice(0, 8)))}</small>` : ""}</td><td>${e(label(s, "stores", d.store_id))}</td><td>${progressBadge(progress, statusNames[d.status])}</td><td>${d.kind === "DO" ? "—" : d.status === "draft" ? "Belum terbit" : money(d.total)}</td><td>${progressButton(progress, "open-document", d.id, d.number || "draft dokumen")}</td></tr>`;
          })
          .join("") ||
        '<tr><td colspan="6" class="empty">Belum ada dokumen yang sesuai.</td></tr>'
      }</tbody></table></div><div class="report-pages"><button id="doc-prev" ${page ? "" : "disabled"}>Sebelumnya</button><span>${rows.length} dokumen · ${page + 1}/${max + 1}</span><button id="doc-next" ${page < max ? "" : "disabled"}>Berikutnya</button></div>`;
    $("#doc-prev").onclick = () => {
      page--;
      draw();
    };
    $("#doc-next").onclick = () => {
      page++;
      draw();
    };
    document
      .querySelectorAll("[data-open-document]")
      .forEach(
        (b) =>
          (b.onclick = run(() => detail(b.dataset.openDocument, recordReadGuard(b)))),
      );
  };
  for (const key of ["kind", "status", "search", "store"])
    $("#doc-" + key).addEventListener(key === "search" ? "input" : "change", () => {
      kind = $("#doc-kind").value;
      status = $("#doc-status").value;
      query = $("#doc-search").value;
      outlet = $("#doc-store").value;
      page = 0;
      draw();
    });
  document
    .querySelectorAll("[data-new-document]")
    .forEach((b) => (b.onclick = () => editor(b.dataset.newDocument)));
  $("#documents-examples")?.addEventListener(
    "click",
    run(async () => {
      if (
        !(await confirmAction(
          "Buat contoh PO, pembelian, invoice, dan surat jalan untuk toko aktif? Ini menambah 2 unit stok demo dan menjual 1 unit di POS demo.",
        ))
      )
        return;
      if (
        await ctx.mutate("document_examples", {
          id: id(),
          storeId: store || s.stores[0]?.id,
        })
      ) {
        ctx.render();
        ctx.toast("Empat contoh dokumen siap. Buka Detail untuk melihat atau mencetak.");
      }
    }),
  );
  $("#documents-refresh").onclick = run(async () => {
    await ctx.refresh();
    ctx.render();
  });
  $("#letterhead")?.addEventListener(
    "click",
    run(() => letterheadEditor()),
  );
  async function detail(key, current = () => true) {
    const d = await ctx.rpc("pos_document_get", { document_id: key });
    if (!current()) return;
    const archive = s.pettyCashVersion >= 130 && !s.stockDemo;
    if (!archive && d.status === "draft") previewDraft(d, ctx.getState());
    const related = (ctx.getState().documents || []).filter(
      (x) =>
        x.id !== d.id &&
        (x.source_id === d.id ||
          x.id === d.source_id ||
          (d.source_id && x.source_id === d.source_id)),
    );
    const body = d.body || {},
      dialog = ctx.modal(
        documentKinds[d.kind],
        `<div class="doc-summary"><div>Nomor<b>${e(d.number || "Belum terbit")}</b></div><div>Status<b>${e(statusNames[d.status])}</b></div><div>Tanggal<b>${e(d.document_date)}</b></div></div><div class="doc-toolbar" style="margin-top:14px">${!archive && d.status === "draft" ? '<button type="button" id="doc-edit">Edit draft</button><button type="button" id="doc-issue" class="primary">Terbitkan dokumen</button>' : '<button type="button" id="doc-print">Cetak A4 / PDF</button>'}${!archive && d.kind === "PO" && d.status === "issued" ? '<button type="button" id="doc-purchase">Lanjut pembelian</button>' : ""}${!archive && d.status !== "cancelled" && !(d.status === "issued" && (d.kind === "PUR" || (d.kind === "DO" && d.source_type === "transfer"))) ? '<button type="button" class="danger" id="doc-cancel">Batalkan</button>' : ""}</div>${!archive && d.status === "draft" ? '<p class="doc-help">Nomor dibuat saat terbit. Pembelian baru menambah stok; transfer baru memindahkan stok. Invoice dan dokumen dari referensi lama tidak mencatat transaksi lagi.</p>' : ""}<div class="doc-preview">${documentPrint(d)}</div>${related.length ? `<h3>Dokumen terkait</h3><div class="doc-toolbar">${related.map((x) => `<button type="button" data-related="${e(x.id)}">${e(x.number || documentKinds[x.kind] + " · Draft")} · ${e(statusNames[x.status])}</button>`).join("")}</div>` : ""}<h3>Riwayat dokumen</h3><div class="doc-history">${(d.history || []).map((h) => `<p>${e(new Date(h.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }))} WIB · ${e({ document_save: "Draft disimpan", document_issue: "Diterbitkan", document_cancel: "Dibatalkan" }[h.action] || h.action)}<small>${e(s.employees?.find((x) => x.user_id === h.actor)?.name || h.actor)} ${e(h.note || "")}</small></p>`).join("")}</div>`,
        "Tutup",
      );
    dialog.classList.add("document-dialog");
    dialog.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      dialog.close();
    };
    dialog.querySelectorAll("[data-related]").forEach(
      (b) =>
        (b.onclick = run(async () => {
          dialog.close();
          await detail(b.dataset.related);
        })),
    );
    dialog.querySelector("#doc-edit")?.addEventListener("click", () => {
      dialog.close();
      editor(d.kind, d);
    });
    dialog.querySelector("#doc-print")?.addEventListener(
      "click",
      run(() => printWindow(d.number, documentPrint(d))),
    );
    dialog.querySelector("#doc-issue")?.addEventListener(
      "click",
      run(async () => {
        if (
          !(await confirmAction(
            d.kind === "PUR" && !["receipt", "unit_receipt"].includes(d.source_type)
              ? "Terbitkan dan masukkan pembelian ke stok?"
              : d.source_type === "transfer"
                ? "Terbitkan dan pindahkan stok ke toko tujuan?"
                : "Terbitkan dokumen? Data yang terbit tidak dapat diedit.",
          ))
        )
          return;
        if (
          await ctx.mutate("document_issue", {
            id: id(),
            documentId: d.id,
            storeId: d.store_id,
            version: d.version,
          })
        ) {
          dialog.close();
          ctx.render();
          await detail(d.id);
        }
      }),
    );
    dialog.querySelector("#doc-cancel")?.addEventListener("click", () => {
      const c = ctx.modal(
        "Alasan pembatalan",
        field(
          "Alasan",
          '<textarea name="reason" minlength="3" maxlength="500" required></textarea>',
        ),
        "Batalkan dokumen",
      );
      c.querySelector("form").onsubmit = async (ev) => {
        ev.preventDefault();
        if (
          await ctx.mutate("document_cancel", {
            id: id(),
            documentId: d.id,
            storeId: d.store_id,
            version: d.version,
            reason: c.querySelector("textarea").value,
          })
        ) {
          c.close();
          dialog.close();
          ctx.render();
        }
      };
    });
    dialog.querySelector("#doc-purchase")?.addEventListener(
      "click",
      run(async () => {
        let lines = structuredClone(body.lines || []);
        const issued = (ctx.getState().documents || []).filter(
          (x) => x.source_id === d.id && x.status === "issued" && x.kind === "PUR",
        );
        for (const ref of issued) {
          const purchase = await ctx.rpc("pos_document_get", {
            document_id: ref.id,
          });
          for (const l of lines)
            l.qty -= purchase.body.lines
              .filter((x) => x.productId === l.productId)
              .reduce((a, x) => a + Number(x.qty), 0);
        }
        lines = lines.filter((l) => l.qty > 0);
        if (!lines.length) {
          ctx.toast("PO sudah dipenuhi seluruhnya.");
          return;
        }
        dialog.close();
        editor("PUR", {
          store_id: d.store_id,
          body: {
            ...body,
            lines,
            shipping: 0,
            sourceType: "po",
            sourceId: d.id,
          },
          source_type: "po",
          source_id: d.id,
        });
      }),
    );
  }
  function editor(k, existing = {}) {
    const body = existing.body || {},
      target = existing.id || id(),
      isEdit = !!existing.id,
      initialStore = existing.store_id || store || s.stores[0]?.id;
    const sources =
      k === "PO"
        ? [["", "Pesanan pembelian baru"]]
        : k === "PUR"
          ? [
              ["", "Pembelian baru → tambah stok"],
              ["po", "Dari Purchase Order → tambah stok"],
              ["receipt", "Dokumen dari penerimaan buah yang sudah ada"],
              ["unit_receipt", "Dokumen dari penerimaan satuan yang sudah ada"],
            ]
          : k === "INV"
            ? [
                ["order", "Penjualan POS"],
                ["sale", "Penjualan buah lama"],
              ]
            : [
                ...(s.warehouseVersion && !s.stockDemo
                  ? []
                  : [["transfer", "Transfer baru → pindahkan stok"]]),
                ["movement", "Transfer buah yang sudah ada"],
                ["order", "Penjualan POS"],
                ["sale", "Penjualan buah lama"],
              ];
    const d = ctx.modal(
      (isEdit ? "Edit " : "Buat ") + documentKinds[k],
      `<div class="form-grid">${field("Toko", `<select name="storeId" ${isEdit ? "disabled" : ""}>${opts(s.stores, initialStore)}</select>`)}${field("Tanggal", `<input name="date" type="date" value="${e(existing.document_date || today())}" max="${today()}" required>`)}${field("Sumber dokumen", `<select name="sourceType">${sources.map(([key, title]) => `<option value="${key}" ${key === (body.sourceType ?? sources[0][0]) ? "selected" : ""}>${title}</option>`).join("")}</select>`)}<div id="doc-reference-field">${field("Referensi", `<select name="sourceId"></select>`)}</div>${field("Supplier", `<select name="supplierId"><option value="">Pilih supplier</option>${opts(s.suppliers, body.supplierId)}</select>`)}${field("Toko tujuan", `<select name="toStoreId"><option value="">Pilih tujuan</option>${opts(s.stores, body.toStoreId)}</select>`)}${field("Nama penerima / pelanggan", `<input name="party" maxlength="200" value="${e(body.party || "")}">`)}${field("Alamat penerima", `<textarea name="address" maxlength="500">${e(body.address || "")}</textarea>`)}${field("Nomor nota / referensi tambahan", `<input name="reference" maxlength="100" value="${e(body.reference || "")}">`)}${field("Jatuh tempo (opsional)", `<input name="dueDate" type="date" value="${e(body.dueDate || "")}">`)}</div><div id="doc-line-block"><div class="header-row"><h3>Barang</h3><button id="doc-add-line" type="button">+ Tambah barang</button></div><p class="muted" id="doc-line-note">Jumlah buah dalam kg; butir wajib diisi. Harga adalah per satuan. Ongkir satu kiriman dibagi proporsional nilai barang.</p><div class="doc-lines" id="doc-lines"></div></div><div id="doc-shipping-field">${field("Ongkir satu kiriman (Rp)", `<input name="shipping" type="number" min="0" step="any" value="${Number(body.shipping) || 0}">`)}</div><p id="doc-draft-total" class="doc-help"></p>${field("Catatan", `<textarea name="note" maxlength="1000">${e(body.note || "")}</textarea>`)}<p class="muted">Simpan sebagai draft, periksa rincian, lalu terbitkan. Draft belum mengubah stok atau penjualan.</p>`,
    );
    d.classList.add("document-dialog");
    const form = d.querySelector("form"),
      el = (name) => form.elements.namedItem(name);
    let lines = structuredClone(body.lines || []),
      lastSource = el("sourceType").value;
    function referenceRows() {
      const current = ctx.getState();
      const st = el("storeId").value,
        t = el("sourceType").value;
      if (["order", "sale"].includes(t))
        return transactions(current)
          .filter((x) => x.kind === t && x.storeId === st)
          .map((x) => ({
            id: x.id,
            name: x.date + " · #" + receiptCode(x.id) + " · " + money(x.total),
          }));
      if (t === "po")
        return (current.documents || [])
          .filter((x) => x.kind === "PO" && x.status === "issued" && x.store_id === st)
          .map((x) => ({ id: x.id, name: x.number }));
      if (t === "movement")
        return (current.movements || [])
          .filter((x) => x.storeId === st && x.kind === "Transfer")
          .map((x) => ({
            id: x.id,
            name:
              x.date +
              " · " +
              label(current, "products", x.productId) +
              " · " +
              num(x.kg) +
              " kg → " +
              label(current, "stores", x.toStoreId),
          }));
      if (["receipt", "unit_receipt"].includes(t))
        return (t === "receipt" ? current.lots : current.unitLots)
          .filter(
            (x) =>
              x.storeId === st &&
              !x.sourceLotId &&
              (t === "receipt" || x.kind === "purchase"),
          )
          .map((x) => ({
            id: x.id,
            name:
              x.date +
              " · " +
              label(current, "products", x.productId) +
              " · " +
              x.id.slice(0, 8),
          }));
      return [];
    }
    function readLines() {
      return [...d.querySelectorAll(".doc-line")].map((row) =>
        Object.fromEntries(
          [...row.querySelectorAll("[data-col]")].map((x) => [
            x.dataset.col,
            ["qty", "pieces", "price"].includes(x.dataset.col)
              ? Number(x.value)
              : x.value,
          ]),
        ),
      );
    }
    function total() {
      const value =
        readLines().reduce((a, x) => a + Number(x.qty) * Number(x.price), 0) +
        Number(el("shipping").value || 0);
      d.querySelector("#doc-draft-total").textContent =
        el("sourceType").value === "transfer"
          ? "Surat jalan tidak memuat harga barang."
          : Number.isFinite(value)
            ? "Estimasi total: " + money(value)
            : "";
    }
    function drawLines() {
      const current = ctx.getState(),
        transfer = el("sourceType").value === "transfer",
        st = el("storeId").value;
      const choices = transfer
        ? [...current.lots, ...current.unitLots]
            .filter((x) => x.storeId === st && Number(x.kg ?? x.qty) > 0)
            .map((x) => ({
              id: x.id,
              name:
                label(current, "products", x.productId) +
                " · " +
                x.date +
                " · " +
                num(x.kg ?? x.qty) +
                " " +
                (x.unit || "kg"),
              unit: x.unit || "kg",
              fruit: x.kg !== undefined,
            }))
        : current.products
            .filter((x) => ["raw", "direct"].includes(x.itemType || "direct"))
            .map((x) => ({
              id: x.id,
              name: x.name,
              unit: x.stockUnit === "kg_butir" ? "kg" : x.stockUnit,
              fruit: x.stockUnit === "kg_butir",
            }));
      d.querySelector("#doc-lines").innerHTML = lines
        .map((l, i) => {
          const selected = choices.find(
            (c) => c.id === (transfer ? l.lotId : l.productId),
          );
          return `<div class="doc-line" data-index="${i}">${field(transfer ? "Lot asal" : "Produk", `<select data-col="${transfer ? "lotId" : "productId"}" required><option value="">Pilih barang</option>${opts(choices, transfer ? l.lotId : l.productId)}</select>`)}${field("Jumlah" + (selected ? " (" + selected.unit + ")" : ""), `<input data-col="qty" type="number" min="0.000001" step="any" value="${l.qty ?? ""}" required>`)}${field("Butir", `<input data-col="pieces" type="number" min="1" step="1" value="${l.pieces || ""}" ${selected?.fruit ? "required" : "disabled"}>`)}${field("Harga / satuan", `<input data-col="price" type="number" min="0" step="any" value="${l.price || 0}" ${transfer ? "disabled" : "required"}>`)}${field("Kedaluwarsa", `<input data-col="expiry" type="date" value="${e(l.expiry || "")}" ${transfer ? "disabled" : ""}>`)}<button type="button" class="danger" data-remove="${i}" aria-label="Hapus barang">${uiIcon("close")}</button></div>`;
        })
        .join("");
      d.querySelectorAll("[data-remove]").forEach(
        (b) =>
          (b.onclick = () => {
            lines = readLines();
            lines.splice(Number(b.dataset.remove), 1);
            drawLines();
          }),
      );
      d.querySelectorAll(".doc-line select").forEach(
        (select) =>
          (select.onchange = () => {
            lines = readLines();
            drawLines();
          }),
      );
      total();
    }
    function sync() {
      const t = el("sourceType").value,
        editable = ["", "po", "transfer"].includes(t);
      d.querySelector("#doc-reference-field").hidden = ![
        "po",
        "order",
        "sale",
        "movement",
        "receipt",
        "unit_receipt",
      ].includes(t);
      el("sourceId").required = !d.querySelector("#doc-reference-field").hidden;
      const selected = el("sourceId").value || body.sourceId || "";
      el("sourceId").innerHTML =
        '<option value="">Pilih referensi</option>' + opts(referenceRows(), selected);
      for (const name of ["supplierId", "shipping"]) {
        el(name).closest(".field").hidden = !(editable && k !== "DO");
        el(name).required = name === "supplierId" && editable && k !== "DO";
      }
      el("toStoreId").closest(".field").hidden = t !== "transfer";
      el("toStoreId").required = t === "transfer";
      d.querySelector("#doc-line-block").hidden = !editable;
      d.querySelector("#doc-shipping-field").hidden = !(editable && k !== "DO");
      d.querySelector("#doc-draft-total").hidden = !editable;
      el("party").required = ["order", "sale"].includes(t);
      if (t !== lastSource) {
        lines = [];
        lastSource = t;
      }
      if (!lines.length && editable) lines = [{}];
      drawLines();
      d.querySelectorAll("#doc-lines input,#doc-lines select").forEach((x) => {
        if (!editable) {
          x.disabled = true;
          x.required = false;
        }
      });
    }
    el("sourceType").onchange = sync;
    el("storeId").onchange = () => {
      lines = [];
      sync();
    };
    el("sourceId").onchange = async () => {
      if (el("sourceType").value === "po" && el("sourceId").value) {
        try {
          const po = await ctx.rpc("pos_document_get", {
            document_id: el("sourceId").value,
          });
          el("supplierId").value = po.body.supplierId;
          lines = structuredClone(po.body.lines);
          el("shipping").value = 0;
          drawLines();
        } catch (err) {
          ctx.toast(err.message);
        }
      }
    };
    d.querySelector("#doc-add-line").onclick = () => {
      lines = readLines();
      lines.push({});
      drawLines();
    };
    form.addEventListener("input", total);
    sync();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      values.storeId = el("storeId").value;
      values.sourceId = el("sourceId").value || null;
      const newBody = {
        sourceType: values.sourceType,
        sourceId: values.sourceId,
        supplierId: values.supplierId || null,
        toStoreId: values.toStoreId || null,
        party: values.party || "",
        address: values.address || "",
        reference: values.reference || "",
        dueDate: values.dueDate || "",
        note: values.note || "",
        shipping: Number(values.shipping || 0),
        lines: readLines(),
      };
      const keys = newBody.lines.map((x) => x.productId || x.lotId).filter(Boolean);
      if (
        ["", "po", "transfer"].includes(values.sourceType) &&
        (!keys.length ||
          keys.length !== newBody.lines.length ||
          new Set(keys).size !== keys.length)
      ) {
        d.querySelector("#form-error").textContent =
          "Isi barang, dan jangan memilih produk/lot yang sama dua kali.";
        return;
      }
      if (
        await ctx.mutate("document_save", {
          id: id(),
          documentId: target,
          storeId: values.storeId,
          kind: k,
          date: values.date,
          version: isEdit ? existing.version : 0,
          body: newBody,
        })
      ) {
        d.close();
        ctx.render();
        try {
          await detail(target);
        } catch (err) {
          ctx.toast(err.message);
        }
      }
    };
  }
  async function letterheadEditor() {
    if (!s.stores.length) throw Error("Tambahkan toko terlebih dahulu.");
    let st = store || s.stores[0].id,
      h = await ctx.rpc("pos_letterhead_get", { store_id: st });
    const d = ctx.modal(
      "Kop surat · Owner",
      `${field("Toko", `<select id="head-store">${opts(s.stores, st)}</select>`)}<p>Dipakai untuk PO, invoice, pembelian dan surat jalan. Dokumen terbit tetap menyimpan kop surat lamanya.</p><div class="form-grid">${[
        ["name", "Nama perusahaan/toko"],
        ["phone", "Telepon"],
        ["email", "Email"],
        ["signer", "Nama penandatangan"],
      ]
        .map(([key, title]) =>
          field(
            title,
            `<input name="${key}" maxlength="${key === "email" ? 150 : key === "phone" ? 50 : 100}" ${key === "name" ? "required" : ""}>`,
          ),
        )
        .join(
          "",
        )}</div>${field("Alamat", '<textarea name="address" required maxlength="500"></textarea>')}${field("Catatan kaki", '<textarea name="footer" maxlength="500"></textarea>')}${field("Logo (PNG/JPEG/WebP)", uploadField("Unggah logo kop surat", 'id="head-logo" accept="image/png,image/jpeg,image/webp"'))}<img id="head-preview" class="letterhead-preview" alt="Preview logo"><button type="button" id="head-remove">Hapus logo</button>`,
    );
    let logo = "";
    const form = d.querySelector("form");
    const fill = () => {
      for (const k of ["name", "phone", "email", "signer", "address", "footer"])
        form.elements.namedItem(k).value = h[k] || "";
      logo = h.logo || "";
      d.querySelector("#head-preview").src = logo;
      d.querySelector("#head-preview").hidden = !logo;
    };
    fill();
    d.querySelector("#head-store").onchange = async (ev) => {
      try {
        st = ev.target.value;
        h = await ctx.rpc("pos_letterhead_get", { store_id: st });
        fill();
      } catch (err) {
        ctx.toast(err.message);
      }
    };
    let uploading = false;
    d.querySelector("#head-logo").onchange = async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      uploading = true;
      try {
        const bitmap = await createImageBitmap(file),
          canvas = document.createElement("canvas"),
          ratio = Math.min(1, 420 / bitmap.width, 220 / bitmap.height);
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        logo = canvas.toDataURL("image/webp", 0.85);
        if (logo.length > 100000)
          throw Error("Logo terlalu besar. Gunakan gambar lebih sederhana.");
        d.querySelector("#head-preview").src = logo;
        d.querySelector("#head-preview").hidden = false;
      } catch (err) {
        logo = h.logo || "";
        ctx.toast(err.message);
      } finally {
        uploading = false;
      }
    };
    d.querySelector("#head-remove").onclick = () => {
      logo = "";
      d.querySelector("#head-preview").hidden = true;
    };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (uploading) {
        ctx.toast("Tunggu logo selesai diproses.");
        return;
      }
      const header = { ...Object.fromEntries(new FormData(form)), logo };
      if (
        await ctx.mutate("letterhead_save", {
          id: id(),
          storeId: st,
          version: h.version || 0,
          header,
        })
      ) {
        d.close();
        ctx.render();
      }
    };
  }
  draw();
}
