import {
  addPayment,
  backupFile,
  balance,
  dateLabel,
  day,
  isWeight,
  kg,
  manualEntry,
  methods,
  moneyInput,
  newRecord,
  pieceCount,
  quantity,
  restoreFile,
  rupiah,
  subtotal,
  thousandths,
  titles,
  totals,
  units,
} from "./records.mjs";
import { openStore, recoverSession } from "./storage.mjs";
import { documentPdf } from "./documents-pdf.mjs";

const $ = (selector, scope = document) => scope.querySelector(selector);
const workspace = $("#workspace"),
  modal = $("#modal"),
  ask = $("#ask"),
  nav = $("nav");
const mobile = matchMedia("(max-width: 790px)");
const clock = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Jakarta",
});
const symbols = {
  scale:
    "M3 8h18l-3 3H6L3 8Zm4 3L4 21h16l-3-10M8 8a4 4 0 0 1 8 0M12 4l2-2M10 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0m2 0 1-1",
  invoice: "M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21V3Zm4 5h6m-6 4h6m-6 4h3",
  delivery:
    "M2 17V5h13v12H8m-4 0H2m13-9h4l3 5v4h-2m-5 0h1M4 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0m12 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 13h7",
  expense:
    "M20 8H5a2 2 0 0 1 0-4h13v4m-15-2v12a2 2 0 0 0 2 2h15V8m1 4h-5a2 2 0 0 0 0 4h5z",
  backup:
    "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0m0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  device: "M3 4h18v13H3zM8 21h8m-4-4v4",
  sun: "M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0m4-10v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  plus: "M5 12h14M12 5v14",
  close: "M6 6l12 12M6 18 18 6",
  trash: "M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7",
  download: "M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M12 3v12m-5-5 5 5 5-5",
  upload: "M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M12 15V3m-5 5 5-5 5 5",
  edit: "m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4",
  history: "M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  search: "M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0m12 5 6 6",
  check: "m4 12 5 5L20 6",
};
const icon = (key) =>
  `<svg aria-hidden="true" class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${symbols[key]}"/></svg>`;
const escape = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const options = (values, current) =>
  values
    .map((v) => `<option ${v === current ? "selected" : ""}>${escape(v)}</option>`)
    .join("");
const button = (name, label, symbol, cls = "") =>
  `<button type="button" class="${cls}" data-action="${name}">${icon(symbol)}${label}</button>`;
const square = (name, label, symbol) =>
  `<button type="button" class="square" aria-label="${label}" title="${label}" data-action="${name}">${icon(symbol)}</button>`;
function on(name, run, scope = workspace) {
  const el = $(`[data-action="${name}"]`, scope);
  if (el) el.onclick = () => safely(run);
}
function empty(symbol, title, message) {
  return `<div class="empty"><div class="illustration">${icon(symbol)}</div><h3>${title}</h3><p>${message}</p></div>`;
}
let store,
  kind = "scale",
  selected = null,
  filters = {},
  busy = false,
  timer;
const records = () => store.records.filter((r) => r.kind === kind);
const active = () => store.records.find((r) => r.kind === "scale" && !r.closed);
function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const control = $("#theme");
  control.innerHTML = icon(dark ? "sun" : "moon");
  control.title = dark ? "Mode terang" : "Mode gelap";
  control.setAttribute("aria-label", control.title);
}
setTheme(matchMedia("(prefers-color-scheme: dark)").matches);
$("#theme").onclick = () => setTheme(document.documentElement.dataset.theme !== "dark");
$("#backup").insertAdjacentHTML("afterbegin", icon("backup"));
$("#device").innerHTML = icon("device") + "Tersimpan di browser ini · Terpisah dari POS";

