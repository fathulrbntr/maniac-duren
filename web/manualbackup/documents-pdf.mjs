import {
  balance,
  dateLabel,
  kg,
  quantity,
  rupiah,
  subtotal,
  titles,
  totals,
  validateRecord,
} from "./records.mjs";

const green = "0.055 0.285 0.21";
const ink = "0.09 0.19 0.15";
const muted = "0.30 0.39 0.35";
const soft = "0.94 0.97 0.95";
const time = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
// Single-byte WinAnsi text with ASCII escapes keeps PDF byte offsets exact.
function literal(value) {
  return String(value)
    .normalize("NFC")
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[’‘]/g, "'")
    .replace(/[()\\]/g, "\\$&")
    .replace(/[^ -~]/gu, (c) =>
      c.charCodeAt(0) <= 255 ? "\\" + c.charCodeAt(0).toString(8).padStart(3, "0") : "?",
    );
}
function wrap(value, limit) {
  const result = [];
  for (let part of String(value).split(/\r?\n/)) {
    while (part.length > limit) {
      const space = part.lastIndexOf(" ", limit);
      const cut = space > limit / 2 ? space : limit;
      result.push(part.slice(0, cut));
      part = part.slice(cut).trimStart();
    }
    result.push(part);
  }
  return result;
}
export function documentPdf(doc) {
  validateRecord(doc);
  const pages = [];
  let commands, y;
  function rect(x, top, w, h, color) {
    commands.push(`${color} rg ${x} ${842 - top - h} ${w} ${h} re f`);
  }
  function text(x, top, value, size = 10, bold = false, color = ink) {
    commands.push(
      `BT ${color} rg /${bold ? "Bold" : "Regular"} ${size} Tf ${x} ${842 - top} Td (${literal(value)}) Tj ET`,
    );
  }
  function amount(right, top, n, width = 132, bold = true) {
    const value = rupiah(n);
    const em =
      1.85 +
      value.slice(4).replace(/[.,]/g, "").length * 0.556 +
      (value.slice(4).match(/[.,]/g) || []).length * 0.278;
    const size = Math.min(10, width / em);
    text(right - size * em, top, value, size, bold);
  }
  function page() {
    commands = [];
    pages.push(commands);
    rect(34, 34, 4, 46, "0.53 0.74 0.22");
    text(49, 45, "MANIAC DUREN", 10, true, green);
    text(
      48,
      76,
      doc.kind === "scale" ? "Hasil timbang" : titles[doc.kind],
      26,
      true,
      green,
    );
    text(324, 48, doc.number, Math.min(12, 230 / doc.number.length), true, green);
    text(324, 69, dateLabel(doc.date), 11, false, muted);
    y = 100;
  }
  function ensure(height) {
    if (y + height <= 772) return false;
    page();
    return true;
  }
  function field(label, value) {
    if (!value) return;
    const lines = wrap(value, 41);
    ensure(Math.min(660, lines.length * 14 + 8));
    text(36, y + 12, label, 10, true, green);
    for (const line of lines) {
      if (ensure(14)) text(36, y + 12, label, 10, true, green);
      text(156, y + 12, line);
      y += 14;
    }
    y += 8;
  }
  function heading(columns) {
    rect(34, y, 527, 25, green);
    for (const [x, label] of columns) text(x, y + 16, label, 9, true, "1 1 1");
    y += 25;
  }
  function table(columns, rows, render) {
    y += 9;
    ensure(25 + rows[0].height);
    heading(columns);
    rows.forEach((row, i) => {
      if (ensure(row.height)) heading(columns);
      if (i % 2 === 0) rect(34, y, 527, row.height, soft);
      render(row, y + 16, i);
      y += row.height;
    });
    y += 10;
  }
  function lines(x, top, values) {
    values.forEach((line, j) => text(x, top + j * 13, line, 9.5));
  }
  page();
  if (doc.kind === "scale") {
    const sum = totals(doc.rows);
    field("Total berat", kg(sum.grams) + " kg");
    field("Jumlah", sum.pieces.toLocaleString("id-ID") + " butir");
    table(
      [
        [42, "No."],
        [77, "Tanggal dan waktu (WIB)"],
        [219, "Barang"],
        [404, "Butir"],
        [474, "Berat (kg)"],
      ],
      doc.rows.map((row) => {
        const names = wrap(row.name || "Manual", 20);
        return { row, names, height: 13 + names.length * 13 };
      }),
      ({ row, names }, top, i) => {
        text(42, top, i + 1, 9);
        text(77, top, dateLabel(row.timestamp) + "  " + time.format(row.timestamp), 9);
        lines(219, top, names);
        text(404, top, row.pieces, Math.min(10, 60 / String(row.pieces).length), false);
        const weight = kg(row.grams);
        text(474, top, weight, Math.min(10, 132 / weight.length), true);
      },
    );
  } else if (doc.kind === "expense") {
    field("Kategori", doc.category);
    field("Keterangan", doc.note);
    field("Metode", doc.method);
    y += 10;
    rect(34, y, 527, 40, soft);
    text(44, y + 25, "Total pengeluaran", 12, true, green);
    amount(551, y + 25, doc.amount, 220);
  } else {
    const invoice = doc.kind === "invoice";
    field(invoice ? "Ditagihkan kepada" : "Penerima", doc.customer);
    field(invoice ? "Alamat" : "Tujuan", doc.address);
    if (!invoice) {
      field("Pengemudi", doc.driver);
      field("Kendaraan", doc.vehicle);
      field("Referensi", doc.reference);
    }
    const showPieces = invoice && doc.items.some((item) => item.pieces);
    const columns = [
      [42, "No."],
      [74, "Barang"],
      ...(showPieces ? [[180, "Butir"]] : []),
      [invoice ? 235 : 425, "Kuantitas"],
    ];
    if (invoice) columns.push([334, "Harga satuan"], [464, "Jumlah"]);
    table(
      columns,
      doc.items.map((item) => {
        const names = wrap(item.name, showPieces ? 11 : invoice ? 17 : 38);
        return { item, names, height: 13 + names.length * 13 };
      }),
      ({ item, names }, top, i) => {
        text(42, top, i + 1, 9);
        lines(74, top, names);
        if (showPieces) text(180, top, item.pieces?.toLocaleString("id-ID") ?? "-", 9);
        text(
          invoice ? 235 : 425,
          top,
          quantity(item),
          Math.min(10, 145 / quantity(item).length),
        );
        if (invoice) {
          amount(429, top, item.price, 101, false);
          amount(551, top, subtotal(item), 113);
        }
      },
    );
    if (invoice) {
      const sum = balance(doc);
      ensure(79);
      rect(34, y, 527, 70, soft);
      text(45, y + 20, "Status pembayaran", 9, false, muted);
      text(45, y + 48, sum.status, 17, true, green);
      [
        ["Total invoice", sum.total],
        ["Dibayar", sum.paid],
        ["Sisa tagihan", sum.due],
      ].forEach(([label, n], i) => {
        text(270, y + 19 + i * 18, label, 10, i === 2);
        amount(551, y + 19 + i * 18, n, 191, i === 2);
      });
      y += 82;
      if (doc.payments.length)
        table(
          [
            [43, "Pembayaran"],
            [144, "Metode"],
            [218, "Catatan"],
            [467, "Nominal"],
          ],
          doc.payments.map((row) => {
            const notes = wrap(row.note.replace(/\s+/g, " "), 22);
            return { row, notes, height: 13 + notes.length * 13 };
          }),
          ({ row, notes }, top) => {
            text(43, top, dateLabel(row.date));
            text(144, top, row.method);
            lines(218, top, notes);
            amount(551, top, row.amount, 121);
          },
        );
    }
    field("Catatan", doc.note);
    if (!invoice) {
      ensure(115);
      ["Pengirim", "Pengemudi", "Penerima"].forEach((role, i) => {
        const x = 36 + i * 192;
        text(x, y + 28, role, 10, true, green);
        rect(x, y + 103, 136, 0.6, muted);
      });
    }
  }
  pages.forEach((rows, i) => {
    commands = rows;
    rect(34, 785, 527, 0.7, "0.78 0.84 0.8");
    text(34, 804, "Maniac Duren", 9, true, green);
    text(452, 804, "Halaman " + (i + 1) + " dari " + pages.length, 9, false, muted);
  });
  return pdfBlob(pages);
}

function pdfBlob(sheets) {
  const font = (name) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "", // Page tree, populated after allocating the page references.
    font("Helvetica"),
    font("Helvetica-Bold"),
  ];
  const pages = [];
  for (const lines of sheets) {
    const stream = lines.join("\n") + "\n";
    const content = objects.push(
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    );
    const page = objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${content} 0 R >>`);
    pages.push(page + " 0 R");
  }
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(" ")}]
    /MediaBox [0 0 595 842]
    /Resources << /Font << /Regular 3 0 R /Bold 4 0 R >> >> >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((body, index) => {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n${offsets.join("\n")}\n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: "application/pdf" });
}
