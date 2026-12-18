import { kg, totals } from "./weighing.mjs";

const pageSize = 24;
const green = "0.055 0.285 0.21";
const ink = "0.09 0.19 0.15";
const muted = "0.30 0.39 0.35";
const date = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const time = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const stamp = (value) =>
  date.format(value) + "  " + time.format(value).replaceAll(".", ":");
const count = (value) => value.toLocaleString("id-ID");

// Use printable ASCII for the built-in PDF fonts. This also keeps byte offsets exact.
function literal(value) {
  return String(value)
    .replace(/[^ -~]/g, " ")
    .replace(/[()\\]/g, "\\$&");
}

function pageContent(rows, sum, start, downloaded) {
  const commands = [];
  const rect = (x, y, w, h, color) =>
    commands.push(`${color} rg ${x} ${842 - y - h} ${w} ${h} re f`);
  const text = (x, y, value, size = 10, font = "Regular", color = ink) =>
    commands.push(
      `BT ${color} rg /${font} ${size} Tf ${x} ${842 - y} Td (${literal(value)}) Tj ET`,
    );
  // Helvetica digits are 556 units wide, commas and periods 278.
  const amount = (end, y, value, width, bold = false) => {
    const em = value.replace(/[.,]/g, "").length * 0.278 + value.length * 0.278;
    const size = Math.min(10, width / em);
    text(end - em * size, y, value, size, bold ? "Bold" : "Regular");
  };

  rect(34, 34, 4, 45, "0.53 0.74 0.22");
  text(50, 44, "MANIAC DUREN", 10, "Bold", green);
  text(49, 76, "Hasil timbang", 26, "Bold", green);
  text(425, 49, "Diunduh pada", 9, "Regular", muted);
  text(425, 69, stamp(downloaded), 11, "Bold");
  rect(34, 101, 527, 68, green);
  const metrics = [
    [50, "Total berat", kg(sum.grams) + " kg", 181],
    [264, "Jumlah butir", count(sum.pieces), 136],
    [439, "Penimbangan", count(rows.length), 106],
  ];
  for (const [x, label, value, width] of metrics) {
    text(x, 123, label, 10, "Regular", "0.83 0.94 0.87");
    text(x, 151, value, Math.min(20, width / (value.length * 0.56)), "Bold", "1 1 1");
  }
  for (const x of [246, 421]) rect(x, 116, 0.6, 37, "0.34 0.56 0.46");

  const columns = [
    [40, "No."],
    [70, "Tanggal dan waktu"],
    [190, "Kode"],
    [245, "Barcode"],
    [431, "Butir"],
    [502, "Berat (kg)"],
  ];
  for (const [x, label] of columns) text(x, 203, label, 10, "Bold", green);
  rect(34, 212, 527, 1, green);
  rows.slice(start, start + pageSize).forEach((row, index) => {
    const y = 229 + index * 23;
    if (index % 2) rect(34, y - 16, 527, 23, "0.958 0.975 0.963");
    text(40, y, start + index + 1, 9, "Regular", muted);
    text(70, y, stamp(row.timestamp), 9.5);
    text(190, y, row.itemCode || "Manual");
    text(245, y, row.barcode || "-", 10, "Mono");
    amount(454, y, count(row.pieces), 55);
    amount(552, y, kg(row.grams), 88, true);
  });
  rect(34, 785, 527, 0.7, "0.78 0.84 0.8");
  text(34, 804, "Maniac Duren", 9, "Bold", green);
  text(
    452,
    804,
    `Halaman ${start / pageSize + 1} dari ${Math.ceil(rows.length / pageSize)}`,
    9,
    "Regular",
    muted,
  );
  return commands.join("\n") + "\n";
}

// Small text-only A4 document, generated in the tab without a print dialog or a server.
export function weighingPdf(rows, downloaded = Date.now()) {
  if (!rows.length) throw Error("Belum ada hasil timbang.");
  const sum = totals(rows);
  const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "", // Page tree, populated after allocating the page references.
    font("Helvetica"),
    font("Helvetica-Bold"),
    font("Courier"),
  ];
  const pages = [];
  for (let start = 0; start < rows.length; start += pageSize) {
    const stream = pageContent(rows, sum, start, downloaded);
    const content = objects.push(
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    );
    const page = objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${content} 0 R >>`);
    pages.push(page + " 0 R");
  }
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(" ")}]
    /MediaBox [0 0 595 842]
    /Resources << /Font << /Regular 3 0 R /Bold 4 0 R /Mono 5 0 R >> >> >>`;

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
