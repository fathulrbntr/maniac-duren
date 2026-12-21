import { escape as e, today } from "../../pos/sistem/core.mjs";
import { uiIcon } from "../../pos/ui/ui-icons.mjs";
import { preparePhoto } from "../../pos/produk/product-details.mjs";
import { wasteOutputs } from "../../pos/reject/waste-products.mjs";
import { downloadWorkbook } from "../../pos/laporan/report-export.mjs";
import {
  branches,
  fruitNames,
  proofNames,
  kg,
  weight,
  readLabel,
  checkScan,
  outputValues,
  calculation,
  validateRecord,
  filterChoices,
  filterRecords,
  summary,
  reportSheets,
  readBackup,
} from "./records.mjs";
import { openStorage } from "./storage.mjs";

const $ = (selector, scope = document) => scope.querySelector(selector);
const scanner = $("#barcode"),
  form = $("#process"),
  branch = $("#branch"),
  dialog = $("#dialog"),
  ask = $("#confirm");
const field = (key) => form.elements.namedItem(key);
const paths = {
  filter:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  backup:
    "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0m0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  store:
    "M4 11v9h16v-9M3 8l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM10 20v-6h4v6",
};
const icon = (name) =>
  paths[name]
    ? `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
    : uiIcon(name);
const dateText = (value) =>
  new Date(value + "T00:00:00Z").toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  });
const options = (list) =>
  [...new Set(list.filter(Boolean))]
    .map((value) => `<option value="${e(value)}">${e(value)}</option>`)
    .join("");
let db,
  rows = [],
  used = new Set(),
  fruit = [],
  photos = {},
  filter = {},
  busy = false,
  notification;
const pending = new Set();
const scanTip = "Scan buah sejenis dengan tanggal masuk yang sama.";
function limitReceiptDate() {
  const date = field("date").value;
  field("receivedDate").max = date && date <= today() ? date : today();
}
const draftKey = "md-rejectrecord-draft-v1";
const channel =
  typeof BroadcastChannel === "function" ? new BroadcastChannel("md-rejectrecord") : null;

function notify(text) {
  const message = $("#message");
  clearTimeout(notification);
  message.hidden = false;
  message.textContent = text;
  notification = setTimeout(() => (message.hidden = true), 3600);
}
function feedback(text, error = false) {
  $("#feedback").textContent = text;
  $("#feedback").classList.toggle("error", error);
}
function modal(title, body, wide = false) {
  dialog.classList.toggle("wide", wide);
  dialog.innerHTML = `<div class="line heading"><h2 id="title">${e(title)}</h2>
    <button class="round" id="close" aria-label="Tutup">${icon("close")}</button></div>${body}<p id="modal-error" role="alert"></p>`;
  $("#close").onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function confirm(title, body, action, danger = false) {
  return new Promise((resolve) => {
    ask.innerHTML = `<h2 id="question">${e(title)}</h2><p>${e(body)}</p>
    <div class="line"><button id="back">Kembali</button><button class="${danger ? "danger" : "primary"}" id="accept">${e(action)}</button></div>`;
    ask.returnValue = "";
    $("#back").onclick = () => ask.close();
    $("#accept").onclick = () => ask.close("yes");
    ask.onclose = () => resolve(ask.returnValue === "yes");
    ask.showModal();
  });
}
function theme(mode) {
  document.documentElement.dataset.theme = mode;
  const dark = mode === "dark";
  $("#theme").innerHTML = icon(dark ? "light" : "dark");
  $("#theme").ariaLabel = dark ? "Mode terang" : "Mode gelap";
  try {
    localStorage.setItem("md-rejectrecord-theme", mode);
  } catch {
    /* Session only */
  }
}
function photoControl(key) {
  const name = e(proofNames[key]);
  return `<label class="photo pill" data-proof="${key}" title="Pilih foto ${name}">
    <span>${icon("camera")}</span><img hidden alt="Foto ${name}"><span>Foto</span>
    <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Foto ${name}" />
  </label>`;
}
function showPhoto(key) {
  const box = $('[data-proof="' + key + '"]'),
    img = $("img", box);
  $("span", box).hidden = !!photos[key];
  img.hidden = !photos[key];
  if (photos[key]) img.src = photos[key];
  else img.removeAttribute("src");
  $("span:last-of-type", box).textContent = pending.has(key)
    ? "…"
    : photos[key]
      ? "Ganti"
      : "Foto";
}
function values() {
  return Object.fromEntries(new FormData(form));
}
function draft() {
  try {
    sessionStorage.setItem(
      draftKey,
      JSON.stringify({ branch: branch.value, data: values(), fruit, photos }),
    );
  } catch {
    $("#validation").textContent =
      "Draf tidak dapat dicadangkan. Jangan muat ulang sebelum menyimpan.";
  }
}
function preview() {
  $("#save").disabled = !db || !fruit.length || busy || pending.size > 0;
  const box = $("#balance");
  box.classList.remove("error");
  if (!fruit.length) {
    box.textContent = "Scan buah untuk mengisi hasil olahan.";
    return;
  }
  try {
    const { result, loss } = calculation(fruit, outputValues(values()));
    if (loss < 0) throw Error("Hasil melebihi berat buah sebesar " + kg(-loss) + ".");
    box.textContent = result
      ? "Hasil olahan " + kg(result) + " · Kulit dan sisa " + kg(loss)
      : "Semua hasil 0. Buah akan dicatat sebagai waste total.";
  } catch (error) {
    box.textContent = error.message;
    box.classList.add("error");
  }
}
function drawScans() {
  const grams = fruit.reduce((n, x) => n + x.grams, 0);
  $("#scans").hidden = !fruit.length;
  $("#count").textContent = fruit.length + " butir · " + kg(grams);
  const first = fruit.find((x) => x.itemCode);
  $("#code").textContent = first ? "Kode " + first.itemCode : "Berat manual";
  $("#labels").innerHTML = fruit
    .slice(-30)
    .reverse()
    .map(
      (x, i) =>
        `<div class="line"><code>${e(x.barcode)}</code><strong>${kg(x.grams)}</strong>
    <button type="button" data-index="${fruit.length - i - 1}" aria-label="Hapus barcode ${e(x.barcode)}" title="Hapus">${icon("close")}</button></div>`,
    )
    .join("");
  if (fruit.length > 30)
    $("#labels").insertAdjacentHTML(
      "beforeend",
      '<button id="all">Lihat semua barcode</button>',
    );
  for (const input of form.querySelectorAll("#outputs input, #reject-photo input"))
    input.disabled =
      !fruit.length || pending.has(input.closest("[data-proof]")?.dataset.proof);
  preview();
}
function removeLabel(index) {
  fruit.splice(index, 1);
  if (!fruit.length) field("product").value = "";
  feedback("Barcode dihapus.");
  drawScans();
  draft();
  scanner.focus();
}
function addLabel(label) {
  checkScan(label, fruit, used);
  if (label.itemCode && !fruit.some((x) => x.itemCode)) {
    const last = rows.find(
      (r) => !r.voided && r.fruit.some((x) => x.itemCode === label.itemCode),
    );
    field("product").value = last?.product || fruitNames[label.itemCode] || "";
  }
  fruit.push(label);
  scanner.value = "";
  $("#validation").textContent = "";
  feedback(
    [
      field("product").value || "Isi nama produk",
      kg(label.grams),
      label.packedDate
        ? "Timbang " + dateText(label.packedDate)
        : label.itemCode
          ? "Label 13 digit"
          : "Berat manual",
    ].join(" · "),
  );
  drawScans();
  draft();
  scanner.focus();
}
async function scan(event) {
  event.preventDefault();
  if (!db || busy) return;
  try {
    const label = readLabel(scanner.value);
    checkScan(label, fruit, used);
    if (label.grams) {
      if (
        !label.identity &&
        fruit.some((x) => x.barcode === label.barcode) &&
        !(await confirm(
          "Label dengan berat sama",
          "Label 13 digit ini sudah dipindai. Tambahkan hanya jika ini buah lain dengan berat yang sama.",
          "Tambah",
        ))
      ) {
        scanner.value = "";
        scanner.focus();
        return;
      }
      return addLabel(label);
    }
    modal(
      "Berat buah",
      `<form id="weigh"><p>Barcode <code>${e(label.barcode)}</code> tidak memuat berat timbangan.</p>
      <label>Berat (kg)<input id="manual" inputmode="decimal" placeholder="Contoh 2,750" required autofocus></label>
      <button class="primary">Tambah</button></form>`,
    );
    $("#weigh").onsubmit = (ev) => {
      ev.preventDefault();
      try {
        addLabel(readLabel(label.barcode, weight($("#manual").value)));
        dialog.close();
        scanner.focus();
      } catch (error) {
        $("#modal-error").textContent = error.message;
      }
    };
  } catch (error) {
    feedback(error.message, true);
    scanner.select();
  }
}
function clearForm() {
  const processor = field("processor").value;
  form.reset();
  field("processor").value = processor;
  field("date").value = today();
  limitReceiptDate();
  fruit = [];
  photos = {};
  scanner.value = "";
  $("#validation").textContent = "";
  for (const key of Object.keys(proofNames)) showPhoto(key);
  drawScans();
  draft();
  feedback(scanTip);
  scanner.focus();
}
async function save(event) {
  event.preventDefault();
  if (busy || pending.size || !db) return;
  const status = $("#validation");
  status.textContent = "";
  busy = true;
  preview();
  try {
    if (scanner.value.trim())
      throw Error("Tambahkan atau kosongkan barcode yang belum diproses.");
    const data = values();
    const entry = validateRecord({
      ...data,
      id: crypto.randomUUID(),
      created: Date.now(),
      branch: branch.value,
      outputs: outputValues(data),
      fruit,
      photos,
    });
    const r = entry.record;
    if (
      !(await confirm(
        r.result ? "Simpan rekap reject?" : "Catat waste total?",
        r.branch +
          " · " +
          r.product +
          " · " +
          r.pieces +
          " butir (" +
          kg(r.grams) +
          "). " +
          (r.result
            ? "Hasil " + kg(r.result) + " dan sisa " + kg(r.loss) + "."
            : "Semua hasil olahan bernilai nol.") +
          " Stok POS tidak berubah.",
        "Simpan",
      ))
    )
      return;
    await db.add(entry);
    clearForm();
    filter = {};
    $("#search").value = "";
    notify("Tersimpan di perangkat ini · " + r.pieces + " butir · " + kg(r.grams));
    await refresh(true);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
    preview();
  }
}

function filtered() {
  return filterRecords(rows, filter, $("#search").value);
}
function periodText(label, from, to) {
  if (!from && !to) return "";
  if (from === to) return label + " " + dateText(from);
  if (!from) return label + " sampai " + dateText(to);
  if (!to) return label + " mulai " + dateText(from);
  return label + " " + dateText(from) + " – " + dateText(to);
}
function scopeText() {
  return [
    filter.branch || "Semua cabang",
    filter.supplier && "Supplier " + filter.supplier,
    filter.product,
    periodText("Masuk", filter.receivedFrom, filter.receivedTo),
    periodText("Reject", filter.from, filter.to),
    $("#search").value.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
}
function historyList() {
  const list = filtered();
  $("#criteria").hidden = !Object.values(filter).some(Boolean);
  $("#criteria").textContent = scopeText();
  $("#filter").classList.toggle("selected", !$("#criteria").hidden);
  $("#history").innerHTML = list.length
    ? list
        .map(
          (r) => `
    <button class="entry" data-id="${r.id}">
      <span><strong>${e(r.product)}</strong><small class="${r.voided ? "muted" : "success"}">● ${r.voided ? "Dibatalkan" : "Selesai"}</small></span>
      <span><small>${e(r.branch)} · Reject ${dateText(r.date)}</small><b>${r.pieces} butir · ${kg(r.grams)}</b></span>
      ${r.receivedDate ? `<small>Tanggal buah masuk ${dateText(r.receivedDate)}</small>` : ""}
      <small>${r.supplier ? e(r.supplier) + " · " : ""}Pengolah ${e(r.processor)} · Hasil ${kg(r.result)}</small>
    </button>`,
        )
        .join("")
    : `<div class="empty">${icon("documents")}<strong>${rows.length ? "Tidak ada hasil yang cocok" : "Belum ada riwayat reject"}</strong>
      <small>${rows.length ? "Ubah pencarian atau filter." : "Catatan yang disimpan akan muncul di sini."}</small></div>`;
}
async function refresh(broadcast = false) {
  rows = await db.list();
  used = new Set(rows.flatMap((r) => r.keys));
  $("#products").innerHTML = options([
    ...rows.map((r) => r.product),
    ...Object.values(fruitNames),
  ]);
  $("#people").innerHTML = options(rows.map((r) => r.processor));
  $("#suppliers").innerHTML = options(rows.map((r) => r.supplier));
  historyList();
  if (broadcast) channel?.postMessage("changed");
}
function dateFields(title, from, to) {
  return `<fieldset class="period">
    <legend>${title}</legend>
    <div class="dates">
      <label>Dari<input type="date" name="${from}" max="${today()}"></label>
      <label>Sampai<input type="date" name="${to}" max="${today()}"></label>
    </div>
    <div class="presets"><button type="button" data-days="1">Hari ini</button><button type="button" data-days="0">Kemarin</button><button type="button" data-days="7">7 hari</button><button type="button" data-days="30">30 hari</button></div>
  </fieldset>`;
}
function showFilter(report = false) {
  modal(
    report ? "Filter laporan" : "Filter riwayat",
    `
    <form id="range">
      <label>Cabang<select name="branch"><option value="">Semua cabang</option>${options(branches)}</select></label>
      <label>Supplier<input type="search" name="supplier" list="supplier-options" maxlength="100" autocomplete="off" placeholder="Semua supplier"></label>
      <datalist id="supplier-options">${options(filterChoices(rows, "supplier"))}</datalist>
      <label>Jenis durian<input type="search" name="product" list="durian-options" maxlength="100" autocomplete="off" placeholder="Semua jenis durian"></label>
      <datalist id="durian-options">${options(filterChoices(rows, "product"))}</datalist>
      ${dateFields("Tanggal buah masuk", "receivedFrom", "receivedTo")}
      ${dateFields("Tanggal reject", "from", "to")}
      <div class="line"><button type="button" id="unfilter">Reset</button><button class="primary">Terapkan</button></div>
    </form>`,
  );
  const range = $("#range");
  for (const control of range.querySelectorAll("[name]"))
    control.value = filter[control.name] || "";
  for (const period of range.querySelectorAll(".period")) {
    const [from, to] = period.querySelectorAll("input");
    $(".presets", period).onclick = (event) => {
      const days = Number(event.target.dataset.days);
      if (Number.isNaN(days)) return;
      const before = (n) =>
        new Date(Date.parse(today()) - 86400000 * n).toISOString().slice(0, 10);
      from.value = before(days ? days - 1 : 1);
      to.value = before(days ? 0 : 1);
      $("#modal-error").textContent = "";
    };
  }
  function apply(next) {
    filter = next;
    historyList();
    if (report) showReport();
    else dialog.close();
  }
  $("#unfilter").onclick = () => {
    $("#search").value = "";
    apply({});
  };
  range.onsubmit = (event) => {
    event.preventDefault();
    const next = Object.fromEntries(new FormData(range));
    next.supplier = next.supplier.trim();
    next.product = next.product.trim();
    for (const period of range.querySelectorAll(".period")) {
      const [from, to] = period.querySelectorAll("input");
      if (from.value && to.value && from.value > to.value) {
        $("#modal-error").textContent =
          $("legend", period).textContent +
          " harus dimulai sebelum atau pada tanggal akhir.";
        from.focus();
        return;
      }
    }
    apply(next);
  };
}
function metrics(t) {
  const ratio = t.grams
    ? (t.result / t.grams).toLocaleString("id-ID", {
        style: "percent",
        maximumFractionDigits: 2,
      })
    : "—";
  return `<dl class="metrics">${[
    ["Buah reject", t.pieces + " butir"],
    ["Berat reject", kg(t.grams)],
    ["Hasil olahan", kg(t.result)],
    ["Kulit dan sisa", kg(t.loss)],
    ["Durpas 500 gr", t.durpas500 + " pcs"],
    ["Durpas 1 kg", t.durpas1000 + " pcs"],
    ["Coral", kg(t.coral)],
    ["Persentase hasil", ratio],
  ]
    .map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`)
    .join("")}</dl>`;
}
function labelsList(list, editable = false) {
  return list
    .map(
      (x, i) => `<div class="line fruit-line"><code>${e(x.barcode)}</code>
    <small>${x.packedDate ? dateText(x.packedDate) : x.itemCode ? "13 digit" : "Manual"}</small><b>${kg(x.grams)}</b>
    ${editable ? `<button data-index="${i}" aria-label="Hapus barcode ${e(x.barcode)}">${icon("close")}</button>` : ""}</div>`,
    )
    .join("");
}
async function detail(r) {
  const proof = await db.photos(r.id);
  modal(
    r.product,
    `
    <p>${e(r.branch)} · Reject ${dateText(r.date)} · Pengolah ${e(r.processor)}</p>
    <p>Supplier ${e(r.supplier || "—")} · Tanggal buah masuk ${r.receivedDate ? dateText(r.receivedDate) : "—"}${r.batch ? " · Batch lama " + e(r.batch) : ""}</p>
    ${r.voided ? '<p class="error">Dibatalkan · Dikecualikan dari laporan</p>' : ""}
    ${metrics({ ...r, ...r.outputs })}
    <h3>Keterangan buah reject</h3><p>${e(r.reason)}</p>
    <div class="photos">${Object.entries(proof)
      .map(
        ([key, src]) =>
          `<figure><img src="${src}" alt="${e(proofNames[key])}"><figcaption>${e(proofNames[key])}</figcaption></figure>`,
      )
      .join("")}</div>
    <details><summary>Barcode buah (${r.pieces})</summary>${labelsList(r.fruit)}</details>
    ${r.voided ? "" : '<button class="danger" id="cancel">Batalkan catatan</button>'}`,
    true,
  );
  if (!r.voided)
    $("#cancel").onclick = async () => {
      if (
        !(await confirm(
          "Batalkan catatan?",
          r.product +
            " · " +
            r.pieces +
            " butir. Catatan tetap ada di riwayat, dikeluarkan dari laporan, dan barcode dapat dipakai kembali.",
          "Batalkan catatan",
          true,
        ))
      )
        return;
      try {
        await db.cancel(r.id);
        await refresh(true);
        dialog.close();
        notify("Catatan dibatalkan.");
      } catch (error) {
        $("#modal-error").textContent = error.message;
      }
    };
}
function showReport() {
  const list = filtered().filter((r) => !r.voided);
  const scope = `<p>${e(scopeText())} · ${list.length} proses selesai</p>`;
  const body = `${metrics(summary(list))}
    ${
      list.length
        ? `<div class="table-wrap"><table><thead><tr><th>Tanggal reject / Cabang</th><th>Tanggal buah masuk</th><th>Produk / Supplier</th><th>Pengolah / Keterangan</th><th>Butir</th><th>Reject</th><th>500 gr</th><th>1 kg</th><th>Coral</th><th>Hasil</th><th>Sisa</th></tr></thead>
    <tbody>${list
      .map(
        (
          r,
        ) => `<tr><td>${dateText(r.date)}<small>${e(r.branch)}</small></td><td>${r.receivedDate ? dateText(r.receivedDate) : "—"}</td><td>${e(r.product)}<small>${e(r.supplier)}${r.batch ? " · Batch lama " + e(r.batch) : ""}</small></td>
      <td>${e(r.processor)}<small>${e(r.reason)}</small></td><td>${r.pieces}</td><td>${kg(r.grams)}</td><td>${r.outputs.durpas500} pcs</td><td>${r.outputs.durpas1000} pcs</td><td>${kg(r.outputs.coral)}</td><td>${kg(r.result)}</td><td>${kg(r.loss)}</td></tr>`,
      )
      .join("")}</tbody></table></div>`
        : "<p>Belum ada proses selesai untuk pilihan ini.</p>"
    }`;
  modal(
    "Laporan reject manual",
    `<div class="line report-scope">${scope}<button id="change-filter" class="${Object.values(filter).some(Boolean) ? "selected" : ""}">${icon("filter")}Filter</button></div>` +
      body +
      `<div class="line report-buttons">
    <button id="print" ${list.length ? "" : "disabled"}>${icon("printer")}Cetak / PDF</button>
    <button class="primary" id="excel" ${list.length ? "" : "disabled"}>${icon("download")}Excel</button></div>`,
    true,
  );
  $("#change-filter").onclick = () => showFilter(true);
  $("#excel").onclick = () =>
    downloadWorkbook(reportSheets(list), "Rekap-reject-" + today());
  $("#print").onclick = () => {
    $("#paper").innerHTML =
      "<strong>MANIAC DUREN</strong><h1>Laporan reject manual</h1>" + scope + body;
    window.print();
  };
}
function backupMenu() {
  modal(
    "Cadangan data",
    `
    <p>${rows.length} catatan di browser ini. Ekspor berkala sebelum menghapus data browser atau berpindah perangkat.</p>
    <p>File berisi seluruh riwayat dan foto tanpa enkripsi. Simpan di tempat aman.</p>
    <div class="line"><button id="import">Pulihkan file</button><button id="export" class="primary" ${rows.length ? "" : "disabled"}>${icon("download")}Ekspor JSON</button></div>
    <input id="file" type="file" accept="application/json,.json" hidden>`,
  );
  const status = $("#modal-error");
  $("#export").onclick = async () => {
    try {
      const data = await db.backup();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(data)], { type: "application/json" }),
      );
      link.download = "Cadangan-reject-" + today() + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      status.textContent = "Cadangan gagal dibuat. Periksa penyimpanan.";
    }
  };
  $("#import").onclick = () => $("#file").click();
  $("#file").onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = "";
    try {
      const entries = readBackup(JSON.parse(await file.text()));
      if (!dialog.open || !status.isConnected) return;
      if (
        !(await confirm(
          "Pulihkan riwayat?",
          entries.length +
            " catatan dalam file. Hanya catatan baru yang ditambahkan. Data lama tetap tersimpan.",
          "Pulihkan",
        ))
      )
        return;
      const count = await db.restore(entries);
      await refresh(true);
      dialog.close();
      notify(count + " catatan ditambahkan.");
    } catch (error) {
      status.textContent =
        error instanceof SyntaxError ? "File JSON tidak terbaca." : error.message;
    }
  };
}
async function start() {
  for (const node of document.querySelectorAll("[data-icon]"))
    node.innerHTML = icon(node.dataset.icon);
  $("#theme").onclick = () =>
    theme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  let mode;
  try {
    mode = localStorage.getItem("md-rejectrecord-theme");
  } catch {
    /* Default dark */
  }
  theme(mode || "dark");
  branch.insertAdjacentHTML("beforeend", options(branches));
  $("#outputs").innerHTML = wasteOutputs
    .map(
      ({ key, label, unit }) => `
    <div class="line product">
      <label for="${key}">${label}</label>
      <label class="pill amount"><input id="${key}" name="${key}" maxlength="10" aria-label="${label}" inputmode="${unit === "pcs" ? "numeric" : "decimal"}" placeholder="0" autocomplete="off" disabled><span>${unit}</span></label>
      ${photoControl(key)}
    </div>`,
    )
    .join("");
  $("#reject-photo").innerHTML = photoControl("reject");
  field("date").max = today();
  field("date").value = today();
  $("#scanner").onsubmit = scan;
  scanner.onfocus = () => scanner.select();
  scanner.oninput = () => {
    if ($("#feedback").classList.contains("error")) feedback(scanTip);
  };
  scanner.onkeydown = (ev) => {
    if (ev.key === "Tab" && scanner.value.trim() && !ev.shiftKey) scan(ev);
  };
  form.onsubmit = save;
  branch.onchange = draft;
  form.oninput = (event) => {
    if (event.target.type === "file") return;
    if (event.target === field("date")) limitReceiptDate();
    $("#validation").textContent = "";
    preview();
    draft();
  };
  for (const box of form.querySelectorAll("[data-proof]")) {
    const key = box.dataset.proof;
    const input = $("input", box);
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = "";
      pending.add(key);
      input.disabled = true;
      delete photos[key];
      showPhoto(key);
      preview();
      draft();
      $("#validation").textContent = "";
      try {
        photos[key] = (await preparePhoto(file, "evidence")).photo;
      } catch (error) {
        $("#validation").textContent = error.message;
      } finally {
        pending.delete(key);
        input.disabled = !fruit.length;
        showPhoto(key);
        preview();
        draft();
      }
    };
  }
  $("#labels").onclick = (ev) => {
    if (pending.size || busy) return;
    const button = ev.target.closest("button");
    if (button?.id === "all") {
      modal(
        "Daftar barcode",
        `<div id="full-list">${labelsList(fruit, true)}</div>`,
        true,
      );
      $("#full-list").onclick = (event) => {
        const target = event.target.closest("[data-index]");
        if (target) {
          dialog.close();
          removeLabel(Number(target.dataset.index));
        }
      };
    } else if (button) removeLabel(Number(button.dataset.index));
  };
  $("#reset").onclick = async () => {
    if (
      !pending.size &&
      !busy &&
      (await confirm(
        "Kosongkan formulir?",
        "Scan, foto, dan isian yang belum disimpan akan dihapus. Riwayat tetap tersimpan.",
        "Kosongkan",
        true,
      ))
    )
      clearForm();
  };
  $("#search").oninput = historyList;
  $("#filter").onclick = () => showFilter();
  $("#report").onclick = showReport;
  $("#history").onclick = async (event) => {
    const id = event.target.closest("[data-id]")?.dataset.id;
    if (id)
      try {
        await detail(rows.find((r) => r.id === id));
      } catch (error) {
        notify(error.message);
      }
  };
  $("#backup").onclick = backupMenu;
  window.onafterprint = () => $("#paper").replaceChildren();
  drawScans();
  try {
    db = await openStorage();
    await refresh();
  } catch {
    db = null;
    feedback(
      "Penyimpanan lokal tidak tersedia. Izinkan data situs lalu muat ulang.",
      true,
    );
    return;
  }
  if (channel) channel.onmessage = () => refresh();
  if (rows.length) {
    branch.value = rows[0].branch;
    field("processor").value = rows[0].processor;
  }
  feedback(scanTip);
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey));
    if (saved) {
      branch.value = saved.branch;
      for (const [key, value] of Object.entries(saved.data)) {
        if (field(key)) field(key).value = value;
      }
      fruit = saved.fruit.map((x) => readLabel(x.barcode, x.grams));
      photos = saved.photos;
      for (const key of Object.keys(proofNames)) showPhoto(key);
      if (fruit.length) feedback("Draf dipulihkan. Periksa kembali sebelum menyimpan.");
      else field("date").value = today();
    }
  } catch {
    feedback("Draf tidak terbaca. Periksa kembali isian.", true);
  }
  limitReceiptDate();
  for (const id of ["add", "report", "filter", "backup"]) $("#" + id).disabled = false;
  drawScans();
  if (matchMedia("(pointer:fine)").matches) scanner.focus();
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/rejectrecord/sw.js", {
        scope: "/rejectrecord",
      });
      await navigator.serviceWorker.ready;
      $("#offline").textContent = "· Siap offline";
    } catch {
      $("#offline").textContent = "· Offline belum siap";
    }
  }
}
start();