function notify(message, error = false) {
  clearTimeout(timer);
  const box = $("#message");
  (modal.open ? modal : document.body).append(box);
  box.classList.toggle("error", error);
  box.textContent = message;
  box.hidden = false;
  timer = setTimeout(() => (box.hidden = true), error ? 6500 : 3000);
}
function clearNotice() {
  $("#message").hidden = true;
  document.body.append($("#message"));
}
modal.addEventListener("close", () => {
  if (!modal.open) {
    if (modal.contains($("#message"))) clearNotice();
    modal.replaceChildren();
  }
});
async function safely(run) {
  try {
    await run();
  } catch (err) {
    notify(err.message, true);
  }
}
function pop(title, content) {
  clearNotice();
  modal.innerHTML = `<div class="heading"><h2 id="modal-title">${title}</h2>${square("close", "Tutup", "close")}</div>${content}`;
  on("close", () => modal.close(), modal);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function confirmAction(title, message, action) {
  ask.innerHTML = `<h2 id="ask-title">${escape(title)}</h2><p>${escape(message)}</p>
    <form method="dialog" class="row"><button value="cancel" autofocus>Batal</button><button value="ok" class="primary">${action}</button></form>`;
  ask.returnValue = "";
  ask.showModal();
  return new Promise(
    (resolve) => (ask.onclose = () => resolve(ask.returnValue === "ok")),
  );
}
function download(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
function pdf(doc) {
  download(documentPdf(doc), doc.number.replace(/[^a-zA-Z0-9_-]/g, "-") + ".pdf");
}
async function commit(next, message, after) {
  if (busy) return;
  busy = true;
  try {
    await store.save(next);
    store.records = next;
    if (modal.open) modal.close();
    clearNotice();
    after();
    notify(message);
  } finally {
    busy = false;
  }
}
function save(doc, message, after) {
  return commit([doc, ...store.records.filter((r) => r.id !== doc.id)], message, after);
}
function switchMenu(next) {
  clearNotice();
  kind = next;
  selected = null;
  filters = { query: "", status: "Semua", date: "" };
  nav
    .querySelectorAll("button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.menu === kind)));
  if (kind === "scale") renderScale();
  else renderDocuments();
}
function summary(rows) {
  return Object.keys(titles)
    .map(
      (k) =>
        `<div class="split"><span>${titles[k]}</span><b>${rows.filter((r) => r.kind === k).length}</b></div>`,
    )
    .join("");
}
async function backup() {
  const latest = await store.snapshot();
  pop(
    "Cadangan data",
    `<p>Data hanya tersimpan di browser ini. Ekspor sebelum menghapus data browser atau berpindah perangkat. Simpan file di tempat aman.</p>
    <div class="summary">${summary(latest)}</div>
    ${button("export", "Ekspor JSON", "download", "primary wide")}
    ${button("restore", "Pulihkan dari file", "upload", "wide")}
    <input type="file" accept=".json,application/json" hidden id="import-file"/>
    <div id="preview"></div>`,
  );
  on(
    "export",
    async () =>
      download(
        new Blob([backupFile(await store.snapshot())], { type: "application/json" }),
        "Manual-Backup-" + day() + "-" + Date.now() + ".json",
      ),
    modal,
  );
  const input = $("#import-file"),
    preview = $("#preview");
  on(
    "restore",
    () => {
      input.value = "";
      input.click();
    },
    modal,
  );
  input.onchange = () =>
    safely(async () => {
      preview.replaceChildren();
      const file = input.files[0];
      if (!file) return;
      const next = restoreFile(await file.text());
      if (!input.isConnected || file !== input.files[0]) return;
      if (!next.length)
        throw Error("File cadangan kosong. Data saat ini tetap tersimpan.");
      preview.innerHTML = `<h3>${escape(file.name)}</h3><div class="summary">${summary(next)}</div>
      <p>Isi file akan menggantikan seluruh data di browser ini. Ekspor data sekarang terlebih dahulu jika masih diperlukan.</p>
      ${button("apply", "Pulihkan data", "history", "primary wide")}`;
      preview.scrollIntoView({ block: "nearest" });
      on(
        "apply",
        async () => {
          if (
            await confirmAction(
              "Ganti seluruh data lokal?",
              next.length +
                " dokumen dari file akan menggantikan " +
                latest.length +
                " dokumen saat ini.",
              "Pulihkan",
            )
          )
            await commit(next, "Data berhasil dipulihkan.", () => switchMenu(kind));
        },
        preview,
      );
    });
}

function scaleRows(doc, editable = false) {
  return `<ol>${doc.rows
    .map(
      (
        r,
        i,
      ) => `<li><div><b>${escape(r.name || "Timbang " + (i + 1))}</b><small>${clock.format(r.timestamp)} WIB · ${r.pieces.toLocaleString("id-ID")} butir</small></div>
    <strong>${kg(r.grams)} kg</strong>${editable ? square("remove-" + i, "Hapus timbang " + (i + 1), "trash") : ""}</li>`,
    )
    .reverse()
    .join("")}</ol>`;
}
function scaleHistory() {
  const docs = records();
  pop(
    "Riwayat timbang",
    `<div class="listing">${docs
      .map((doc) => {
        const sum = totals(doc.rows);
        return `<button data-action="${doc.id}"><span>${escape(doc.number)}<small>${dateLabel(doc.date)}${doc.closed ? "" : " · Aktif"}</small></span><span>${kg(sum.grams)} kg<small>${sum.pieces} butir</small></span></button>`;
      })
      .join("")}</div>`,
  );
  for (const doc of docs)
    on(
      doc.id,
      () => {
        pop(
          escape(doc.number),
          `<p>${dateLabel(doc.date)} · ${kg(totals(doc.rows).grams)} kg · ${totals(doc.rows).pieces} butir</p>${scaleRows(doc)}<div class="row">${button("back", "Riwayat", "history")}${button("pdf", "Unduh PDF", "download", "primary")}</div>`,
        );
        on("back", scaleHistory, modal);
        on("pdf", () => pdf(doc), modal);
      },
      modal,
    );
}
function renderScale(product = "") {
  const doc = active(),
    rows = doc?.rows || [],
    sum = totals(rows);
  workspace.innerHTML = `<section class="panel scale" aria-label="Timbang barang">
    <div class="display">
      <div class="dial">Total berat<div class="reading ${sum.grams >= 100000 ? "long" : ""} ${sum.grams >= 1000000 ? "large-total" : ""}"><strong>${kg(sum.grams)}</strong> kg</div></div>
      <dl><div><dt>Jumlah</dt><dd><b>${sum.pieces.toLocaleString("id-ID")}</b> butir</dd></div>
      <div><dt>Timbang terakhir</dt><dd><b>${rows.length ? kg(rows.at(-1).grams) : "—"}</b> kg</dd></div></dl>
    </div>
    <form id="weights" class="controls stack" autocomplete="off">
      <label>Nama barang <small>(opsional)</small><input name="product" placeholder="Contoh: Monthong" maxlength="80" value="${escape(product)}"/></label>
      <div class="row"><label>Berat total (kg)<input name="weight" inputmode="decimal" placeholder="0,000" required/></label>
      <label>Jumlah (butir)<input name="pieces" inputmode="numeric" value="1" required/></label></div>
      <button class="primary" type="submit">${icon("plus")}Tambah</button>
    </form></section>
    <section class="panel history">
      <div class="heading"><h2>Hasil timbang</h2>${button("pdf", "Unduh PDF", "download", "pill")}</div>
      ${doc ? scaleRows(doc, true) : empty("scale", "Belum ada hasil timbang", "Masukkan berat dan jumlah butir untuk memulai sesi.")}
      <div class="row tools">${button("history", "Riwayat", "history")}${button("new", "Sesi baru", "plus")}</div>
    </section>`;
  const form = $("#weights");
  $('[data-action="pdf"]').disabled = !doc;
  $('[data-action="new"]').disabled = !doc;
  $('[data-action="history"]').disabled = !records().length;
  on("pdf", () => pdf(doc));
  on("history", scaleHistory);
  on("new", async () => {
    if (
      await confirmAction(
        "Mulai sesi baru?",
        "Sesi ini tetap tersimpan di Riwayat timbang.",
        "Mulai baru",
      )
    )
      await save({ ...doc, closed: true }, "Sesi tersimpan di Riwayat.", () =>
        renderScale(),
      );
  });
  rows.forEach((r, i) =>
    on("remove-" + i, async () => {
      if (
        !(await confirmAction(
          "Hapus hasil timbang?",
          kg(r.grams) + " kg · " + r.pieces + " butir",
          "Hapus",
        ))
      )
        return;
      const next = store.records.filter((a) => a.id !== doc.id);
      if (rows.length > 1)
        next.unshift({ ...doc, rows: rows.filter((_, index) => index !== i) });
      await commit(next, "Hasil timbang dihapus.", () =>
        renderScale(form.elements.product.value),
      );
    }),
  );
  form.onsubmit = (event) => {
    event.preventDefault();
    safely(async () => {
      const f = form.elements;
      const entry = manualEntry(f.weight.value, f.pieces.value, f.product.value);
      const current = doc || { ...newRecord("scale", store.records), closed: false };
      await save(
        { ...current, rows: [...rows, entry] },
        kg(entry.grams) + " kg ditambahkan.",
        () => {
          renderScale(entry.name);
          $('#weights input[name="weight"]').focus({ preventScroll: true });
        },
      );
    });
  };
}

const paymentStatus = (doc) => {
  const { status, due, paid } = balance(doc);
  return `<span class="badge ${!due ? "paid" : paid ? "partial" : ""}">${status}</span>`;
};
const field = (label, name, value = "", attrs = "", size = 80) =>
  `<label>${label}<input name="${name}" value="${escape(value)}" maxlength="${size}" ${attrs}/></label>`;
const select = (label, name, values, current) =>
  `<label>${label}<select name="${name}">${options(values, current)}</select></label>`;
const amountField = (label, name, value) =>
  field(
    label,
    name,
    value?.toLocaleString("id-ID"),
    'inputmode="numeric" placeholder="0" required',
    25,
  );
const dayField = (date) =>
  field(
    "Tanggal",
    "date",
    date,
    'type="date" required min="0001-01-01" max="9999-12-31"',
  );
const methodField = (method) => select("Metode", "method", methods, method);
const moneyRow = (label, value) =>
  `<div class="split"><span>${label}</span><b>${rupiah(value)}</b></div>`;

function renderDocuments() {
  const invoice = kind === "invoice";
  workspace.innerHTML = `<section class="panel ledger">
    <div class="heading"><h2>${titles[kind]}</h2>${button("create", "Baru", "plus", "primary pill")}</div>
    <div class="filters">
      <div class="search">${icon("search")}<input type="search" aria-label="Cari dokumen" placeholder="${kind === "expense" ? "Cari pengeluaran" : "Cari nama atau nomor"}" value="${escape(filters.query)}"></div>
      ${invoice ? `<select aria-label="Status pembayaran">${options(["Semua", "Belum bayar", "Sebagian", "Lunas"], filters.status)}</select>` : `<input type="date" aria-label="Filter tanggal" value="${escape(filters.date)}"/>`}
    </div>
    <div id="stats"></div><div class="listing" id="records"></div>
    </section><section id="details" class="panel"></section>`;
  on("create", () => editor());
  $('.filters input[type="search"]').oninput = (e) => {
    filters.query = e.target.value;
    renderList();
  };
  $(".filters select,.filters input[type=date]").onchange = (e) => {
    if (invoice) filters.status = e.target.value;
    else filters.date = e.target.value;
    renderList();
  };
  renderList();
  if (!mobile.matches) {
    if (selected) detail(selected);
    else if (!records().length) editor();
    else
      $("#details").innerHTML = empty(
        kind,
        "Pilih dokumen",
        "Pilih dari daftar untuk melihat detail atau buat dokumen baru.",
      );
  }
}
function renderList() {
  const all = records();
  const docs = all.filter((d) => {
    if (filters.status !== "Semua" && balance(d).status !== filters.status) return false;
    if (filters.date && filters.date !== d.date) return false;
    return [
      d.number,
      d.customer,
      d.address,
      d.reference,
      d.category,
      d.note,
      ...(d.kind === "expense" ? [] : d.items.map((i) => i.name)),
    ]
      .join(" ")
      .toLowerCase()
      .includes(filters.query.trim().toLowerCase());
  });
  $("#stats").innerHTML =
    kind === "delivery"
      ? `<p>${docs.length} surat jalan</p>`
      : moneyRow(
          kind === "invoice" ? "Sisa tagihan" : "Total pengeluaran",
          docs.reduce((s, d) => s + (kind === "invoice" ? balance(d).due : d.amount), 0),
        );
  const list = $("#records");
  list.innerHTML =
    docs
      .map((d) => {
        const invoice = kind === "invoice";
        const right = invoice
          ? rupiah(balance(d).total)
          : kind === "expense"
            ? rupiah(d.amount)
            : d.items.length + " barang";
        const subtitle = invoice
          ? paymentStatus(d)
          : escape(d.kind === "expense" ? d.method : d.reference || "");
        return `<button data-action="${d.id}" aria-pressed="${selected?.id === d.id}"><span>${escape(d.customer || d.category)}
      <small>${escape(d.number)}</small><small>${dateLabel(d.date)}</small></span><span>${right}<small>${subtitle}</small></span></button>`;
      })
      .join("") ||
    empty(
      kind,
      all.length ? "Tidak ada hasil" : "Belum ada " + titles[kind].toLowerCase(),
      all.length
        ? "Ubah pencarian atau filter."
        : "Pilih Baru untuk membuat catatan pertama.",
    );
  for (const d of docs)
    on(
      d.id,
      () => {
        selected = d;
        renderList();
        detail(d);
      },
      list,
    );
}
function content(title, html) {
  if (mobile.matches || modal.open) {
    pop(title, html);
    return modal;
  }
  const panel = $("#details");
  if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start" });
  panel.innerHTML = `<div class="heading"><h2>${title}</h2></div>${html}`;
  return panel;
}
function showRecord(doc) {
  selected = doc;
  filters = { query: "", status: "Semua", date: "" };
  renderDocuments();
  if (mobile.matches) detail(doc);
  else if (workspace.getBoundingClientRect().top < 0)
    workspace.scrollIntoView({ block: "start" });
}

function editor(existing, source) {
  const type = kind,
    invoice = type === "invoice",
    expense = type === "expense";
  const doc = existing || newRecord(type, store.records);
  const data = source || doc;
  const title = (existing ? "Edit " : "Buat ") + titles[type].toLowerCase();
  const scope = content(
    title,
    `<form class="stack" id="editor" autocomplete="off">
    <div class="row">${field("Nomor", "number", doc.number, "required", 40)}${dayField(doc.date)}</div>
    ${
      expense
        ? `
      ${field("Kategori", "category", doc.category, 'placeholder="Contoh: Transportasi" required', 60)}
      <div class="row">${amountField("Nominal (Rp)", "amount", doc.amount)}${methodField(doc.method)}</div>`
        : `
      ${field(invoice ? "Pelanggan" : "Penerima", "customer", data.customer, "required", 100)}
      ${field(invoice ? "Alamat (opsional)" : "Alamat tujuan", "address", data.address, invoice ? "" : "required", 240)}
      ${
        invoice
          ? ""
          : `<div class="row">${field("Pengemudi", "driver", doc.driver)}${field("Kendaraan", "vehicle", doc.vehicle, 'placeholder="Nomor polisi"', 40)}</div>
        ${field("Referensi invoice", "reference", source?.number || doc.reference, "", 40)}`
      }
      <div class="split"><h3>Barang</h3>${button("add", "Tambah barang", "plus", "pill")}</div>
      <div id="items"></div>`
    }
    <label>${expense ? "Keterangan" : "Catatan (opsional)"}<textarea name="note" rows="2" maxlength="300" ${expense ? "required" : ""}>${escape(doc.note)}</textarea></label>
    ${invoice ? '<div id="calculation" aria-live="polite"></div>' : ""}
    <div class="row">${existing || selected || source ? '<button type="button" data-action="cancel">Batal</button>' : ""}
    <button class="primary" type="submit">${icon("check")}Simpan</button></div>
  </form>`,
  );
  const form = $("#editor", scope),
    list = $("#items", form);
  function lineAmounts(group) {
    const qty = thousandths($('[name="qty"]', group).value);
    return invoice
      ? { qty, price: moneyInput($('[name="price"]', group).value) }
      : { qty };
  }
  function parseLine(group) {
    const item = {
      name: $('[name="item"]', group).value.trim(),
      unit: $('[name="unit"]', group).value,
      ...lineAmounts(group),
    };
    if (invoice && isWeight(item.unit)) {
      const count = $('[name="pieces"]', group).value.trim();
      if (count) item.pieces = pieceCount(count);
    }
    return item;
  }
  function calculate() {
    if (!invoice) return;
    let total = 0,
      valid = true;
    for (const group of list.children) {
      const sum = $("output", group);
      try {
        const line = subtotal(lineAmounts(group));
        total += line;
        sum.textContent = rupiah(line);
      } catch {
        sum.textContent = "—";
        valid = false;
      }
    }
    $("#calculation", form).innerHTML = valid
      ? moneyRow("Total invoice", total)
      : "<p>Isi kuantitas dan harga satuan.</p>";
  }
  function addLine(item = {}) {
    const group = document.createElement("div");
    group.className = "line";
    group.innerHTML = `<div class="row">${field("Nama barang", "item", item.name, 'required placeholder="Contoh: Monthong"')}${square("remove", "Hapus barang", "trash")}</div>
      <div class="row inputs">${field('<span class="qty-label">Kuantitas</span>', "qty", item.qty ? String(item.qty / 1000).replace(".", ",") : "", 'inputmode="decimal" required placeholder="0"')}
      ${select("Satuan", "unit", units, item.unit)}
      ${invoice ? field("Butir", "pieces", item.pieces, 'inputmode="numeric" placeholder="Opsional"') : ""}
      ${invoice ? amountField("Harga satuan (Rp)", "price", item.price) : ""}</div>${invoice ? "<output></output>" : ""}`;
    if (invoice) {
      const unit = $('[name="unit"]', group);
      const pieces = $('[name="pieces"]', group);
      const syncUnit = () => {
        const weighed = isWeight(unit.value);
        $(".qty-label", group).textContent = weighed ? "Berat" : "Kuantitas";
        pieces.disabled = !weighed;
        pieces.closest("label").hidden = !weighed;
      };
      unit.oninput = syncUnit;
      syncUnit();
    }
    list.append(group);
    on(
      "remove",
      () => {
        if (list.children.length === 1) throw Error("Minimal satu barang diperlukan.");
        group.remove();
        calculate();
      },
      group,
    );
    calculate();
    return group;
  }
  if (!expense) {
    for (const item of data.items || [{}]) addLine(item);
    on("add", () => $("input", addLine()).focus(), form);
    form.oninput = calculate;
  }
  on(
    "cancel",
    () => {
      if (existing) detail(existing);
      else if (modal.open) modal.close();
      else renderDocuments();
    },
    form,
  );
  form.onsubmit = (event) => {
    event.preventDefault();
    safely(async () => {
      const fields = new FormData(form);
      const get = (name) => fields.get(name).trim();
      const updated = {
        ...doc,
        number: get("number"),
        date: get("date"),
        note: get("note"),
      };
      if (expense) {
        Object.assign(updated, {
          amount: moneyInput(get("amount")),
          method: get("method"),
          category: get("category"),
        });
      } else {
        Object.assign(updated, {
          customer: get("customer"),
          address: get("address"),
          items: Array.from(list.children, parseLine),
        });
        if (invoice) {
          updated.payments = doc.payments || [];
          balance(updated);
        } else
          Object.assign(updated, {
            driver: get("driver"),
            vehicle: get("vehicle"),
            reference: get("reference"),
          });
      }
      await save(updated, titles[type] + " tersimpan.", () => showRecord(updated));
    });
  };
}

function detail(doc) {
  const invoice = doc.kind === "invoice",
    expense = doc.kind === "expense";
  const sum = invoice ? balance(doc) : null;
  const meta = (label, value) =>
    value ? `<p><b>${label}</b> · ${escape(value)}</p>` : "";
  const scope = content(
    escape(doc.number),
    `<div class="stack">
    <div class="split"><p>${dateLabel(doc.date)}</p><div class="row">${square("edit", "Edit", "edit")}${button("pdf", "Unduh PDF", "download", "pill")}</div></div>
    <div class="identity"><h3>${escape(doc.customer || doc.category)}</h3>
    ${doc.address ? `<p>${escape(doc.address)}</p>` : ""}
    ${expense ? meta("Metode", doc.method) : doc.kind === "delivery" ? meta("Pengemudi", doc.driver) + meta("Kendaraan", doc.vehicle) + meta("Referensi", doc.reference) : ""}
    </div>
    ${
      expense
        ? moneyRow("Total pengeluaran", doc.amount)
        : `<div class="items">${doc.items
            .map(
              (i) => `
      <div class="split"><span>${escape(i.name)}${invoice ? `<small>${i.pieces ? i.pieces.toLocaleString("id-ID") + " butir · " : ""}${quantity(i)} × ${rupiah(i.price)}</small>` : ""}</span><b>${invoice ? rupiah(subtotal(i)) : quantity(i)}</b></div>`,
            )
            .join("")}</div>`
    }
    ${doc.note ? `<p class="note">${escape(doc.note)}</p>` : ""}
    ${
      invoice
        ? `
    <div class="summary"><div class="split"><h3>Pembayaran</h3>${paymentStatus(doc)}</div>
      ${moneyRow("Total invoice", sum.total)}${moneyRow("Dibayar", sum.paid)}${moneyRow("Sisa tagihan", sum.due)}
    </div>
    ${
      sum.due
        ? `<form class="stack" id="payment">
      <div class="row">${dayField(day())}${methodField()}</div>
      <div class="row">${amountField("Pembayaran (Rp)", "amount")}${button("full", "Isi sisa", "check")}</div>
      ${field("Catatan pembayaran (opsional)", "note", "", "", 300)}
      <button type="submit" class="primary">${icon("plus")}Catat pembayaran</button>
    </form>`
        : ""
    }
    <div class="items"><h3>Riwayat pembayaran</h3>${
      doc.payments.length
        ? doc.payments
            .map(
              (p) => `<div class="split">
      <span>${dateLabel(p.date)} · ${escape(p.method)}<small>${escape(p.note)}</small></span><b>${rupiah(p.amount)}</b></div>`,
            )
            .reverse()
            .join("")
        : "<p>Belum ada pembayaran.</p>"
    }</div>
    ${button("shipment", "Buat surat jalan", "delivery")}`
        : ""
    }
    ${!sum?.paid ? button("delete", "Hapus " + titles[doc.kind].toLowerCase(), "trash", "danger") : ""}
    </div>`,
  );
  on("edit", () => editor(doc), scope);
  on("pdf", () => pdf(doc), scope);
  on(
    "delete",
    async () => {
      if (
        await confirmAction(
          "Hapus dokumen?",
          doc.number + " akan dihapus dari perangkat ini.",
          "Hapus",
        )
      ) {
        await commit(
          store.records.filter((r) => r.id !== doc.id),
          "Dokumen dihapus.",
          () => switchMenu(doc.kind),
        );
      }
    },
    scope,
  );
  if (!invoice) return;
  on(
    "shipment",
    () => {
      if (modal.open) modal.close();
      switchMenu("delivery");
      editor(null, doc);
    },
    scope,
  );
  if (!sum.due) return;
  const form = $("#payment", scope);
  on(
    "full",
    () => {
      form.elements.amount.value = sum.due.toLocaleString("id-ID");
    },
    form,
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    safely(async () => {
      const f = form.elements;
      const payment = {
        date: f.date.value,
        method: f.method.value,
        amount: moneyInput(f.amount.value),
        note: f.note.value.trim(),
      };
      const updated = addPayment(doc, payment);
      if (
        !(await confirmAction(
          "Catat pembayaran?",
          doc.number +
            " · " +
            doc.customer +
            " · " +
            rupiah(payment.amount) +
            " (" +
            payment.method +
            "). Sisa tagihan " +
            rupiah(balance(updated).due) +
            ".",
          "Simpan",
        ))
      )
        return;
      await save(
        updated,
        balance(updated).due ? "Pembayaran tersimpan." : "Invoice lunas.",
        () => showRecord(updated),
      );
    });
  };
}
async function init() {
  store = await openStore();
  let failedRecovery = false;
  try {
    await recoverSession(store);
  } catch {
    failedRecovery = true;
  }
  nav.innerHTML = Object.entries(titles)
    .map(([key, label]) => `<button data-menu="${key}">${icon(key)}${label}</button>`)
    .join("");
  nav.hidden = false;
  nav.onclick = (e) => {
    const next = e.target.closest("button")?.dataset.menu;
    if (next && next !== kind && !busy) {
      if (modal.open) modal.close();
      switchMenu(next);
    }
  };
  $("#backup").disabled = false;
  $("#backup").onclick = () => safely(backup);
  switchMenu("scale");
  if (failedRecovery) notify("Sesi dari halaman lama belum dapat dipulihkan.", true);
  mobile.onchange = () => {
    if (kind !== "scale" && !modal.open && !$("#editor")) renderDocuments();
  };
}
init().catch(() => {
  workspace.textContent =
    "Data lokal tidak bisa dibuka. Periksa izin penyimpanan browser lalu muat ulang.";
  $("#device").textContent = "Penyimpanan tidak tersedia";
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/manualbackup/sw.js", { scope: "/manualbackup" })
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      $("#offline").innerHTML = icon("check") + "Siap offline";
    })
    .catch(() => {
      $("#offline").textContent = "Belum siap offline";
    });
}
