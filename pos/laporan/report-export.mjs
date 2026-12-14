import { reportCurrencyValue } from "./report-values.mjs";
import { escape as e, money } from "../sistem/core.mjs";
const utf = new TextEncoder();
const xml = (v) =>
  String(v ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(
      /[<>&"']/g,
      (c) =>
        ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c],
    );
const col = (i) => {
  let s = "";
  for (i++; i; i = Math.floor((i - 1) / 26))
    s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
};
function zip(files) {
  const parts = [],
    central = [];
  let offset = 0,
    size = 0;
  for (const [path, content] of files) {
    const name = utf.encode(path),
      data = utf.encode(content),
      crc = crc32(data),
      local = new Uint8Array(30 + name.length),
      dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0x800, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cent = new Uint8Array(46 + name.length),
      cv = new DataView(cent.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cent.set(name, 46);
    parts.push(local, data);
    central.push(cent);
    offset += local.length + data.length;
    size += cent.length;
  }
  const end = new Uint8Array(22),
    v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, files.length, true);
  v.setUint16(10, files.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
export function workbook(sheets) {
  const names = sheets.map((s) => s.name.replace(/[\\/*?:[\]]/g, " ").slice(0, 31));
  const files = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ],
    [
      "xl/workbook.xml",
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
  ];
  files.push([
    "xl/styles.xml",
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Rp. &quot;#,##0.00;-&quot;Rp. &quot;#,##0.00;&quot;Rp. &quot;0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF215743"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  ]);
  sheets.forEach((s, i) => {
    const rows = [s.headers, ...s.rows];
    const widths = s.headers.map((title) => Math.min(52, Math.max(12, title.length + 4)));
    const numericCell = (index, value, style = "") =>
      `<c r="${index}"${style}><v>${value}</v></c>`;
    const cells = rows.map((row, j) =>
      row
        .map((v, c) => {
          const index = col(c) + (j + 1);
          const currency = j ? reportCurrencyValue(s, row, c) : null;
          const displayed = currency === null ? String(v ?? "") : money(currency);
          widths[c] = Math.min(52, Math.max(widths[c], displayed.length + 2));
          if (currency !== null) return numericCell(index, currency, ' s="2"');
          if (typeof v === "number" && Number.isFinite(v)) return numericCell(index, v);
          return `<c r="${index}" t="inlineStr"${j === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
        })
        .join(""),
    );
    files.push([
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols>${s.headers.map((_, c) => `<col min="${c + 1}" max="${c + 1}" width="${widths[c]}" customWidth="1"/>`).join("")}</cols><sheetData>${cells.map((content, j) => `<row r="${j + 1}">${content}</row>`).join("")}</sheetData><autoFilter ref="A1:${col(s.headers.length - 1)}${rows.length}"/></worksheet>`,
    ]);
  });
  return zip(files);
}
export function downloadWorkbook(sheets, name) {
  const url = URL.createObjectURL(workbook(sheets)),
    a = document.createElement("a");
  a.href = url;
  a.download = name + ".xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export const printStyles = `@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#182820;margin:0}h1{font-size:21px;margin:0 0 5px}h2{font-size:17px;margin:18px 0 8px}h3{font-size:13px}p{line-height:1.5;white-space:pre-line}header{display:flex;gap:20px;align-items:center;border-bottom:3px solid #175535;padding-bottom:14px;margin-bottom:20px}header img{width:82px;max-height:80px;object-fit:contain}header p{margin:3px 0}.meta{display:flex;justify-content:space-between;gap:25px}.meta>div{flex:1}.badge{border:1px solid #456;padding:5px 8px;display:inline-block}table{width:100%;border-collapse:collapse;margin:12px 0;table-layout:auto}th,td{border-bottom:1px solid #d5ddd6;text-align:left;padding:7px 5px;vertical-align:top;overflow-wrap:anywhere}th{background:#eef4ef}thead{display:table-header-group}tr{break-inside:avoid}.totals{margin-left:auto;width:50%;text-align:right}.signature{display:flex;justify-content:space-between;gap:30px;margin-top:30px;break-inside:avoid}.signature div{width:40%;text-align:center}.signature span{display:block;border-bottom:1px solid #bbb;height:55px}footer{border-top:1px solid #ddd;margin-top:25px;padding-top:9px;white-space:pre-line;color:#57645b}.no-print{display:flex;gap:10px;padding:12px;background:#eff5ef;margin-bottom:15px}button{padding:10px 18px;cursor:pointer}.summary-print{max-width:180mm;margin:auto;color:#19372f;font:10pt/1.35 Arial,sans-serif}.summary-print header{border-bottom:1px solid #a9bcae;padding-bottom:9px;margin-bottom:11px}.summary-print header h1{font-size:15px}.summary-print h2{font:25px Georgia,serif;color:#173e30;margin:15px 0}.summary-print .statement-hero,.summary-print .statement-total{display:flex;align-items:center;justify-content:space-between;background:#eaf1eb;padding:12px 14px;border-radius:6px}.summary-print .statement-hero small,.summary-print .statement-hero strong{display:block}.summary-print .statement-hero{padding:16px 18px}.summary-print .statement-hero small{color:#37594b}.summary-print .statement-hero strong{font-size:29px;margin-top:5px}.summary-print .statement-margin{text-align:right}.summary-print .statement-margin strong{font-size:17px}.summary-print .statement-table :is(td,th):not(:first-child){text-align:right}.summary-print .statement-table td{padding:6px}.summary-print h3{font-size:15px;margin:18px 0 6px;break-after:avoid}.summary-print table{margin:5px 0}.summary-print .statement-note{color:#44594b}.summary-print .operating-statement>section:first-of-type tbody tr:last-child{font-weight:bold}.summary-print .statement-total{break-inside:avoid}.summary-print .statement-note{font-size:9pt}.summary-print .summary-print-sales>p{color:#44594b}.summary-print .operating-statement + .summary-print-sales{break-before:page}@media print{.no-print{display:none}.report-section{margin-top:16px}.report-section h2{margin-bottom:4px}.report-section table{margin-top:4px}h2{break-after:avoid}.numeric{text-align:right;font-variant-numeric:tabular-nums}}`;
export function letterheadHTML(h = {}) {
  return `<header>${/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(h.logo || "") ? `<img src="${e(h.logo)}" alt="Logo">` : ""}<div><h1>${e(h.name || "MANIAC DUREN")}</h1><p>${e(h.address || "")}</p><p>${e([h.phone, h.email].filter(Boolean).join(" · "))}</p></div></header>`;
}
export function printWindow(title, html, landscape = false) {
  const w = window.open("", "_blank");
  if (!w) throw Error("Izinkan pop-up untuk membuka cetakan A4.");
  w.document.write(
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${e(title)}</title><style>${printStyles}${landscape ? "@page{size:A4 landscape}" : ""}</style></head><body><div class="no-print"><button id="print" title="Cetak / Simpan PDF">Cetak</button><span>Pilih ukuran A4. Untuk PDF pilih tujuan “Simpan sebagai PDF”.</span></div>${html}</body></html>`,
  );
  w.document.close();
  w.document.getElementById("print").onclick = () => w.print();
  return w;
}
const reportNumber = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
function printSheet(sheet) {
  const { headers, rows } = sheet;
  const wide = headers.length > 8;
  const parts = [];
  if (wide) {
    // Keep row numbers and the first reference on every A4 column group.
    const id = headers.findIndex((key) =>
      ["ID transaksi", "ID sumber", "ID dokumen"].includes(key),
    );
    const fixed = id > 0 ? [0, id] : [0];
    const remaining = headers.map((_, i) => i).filter((i) => !fixed.includes(i));
    const size = 7 - fixed.length;
    for (let start = 0; start < remaining.length; start += size)
      parts.push([...fixed, ...remaining.slice(start, start + size)]);
  } else parts.push(headers.map((_, i) => i));
  return parts
    .map((indices, part) => {
      const body = rows
        .map(
          (row, i) =>
            `<tr>${wide ? `<td>${i + 1}</td>` : ""}${indices
              .map((c) => {
                const value = row[c];
                const currency = reportCurrencyValue(sheet, row, c);
                if (currency !== null)
                  return `<td class="numeric">${money(currency)}</td>`;
                return typeof value === "number"
                  ? `<td class="numeric">${reportNumber.format(value)}</td>`
                  : `<td>${e(value === "" || value == null ? "—" : value)}</td>`;
              })
              .join("")}</tr>`,
        )
        .join("");
      return `<section class="report-section"><h2>${e(sheet.name)}${wide ? ` · ${part + 1}/${parts.length}` : ""}</h2><table><thead><tr>${wide ? "<th>No.</th>" : ""}${indices.map((c) => `<th>${e(headers[c])}</th>`).join("")}</tr></thead><tbody>${body || `<tr><td colspan="${indices.length + Number(wide)}">Belum ada data.</td></tr>`}</tbody></table></section>`;
    })
    .join("");
}
const salesSections = [
  "Penjualan per kanal",
  "Pembayaran",
  "Penjualan per kategori",
  "Diskon penjualan",
];
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
function summaryTable(sheet, expenseLinks = false) {
  const { headers, rows } = sheet;
  if (!rows.length)
    return '<p class="summary-empty">Belum ada data pada periode ini.</p>';
  return `<table class="statement-table"><thead><tr>${headers.map((title) => `<th scope="col">${e(title)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${row
          .map((value, i) => {
            if (!i && expenseLinks)
              return `<td><button type="button" class="report-ref" data-expense-group="${e(value)}">${e(value)}</button></td>`;
            const formatter = headers[i] === "Jumlah terjual" ? reportNumber : rupiah;
            const currency = reportCurrencyValue(sheet, row, i);
            if (currency !== null) return `<td>${money(currency)}</td>`;
            const text =
              typeof value === "number"
                ? formatter.format(value || 0) + (headers[i] === "Porsi (%)" ? "%" : "")
                : value || "—";
            return `<td>${e(text)}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
}
export function summaryStatement(sheets, expenseLinks = false) {
  const statement = sheets.find((sheet) => sheet.name === "Laba rugi");
  if (!statement) return "";
  const values = new Map(statement.rows);
  const result = values.get("Laba / rugi operasional"),
    sales = values.get("Penjualan bersih");
  const expenses = values.get("Pengeluaran operasional");
  const gross = values.get("Laba kotor");
  const known = typeof result === "number";
  const heading =
    known && result < 0
      ? "Rugi operasional"
      : known && result > 0
        ? "Laba operasional"
        : "Laba / rugi operasional";
  const margin = known && sales > 0 ? rupiah.format((result / sales) * 100) + "%" : "—";
  const expenseSheet = sheets.find((sheet) => sheet.name === "Rincian pengeluaran");
  const explanation = known
    ? "Hasil dihitung dari penjualan bersih setelah HPP, waste, koreksi stok, dan pengeluaran yang tercatat."
    : "Sebagian biaya atau tanggal pencatatannya belum lengkap. Periksa HPP, waste, stok opname, dan pengeluaran.";
  const total = typeof expenses === "number" ? money(-expenses) : expenses;
  return `<section class="operating-statement">
    <div class="report-sales-summary statement-hero"><div class="flat-report-hero"><small>${heading}</small><strong>${known ? money(Math.abs(result)) : e(result)}</strong></div>
    <div class="statement-margin"><small>Margin operasional</small><strong>${margin}</strong></div></div>
    <section><h3>Perhitungan laba rugi</h3>${summaryTable(statement)}<p class="statement-note">${explanation}</p></section>
    <section><h3>Rincian pengeluaran</h3>${summaryTable(expenseSheet, expenseLinks)}
    <div class="statement-total"><strong>Total pengeluaran</strong><strong>${e(total)}</strong></div>
    ${typeof expenses === "number" && gross > 0 ? `<p class="statement-note">Pengeluaran menyerap ${rupiah.format((-expenses / gross) * 100 || 0)}% dari laba kotor.</p>` : ""}</section>
    </section>`;
}
export function summarySales(sheets) {
  return salesSections
    .map((name) => {
      const sheet = sheets.find((s) => s.name === name);
      if (!sheet || !sheet.rows.length) return "";
      return `<section><h3>${e(name)}</h3>${summaryTable(sheet)}</section>`;
    })
    .join("");
}
export function summaryPrint(sheets, h, subtitle) {
  const statement = summaryStatement(sheets);
  const bridge = sheets.find((sheet) => sheet.name === "Perhitungan penjualan");
  return `<main class="summary-print">${letterheadHTML(h)}<p>${e(subtitle)}</p>
    ${statement ? `<h2>Laba rugi dan pengeluaran</h2>${statement}` : ""}
    <section class="summary-print-sales">${statement ? `<p>${e(h?.name || "Maniac Duren")} · ${e(subtitle)}</p>` : ""}<h2>Rincian penjualan</h2>${summarySales(sheets)}
    ${bridge ? `<section><h3>Perhitungan penjualan</h3>${summaryTable(bridge)}</section>` : ""}</section></main>`;
}

export function reportPrint(sheets, h, subtitle) {
  return (
    letterheadHTML(h) +
    `<h2>Laporan operasional</h2><p>${e(subtitle)}</p>` +
    sheets
      .filter((sheet, i) => i === 0 || sheet.rows.length)
      .map(printSheet)
      .join("")
  );
}
