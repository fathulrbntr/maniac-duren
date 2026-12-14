import { escape as e, money, num } from "../sistem/core.mjs";
import { reportCurrencyValue } from "./report-values.mjs";
import { recordTable } from "../sistem/supply-session-ui.mjs";
import { itemHeaders, receiptLines, saleFacts, saleReference } from "./reports.mjs";
import { saleReceiptTable } from "../perangkat/receipt-layout.mjs";

function display(sheet, row, column) {
  const value = row[column];
  const currency = reportCurrencyValue(sheet, row, column);
  if (currency !== null) return money(currency);
  if (typeof value !== "number") return e(value === "" || value == null ? "—" : value);
  return num(value);
}

export function openReportReceipt(ctx, s, t) {
  const facts = saleFacts(t);
  const location = s.stores.find((store) => store.id === t.storeId)?.name;
  const body =
    `<p>${[t.date, facts.time && facts.time + " WIB", location, facts.cashier, t.buyer].filter(Boolean).map(e).join(" · ")}</p>` +
    (t.order
      ? saleReceiptTable(t.order)
      : "<div data-invoice-items></div>" +
        `<p>${e(t.payment || "Pembayaran tidak tercatat")} · <strong>${money(t.total)}</strong></p>`);
  const dialog = ctx.modal(e(saleReference(t)), body, "Tutup", { centered: true });
  dialog.classList.add("report-document");
  const host = dialog.querySelector("[data-invoice-items]");
  if (host)
    sourceExplorer(host, {
      name: "Item penjualan",
      headers: itemHeaders,
      rows: receiptLines(s, t),
    });
  dialog.querySelector(".modal-actions")?.remove();
  dialog.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    dialog.close();
  };
}

const columns = {
  "Dokumen penjualan": [
    "Struk / invoice",
    "Tanggal",
    "Toko",
    "Pembayaran",
    "Penjualan bersih",
  ],
  "Item penjualan": ["Produk", "SKU", "Jumlah", "Satuan", "Penjualan bersih"],
  "Asal penjualan supplier": ["Supplier", "Produk", "Metode", "Alokasi penjualan"],
  "Pembatalan penjualan": ["Tanggal penjualan", "Toko", "Nilai dibatalkan", "Alasan"],
  "Jejak stok": ["Tanggal", "Kegiatan", "Produk", "Perubahan", "Satuan"],
  "Barang dikirim": ["Surat jalan", "Produk", "Jumlah", "Satuan"],
  "Barcode kiriman": ["Barcode", "Produk", "Kg aktual", "Pemeriksaan"],
  "Margin produk": ["Produk", "Penjualan", "HPP", "Laba kotor"],
  Pengeluaran: ["Tanggal", "Toko", "Keterangan", "Nominal"],
  "Jurnal arus kas": ["Tanggal", "Kegiatan", "Toko", "Nominal"],
  "Invoice dengan piutang": ["Invoice", "Toko", "Nilai invoice", "Piutang"],
};

// Page the visible rows. The underlying sheet stays complete for Excel and print.
export function sourceExplorer(host, sheet, openReceipt, initial = "") {
  let query = initial,
    page = 0;
  host.innerHTML = `<label class="report-source-search"><input type="search" aria-label="Cari rincian" placeholder="Cari dalam rincian" value="${e(initial)}"></label><div data-source-table></div><div class="report-pages" data-source-pages><button type="button" data-prev>Sebelumnya</button><span aria-live="polite"></span><button type="button" data-next>Berikutnya</button></div>`;
  const search = host.querySelector("input");
  const rowsHost = host.querySelector("[data-source-table]");
  const pager = host.querySelector("[data-source-pages]");
  const prev = pager.querySelector("[data-prev]"),
    next = pager.querySelector("[data-next]");
  const draw = () => {
    const words = query.trim().toLocaleLowerCase("id").split(/\s+/).filter(Boolean);
    const rows = words.length
      ? sheet.rows.filter((row) => {
          const text = row.join(" ").toLocaleLowerCase("id");
          return words.every((word) => text.includes(word));
        })
      : sheet.rows;
    const end = Math.max(0, Math.ceil(rows.length / 25) - 1);
    page = Math.min(page, end);
    const headers = columns[sheet.name] || sheet.headers.slice(0, 5);
    const visible = rows.slice(page * 25, page * 25 + 25);
    const cells = visible.map((row, index) =>
      headers.map((title, i) => {
        const value = display(sheet, row, sheet.headers.indexOf(title));
        return i === 0
          ? `<button type="button" class="report-ref" data-line="${index}">${value}</button>`
          : value;
      }),
    );
    rowsHost.innerHTML = cells.length
      ? recordTable(headers, cells)
      : '<p class="empty">Tidak ada rincian yang cocok.</p>';
    rowsHost.onclick = (event) => {
      const button = event.target.closest("[data-line]");
      if (!button) return;
      const row = visible[Number(button.dataset.line)];
      if (sheet.name === "Dokumen penjualan" && openReceipt)
        return openReceipt(row[sheet.receiptColumn]);
      const backIndex = button.dataset.line;
      const receipt = openReceipt && sheet.receiptColumn != null;
      rowsHost.innerHTML = `<div class="report-source-actions"><button type="button" data-back title="Kembali ke daftar">Kembali</button>${receipt ? '<button type="button" data-open-receipt title="Lihat struk">Struk</button>' : ""}</div><dl class="report-facts">${sheet.headers.map((key, i) => `<div><dt>${e(key)}</dt><dd>${display(sheet, row, i)}</dd></div>`).join("")}</dl>`;
      pager.hidden = true;
      search.hidden = true;
      const back = rowsHost.querySelector("[data-back]");
      back.focus({ preventScroll: true });
      back.onclick = () => {
        search.hidden = false;
        draw();
        rowsHost
          .querySelector('[data-line="' + backIndex + '"]')
          ?.focus({ preventScroll: true });
      };
      if (receipt)
        rowsHost.querySelector("[data-open-receipt]").onclick = () =>
          openReceipt(row[sheet.receiptColumn]);
    };
    pager.hidden = !end;
    pager.querySelector("span").textContent =
      `${num(rows.length)} baris · ${page + 1}/${end + 1}`;
    prev.disabled = page === 0;
    next.disabled = page === end;
  };
  search.oninput = (event) => {
    event.stopPropagation();
    query = search.value;
    page = 0;
    draw();
  };
  prev.onclick = () => {
    page--;
    draw();
  };
  next.onclick = () => {
    page++;
    draw();
  };
  draw();
}

export function attachReportSources(result, sheets, openReceipt) {
  sheets = sheets.filter((sheet) => sheet.rows.length);
  if (!sheets.length) return;
  const section = document.createElement("section");
  section.className = "report-source-list";
  section.innerHTML = sheets
    .map(
      (sheet, i) =>
        `<details><summary>${e(sheet.name)} <small>${num(sheet.rows.length)}</small></summary><div class="report-source-body" data-sheet="${i}"></div></details>`,
    )
    .join("");
  for (const detail of section.querySelectorAll("details")) {
    detail.ontoggle = () => {
      const host = detail.querySelector("[data-sheet]");
      if (detail.open && !host.childElementCount)
        sourceExplorer(host, sheets[Number(host.dataset.sheet)], openReceipt);
    };
  }
  result.append(section);
}
