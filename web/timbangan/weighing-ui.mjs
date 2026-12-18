import { readyBarcodeInput } from "../../pos/perangkat/barcode-scanner.mjs";
import { bindBarcodeCamera } from "../../pos/perangkat/barcode-camera.mjs";
import { uiIcon } from "../../pos/ui/ui-icons.mjs";
import { duplicateLabel, kg, labelEntry, manualEntry, totals } from "./weighing.mjs";

const byId = (id) => document.getElementById(id);
const barcode = byId("barcode");
const weight = byId("weight");
const list = byId("list");
const status = byId("status");
const storageKey = "md-timbangan-v1";
const clock = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
let rows = [];
let manual = false;
let sum = { grams: 0, pieces: 0 };

for (const icon of document.querySelectorAll("[data-icon]"))
  icon.innerHTML = uiIcon(icon.dataset.icon);

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const button = byId("theme");
  button.innerHTML = uiIcon(dark ? "light" : "dark");
  button.title = dark ? "Mode terang" : "Mode gelap";
  button.setAttribute("aria-label", button.title);
}
setTheme(matchMedia("(prefers-color-scheme: dark)").matches);
byId("theme").onclick = () => setTheme(document.documentElement.dataset.theme !== "dark");

function feedback(message, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}

function focusInput() {
  if (manual) {
    weight.focus();
    weight.select();
  } else if (matchMedia("(pointer: fine)").matches) {
    readyBarcodeInput(barcode);
  }
}

function mode(useManual) {
  manual = useManual;
  byId("labels").hidden = manual;
  byId("weights").hidden = !manual;
  byId("scan").setAttribute("aria-pressed", String(!manual));
  byId("manual").setAttribute("aria-pressed", String(manual));
  feedback(manual ? "Masukkan berat gabungan semua butir." : "Siap memindai barcode.");
  focusInput();
}
byId("scan").onclick = () => mode(false);
byId("manual").onclick = () => mode(true);

function ask(question, detail, action, proceed) {
  const dialog = byId("confirm");
  byId("question").textContent = question;
  byId("detail").textContent = detail;
  byId("accept").textContent = action;
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "ok") proceed();
    focusInput();
  };
  dialog.showModal();
}

function update() {
  const display = byId("total");
  display.textContent = kg(sum.grams);
  display.parentElement.classList.toggle("long", sum.grams >= 100000);
  display.parentElement.classList.toggle("large-total", sum.grams >= 1000000);
  byId("pieces").textContent = sum.pieces.toLocaleString("id-ID");
  byId("last").textContent = rows.length ? kg(rows.at(-1).grams) : "—";
  byId("empty").hidden = rows.length > 0;
  list.hidden = !rows.length;
  byId("reset").disabled = !rows.length;
  byId("download").disabled = !rows.length;
}

function persist() {
  try {
    if (rows.length) sessionStorage.setItem(storageKey, JSON.stringify(rows));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // A stale snapshot would revive deleted labels on the next reload.
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // Storage may be blocked altogether.
    }
    byId("storage").textContent =
      "Sesi belum tersimpan. Unduh hasil sebelum memuat ulang.";
  }
  update();
}

function renderRow(row) {
  const item = document.createElement("li");
  const title = row.barcode ? "Kode " + row.itemCode : "Manual";
  const time = clock.format(row.timestamp);
  const remove = document.createElement("button");
  remove.className = "square";
  remove.title = "Hapus";
  remove.setAttribute("aria-label", "Hapus " + title + " pukul " + time);
  remove.innerHTML = uiIcon("remove");
  remove.onclick = () =>
    ask(
      "Hapus hasil timbang?",
      title + " · " + kg(row.grams) + " kg · " + row.pieces + " butir",
      "Hapus",
      () => {
        rows.splice(rows.indexOf(row), 1);
        sum = totals(rows);
        item.remove();
        persist();
        feedback("Hasil timbang dihapus.");
      },
    );
  const info = document.createElement("div");
  info.textContent = title;
  const when = document.createElement("small");
  when.textContent = time;
  info.append(" ", when);
  const code = document.createElement("small");
  code.textContent = row.barcode || "Input manual";
  info.append(code);
  const value = document.createElement("div");
  value.textContent = kg(row.grams) + " kg";
  const count = document.createElement("small");
  count.textContent = row.pieces + " butir";
  value.append(count);
  item.append(info, value, remove);
  list.prepend(item);
}

function add(entry) {
  try {
    const next = totals([sum, entry]);
    const commit = () => {
      rows.push(entry);
      sum = next;
      renderRow(entry);
      list.scrollTop = 0;
      persist();
      if (entry.barcode) barcode.value = "";
      else byId("weights").reset();
      feedback(kg(entry.grams) + " kg ditambahkan · " + entry.pieces + " butir");
      focusInput();
    };
    if (duplicateLabel(rows, entry)) {
      ask(
        "Label 13 digit yang sama",
        "Kode dan berat ini sudah ditimbang. Tambah " +
          kg(entry.grams) +
          " kg untuk butir lain?",
        "Tambah",
        commit,
      );
    } else commit();
  } catch (error) {
    feedback(error.message, true);
    focusInput();
    if (entry.barcode) barcode.select();
  }
}

function scan(value) {
  try {
    add(labelEntry(value));
  } catch (error) {
    feedback(error.message, true);
    focusInput();
    barcode.select();
  }
}
byId("labels").onsubmit = (event) => {
  event.preventDefault();
  scan(barcode.value);
};
// Keyboard scanners commonly send Enter or Tab. Leave ordinary Tab navigation alone.
barcode.onkeydown = (event) => {
  if (
    event.key === "Tab" &&
    !event.shiftKey &&
    /^(?:21\d{11}|92\d{24})$/.test(barcode.value.trim())
  ) {
    event.preventDefault();
    scan(barcode.value);
  }
};
byId("weights").onsubmit = (event) => {
  event.preventDefault();
  try {
    add(manualEntry(weight.value, byId("quantity").value));
  } catch (error) {
    feedback(error.message, true);
  }
};

const reader = byId("reader");
const camera = byId("camera");
if (!navigator.mediaDevices?.getUserMedia) camera.hidden = true;
camera.onclick = () => {
  reader.showModal();
  const control = bindBarcodeCamera(reader, {
    camera: reader.querySelector(".primary"),
    preview: reader.querySelector(".preview"),
    status: reader.querySelector("p"),
    onCode(value) {
      reader.close();
      barcode.value = value;
      scan(value);
    },
  });
  control.start();
};
reader.querySelector(".square").onclick = () => reader.close();

byId("reset").onclick = () =>
  ask(
    "Mulai sesi baru?",
    "Semua hasil timbang di tab ini akan dihapus. Unduh dahulu jika ingin menyimpannya.",
    "Mulai baru",
    () => {
      rows = [];
      sum = totals(rows);
      list.replaceChildren();
      byId("labels").reset();
      byId("weights").reset();
      persist();
      mode(false);
    },
  );

byId("download").onclick = () => {
  const table = [
    ["Waktu", "Kode barang", "Barcode", "Butir", "Berat (kg)"],
    ...rows.map((row) => [
      new Date(row.timestamp).toLocaleString("id-ID"),
      row.itemCode || "Manual",
      row.barcode || "",
      row.pieces,
      kg(row.grams).replaceAll(".", ""),
    ]),
    ["Total", "", "", sum.pieces, kg(sum.grams).replaceAll(".", "")],
  ];
  const csv = "\ufeff" + table.map((line) => line.join(";")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "Timbangan-" + Date.now() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  focusInput();
};

mode(false);
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
  rows = saved.map(({ timestamp, barcode, grams, pieces }) => {
    if (
      !Number.isSafeInteger(timestamp) ||
      !Number.isFinite(new Date(timestamp).getTime())
    )
      throw Error();
    return barcode
      ? labelEntry(barcode, timestamp)
      : manualEntry(grams / 1000, pieces, timestamp);
  });
  sum = totals(rows);
  for (const row of rows) renderRow(row);
  update();
} catch {
  rows = [];
  byId("storage").textContent =
    "Sesi tidak dapat dipulihkan. Unduh hasil sebelum menutup tab.";
}
