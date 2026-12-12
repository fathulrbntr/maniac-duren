import { pageActions } from "../sistem/supply-session-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { fruitLot } from "../inventory/fruit-stock.mjs";
import { listFilter, listSearch, recordFacts, uploadField } from "../ui/workflow-ui.mjs";
import { matchesSearchWords } from "../produk/product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { progressBadge } from "../ui/progress-ui.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import {
  attachFruitScanSelection,
  attachRejectFruitScanSelection,
  rejectScanFields,
} from "./fruit-scan-selection.mjs";
import { escape as e, num, money, today, id } from "../sistem/core.mjs";
import { bindEvidence } from "./waste-evidence.mjs";
import { wasteOutputProducts } from "./waste-products.mjs";
import {
  rejectLots,
  rejectCauses,
  lossCauses,
  rejectKinds,
  fleshProduct,
  rejectOutputPreview,
  coralCostRatio,
} from "./reject-flow.mjs";
const field = (label, body) => `<label class="field">${label}${body}</label>`;
const input = (name, extra = "") =>
  `<input name="${name}" type="number" min="0.000001" step="0.000001" required ${extra}>`;
const proof = (key, label, requirement = "") =>
  field(
    label + requirement,
    `${uploadField("Unggah foto bukti", `accept="image/jpeg,image/png,image/webp" data-proof-file="${key}"`)}<small data-proof-status="${key}">Ambil atau pilih foto bukti</small><img data-proof-preview="${key}" alt="Pratinjau ${e(label)}" hidden>`,
  );
const lookup = (s, key, value) => s[key]?.find((x) => x.id === value)?.name || "—";
const lotLabel = (s, l) =>
  `${lookup(s, "products", l.productId)} · ${lookup(s, "suppliers", l.supplierId)} · ${l.date} · ${l.id.slice(0, 8)} · ${num(l.kg ?? l.qty)} ${l.kg !== undefined ? "kg / " + l.pieces + " butir" : l.unit}`;
const options = (rows) =>
  rows
    .map(([value, label]) => `<option value="${e(value)}">${e(label)}</option>`)
    .join("");
const can = (s, p) => !s.access || s.access[p];
const action = (op, label, lot = "", disabled = false) =>
  `<button type="button" data-reject-op="${op}" data-lot="${e(lot)}" ${disabled ? "disabled" : ""}>${label}</button>`;
const rows = (s) =>
  [
    ...(s.rejectRecords || []),
    ...(s.wasteRuns || [])
      .filter((w) => !(s.rejectRecords || []).some((r) => r.id === w.id))
      .map((w) => ({ ...w, kind: "legacy" })),
  ].sort(
    (a, b) =>
      (b.createdAt || b.date).localeCompare(a.createdAt || a.date) ||
      b.id.localeCompare(a.id),
  );
function rejectProgress(lot, originalKg) {
  if (!lot) return "done"; // Depleted lots can be absent from the stock list.
  if (lot.kg <= 0) return "done";
  return lot.kg < originalKg ? "active" : "pending";
}

function waitingList(s, waiting, ready) {
  const kg = waiting.reduce((sum, lot) => sum + lot.kg, 0);
  const pieces = waiting.reduce((sum, lot) => sum + lot.pieces, 0);
  return `<p class="reject-stock-total"><strong>${num(pieces)} butir · ${num(kg)} kg</strong><small>Stok reject yang sudah dipisahkan dari stok jual.</small></p>
    <div data-list-rows="reject-waiting">${waiting
      .map((lot) => {
        const progress = rejectProgress(lot, lot.receivedKg);
        return `<article class="reject-lot">
        <div class="reject-record-line"><strong>${e(lookup(s, "products", lot.productId))}</strong><b>${num(lot.kg)} kg</b></div>
        <div class="reject-record-line"><small>${e(lookup(s, "suppliers", lot.supplierId))} · ${e(lot.date)}</small><small>${num(lot.pieces)} butir</small></div>
        <div class="reject-record-line"><small>Batch ${e(lot.id.slice(0, 8))}</small>${progressBadge(progress)}</div>
        <div class="reject-row-actions">${action("process", "Olah batch", lot.id, !ready)}${action("loss", "Catat buah dibuang", lot.id, !ready)}</div></article>`;
      })
      .join("")}</div>`;
}

export function wastePage(s, store) {
  const ready = s.rejectFlowVersion >= 63 && can(s, "waste"),
    waiting = rejectLots(s, store, "process"),
    hasFruit = waiting.length > 0 || rejectLots(s, store, "mark").length > 0,
    count = rows(s).filter((r) => !store || r.storeId === store).length;
  const canOpenReport =
    can(s, "trace") || (can(s, "reports") && (can(s, "finance") || can(s, "waste")));
  const more = [
    ready &&
      rejectLots(s, store, "coral").length &&
      action("coral", "Olah Coral menjadi daging"),
    ready &&
      rejectLots(s, store, "loss").length &&
      action("loss", "Catat barang dibuang"),
  ]
    .filter(Boolean)
    .join("");
  return `<section class="reject-workspace"><div class="reject-desk">
    <section class="panel reject-intake">
      <div class="reject-heading"><h2><span>1</span> Scan buah reject</h2>${more ? pageActions(more, "Tindakan stok lainnya") : ""}</div>
      <div data-reject-scan>${rejectScanFields(ready && hasFruit)}</div>
      ${!(s.rejectFlowVersion >= 63) ? '<p class="notice">Pembaruan database Reject & Waste 063 belum terpasang. Riwayat tetap dapat dibaca.</p>' : !ready ? '<p class="muted">Akun ini hanya dapat melihat riwayat.</p>' : !store ? '<p class="muted">Pilih cabang untuk mulai mengolah buah.</p>' : !hasFruit ? '<p class="muted">Belum ada stok buah untuk diolah di cabang ini.</p>' : ""}
    </section>
    ${ready && store ? processingPanel(s, store) : ""}
    <div class="reject-side">
    ${waiting.length ? `<details class="panel reject-waiting"><summary>Batch menunggu diolah (${num(waiting.length)})</summary>${waitingList(s, waiting, ready)}</details>` : ""}
    <section class="panel reject-register" aria-label="Riwayat reject">
      <div class="reject-heading"><h2>Riwayat reject</h2>${canOpenReport ? '<button type="button" class="link" data-view="reports" data-open-report="batches">Laporan batch supplier</button>' : ""}</div>
      <div ${count ? "" : "hidden"}>${listFilter(listSearch('<input id="reject-history-search" type="search" placeholder="Cari produk, supplier, atau pengolah…" aria-label="Cari riwayat reject">'), `<label class="filter-field">Jenis pencatatan<select id="reject-history-kind"><option value="">Semua proses</option>${options(Object.entries({ ...rejectKinds, legacy: "Olahan lama" }))}</select></label><label class="filter-field">Status pencatatan<select id="reject-history-state"><option value="">Semua status</option><option value="active">Aktif</option><option value="void">Dibatalkan</option></select></label>`)}</div>
      <div id="reject-history" data-list-rows="reject-history"></div><div class="reject-pagination" hidden><button id="reject-history-prev" type="button">Sebelumnya</button><span id="reject-history-count"></span><button id="reject-history-next" type="button">Berikutnya</button></div>
    </section></div></div></section>`;
}
function processingPanel(s, store) {
  const specs = wasteOutputProducts(s, ""),
    showCosts = can(s, "finance");
  return `<section class="panel reject-processing">
    <div class="reject-heading"><h2 data-process-title>Proses reject</h2><button type="button" data-clear-reject aria-label="Batalkan proses reject" hidden>${uiIcon("close")}</button></div>
    <p class="reject-context muted">Pengolah <strong>${e(s.me?.name || "Akun login")}</strong> · ${e(lookup(s, "stores", store))} · ${today()}</p>
    <form data-reject-form>
    <fieldset data-reject-fields class="reject-flow-fields" disabled>
      <fieldset data-reject-outputs class="reject-output-fieldset" disabled><legend><span>2</span> Catat hasil olahan</legend>
        <div class="reject-output-grid">${specs
          .map(
            (spec) => `<div class="reject-output-card">
          <label for="reject-${spec.key}" data-output-name="${spec.key}">${spec.label}</label>
          <div class="reject-quantity"><input id="reject-${spec.key}" name="${spec.key}_qty" type="number" min="0" step="${spec.unit === "kg" ? "0.000001" : "1"}" inputmode="${spec.unit === "kg" ? "decimal" : "numeric"}" value="0" aria-describedby="reject-unit-${spec.key}" required><span id="reject-unit-${spec.key}">${spec.unit}</span></div>
          <small data-output-error="${spec.key}" class="error"></small><small data-output-cost="${spec.key}" ${showCosts ? "" : "hidden"}></small>
        </div>`,
          )
          .join("")}</div>
        <div class="reject-completion-summary"><p data-reject-preview role="status"></p><p data-reject-cost ${showCosts ? "" : "hidden"}></p></div>
      </fieldset>
      <fieldset data-reject-photo-fields class="reject-proof-fieldset" disabled><legend><span>3</span> Foto bukti</legend>
        <div class="reject-proof-grid"><div>${proof("reject", "Foto buah reject", "<span data-photo-requirement> · wajib</span>")}</div>
        ${specs.map((spec) => `<div data-output-proof="${spec.key}" hidden>${proof(spec.key, `Foto ${spec.label} · wajib`)}</div>`).join("")}</div>
      </fieldset>
      <details class="reject-notes"><summary>Catatan proses</summary><div class="form-grid"><div data-reject-cause>${field("Penyebab reject", `<select name="cause"><option value="">Pilih penyebab (opsional)</option>${options(Object.entries(rejectCauses))}</select>`)}</div>${field("Kedaluwarsa hasil (opsional)", `<input name="expiry" type="date" min="${today()}">`)}${field("Catatan (opsional)", '<input name="reason" maxlength="300" placeholder="Kondisi buah atau catatan pengolahan">')}</div></details>
    </fieldset>
    <p class="error" role="alert" data-reject-error></p>
    <div class="reject-save"><button class="primary" type="submit" disabled>Simpan hasil</button></div>
    </form>
  </section>`;
}

function bindProcessing(d, s, store, ctx) {
  const request = id(),
    rejectLotId = id(),
    outputIds = Object.fromEntries(
      ["durpas500", "durpas1000", "coral"].map((key) => [key, id()]),
    ),
    showCosts = can(s, "finance"),
    form = d.querySelector("[data-reject-form]"),
    c = (name) => form.elements.namedItem(name),
    evidence = bindEvidence(form, []),
    submit = form.querySelector('[type="submit"]'),
    error = form.querySelector("[data-reject-error]"),
    fields = form.querySelector("[data-reject-fields]"),
    clear = d.querySelector("[data-clear-reject]");
  let continuation = false,
    selectedFruit = { sourceLotId: "", productId: "", kg: 0, pieces: 0, barcodes: [] },
    saving = false,
    completed = false,
    pendingPayload = null;
  const outputValues = () =>
    wasteOutputProducts(s, selectedFruit.productId).map((spec) => ({
      ...spec,
      qty: Number(c(spec.key + "_qty").value),
    }));
  function preview() {
    if (!pendingPayload) error.textContent = "";
    const source = fruitLot(s, selectedFruit.sourceLotId),
      outputs = outputValues(),
      totals = rejectOutputPreview(source, selectedFruit.kg, outputs);
    d.querySelector("[data-reject-outputs]").disabled = !selectedFruit.pieces;
    d.querySelector("[data-reject-photo-fields]").disabled = !selectedFruit.pieces;
    for (const output of outputs) {
      d.querySelector(`[data-output-name="${output.key}"]`).textContent =
        output.product?.name || output.label;
      d.querySelector(`[data-output-error="${output.key}"]`).textContent = source
        ? output.error
        : "";
      d.querySelector(`[data-output-proof="${output.key}"]`).hidden = !(output.qty > 0);
      const cost = totals.outputs.find((item) => item.key === output.key)?.unitCost;
      d.querySelector(`[data-output-cost="${output.key}"]`).textContent =
        showCosts && output.qty > 0 && totals.outputKg <= selectedFruit.kg
          ? cost == null
            ? "Modal belum tersedia"
            : `Modal ${money(cost)} / ${output.unit}`
          : "";
    }
    const balance = d.querySelector("[data-reject-preview]");
    balance.dataset.error = String(totals.outputKg > selectedFruit.kg);
    balance.textContent = !selectedFruit.pieces
      ? "Scan buah untuk mengisi hasil olahan."
      : totals.outputKg > selectedFruit.kg
        ? `Hasil ${num(totals.outputKg)} kg melebihi berat buah ${num(selectedFruit.kg)} kg. Periksa kembali jumlah olahan.`
        : totals.outputKg === 0
          ? "Jika semua hasil 0, seluruh berat buah akan dicatat sebagai waste."
          : `Hasil olahan ${num(totals.outputKg)} kg · kulit dan sisa ${num(totals.lossKg)} kg.`;
    const mixed =
      outputs.some((o) => o.key === "coral" && o.qty > 0) &&
      outputs.some((o) => o.key !== "coral" && o.qty > 0);
    const allocation =
      totals.outputKg === 0
        ? "Isi hasil olahan untuk melihat modal per produk."
        : mixed
          ? `Modal Coral per kg = ${coralCostRatio * 100}% dari modal Durpas per kg.`
          : "Seluruh modal dibagi sesuai berat hasil olahan.";
    d.querySelector("[data-reject-cost]").textContent =
      showCosts && selectedFruit.pieces
        ? totals.inputCost == null
          ? "Modal buah belum tersedia. Modal hasil mengikuti data batch saat disimpan."
          : `Modal buah ${money(totals.inputCost)} · ${allocation}`
        : "";
  }
  const selection = attachRejectFruitScanSelection(
    d.querySelector("[data-reject-scan]"),
    {
      getState: () => ctx.getState?.() || s,
      store,
      onChange(value, current) {
        s = current;
        if (selectedFruit.pieces && !value.pieces) {
          for (const key of Object.keys(outputIds)) c(key + "_qty").value = "0";
          for (const name of ["cause", "reason", "expiry"]) c(name).value = "";
          evidence.reset();
        }
        selectedFruit = value;
        continuation = fruitLot(s, value.sourceLotId)?.quality === "reject";
        d.querySelector("[data-process-title]").textContent = continuation
          ? "Lanjutkan olah reject"
          : "Proses reject";
        d.querySelector("[data-reject-cause]").hidden = continuation;
        d.querySelector("[data-photo-requirement]").textContent = continuation
          ? " · gunakan foto awal atau unggah jika belum ada"
          : " · wajib";
        clear.hidden = !value.sourceLotId;
        form.dataset.dirty = String(!!value.pieces);
        fields.disabled = submit.disabled = !value.pieces;
        preview();
      },
    },
  );
  clear.onclick = async () => {
    if (saving || pendingPayload) return;
    if (
      !selectedFruit.pieces ||
      (await confirmAction("Batalkan proses dan kosongkan hasil scan?"))
    )
      ctx.render();
  };
  d.querySelectorAll('[data-reject-op="process"]').forEach((button) => {
    button.onclick = () => {
      if (selectedFruit.pieces)
        return ctx.toast("Selesaikan atau batalkan proses yang sedang berjalan.");
      selection.selectBatch(button.dataset.lot);
    };
  });
  form.addEventListener("input", preview);
  form.addEventListener("change", preview);
  let pendingObserver;
  const stopWatching = () => {
    pendingObserver?.disconnect();
    document.removeEventListener?.("pos-operation-confirmed", confirmed);
  };
  const finish = () => {
    if (completed) return;
    completed = true;
    stopWatching();
    if (form.isConnected === false) return;
    ctx.render();
    ctx.toast("Proses reject selesai. Stok buah dan hasil olahan sudah diperbarui.");
  };
  const confirmed = (event) => {
    if (
      event.detail?.action === (continuation ? "reject_process" : "reject_mark") &&
      event.detail.id === (pendingPayload?.id || request)
    )
      finish();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saving || completed) return;
    error.textContent = "";
    saving = true;
    submit.disabled = true;
    try {
      if (!pendingPayload) {
        if (evidence.busy())
          throw Object.assign(Error("Tunggu foto selesai diproses."), {
            definitive: true,
          });
        let scanned;
        try {
          scanned = selection.payload();
        } catch (err) {
          err.definitive = true;
          throw err;
        }
        const outputs = outputValues(),
          photos = evidence.values(),
          previous = (s.rejectRecords || []).find(
            (record) => !record.voided && record.rejectLotId === scanned.sourceLotId,
          ),
          priorPhoto =
            continuation && (previous?.hasEvidence || previous?.evidence?.reject);
        const invalid = (text) => {
          throw Object.assign(Error(text), { definitive: true });
        };
        const totals = rejectOutputPreview(
          fruitLot(s, scanned.sourceLotId),
          scanned.kg,
          outputs,
        );
        if (totals.outputKg > scanned.kg)
          invalid("Berat hasil Durpas dan Coral melebihi berat buah yang discan.");
        if (!photos.reject && !priorPhoto)
          invalid("Tambahkan foto buah reject sebelum menyelesaikan proses.");
        for (const output of outputs) {
          if (
            !Number.isFinite(output.qty) ||
            output.qty < 0 ||
            (output.unit === "pcs" && !Number.isInteger(output.qty))
          )
            invalid(
              `Jumlah ${output.label} tidak valid${output.unit === "pcs" ? "; isi kemasan utuh" : ""}.`,
            );
          if (output.qty > 0 && output.error) invalid(output.error);
          if (output.qty > 0 && !photos[output.key])
            invalid(`Tambahkan foto hasil ${output.label}.`);
        }
        const expiry = c("expiry").value;
        if (expiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today()))
          invalid("Kedaluwarsa hasil tidak valid.");
        const reason =
          c("reason").value.trim() ||
          (continuation ? "" : rejectCauses[c("cause").value]) ||
          "Pengolahan buah reject";
        if (reason.length < 3 || reason.length > 300)
          invalid(
            "Catatan diisi 3–300 karakter, atau kosongkan untuk memakai penyebab reject.",
          );
        if (
          !(await confirmAction(
            totals.outputKg > 0
              ? `Selesaikan ${scanned.pieces} butir (${num(scanned.kg)} kg) menjadi ${num(totals.outputKg)} kg hasil olahan? Stok dan modal hasil akan masuk inventory.`
              : `Semua hasil 0. Selesaikan ${scanned.pieces} butir (${num(scanned.kg)} kg) sebagai waste total?`,
          ))
        )
          return;
        pendingPayload = {
          id: request,
          storeId: store,
          date: today(),
          rejectLotId,
          processNow: !continuation,
          sourceLotId: scanned.sourceLotId,
          fruitStockMode: scanned.fruitStockMode,
          barcodes: scanned.barcodes,
          kg: scanned.kg,
          pieces: scanned.pieces,
          cause: continuation ? "" : c("cause").value || "other",
          reason,
          evidence: photos,
          outputs: outputs.map((output) => ({
            key: output.key,
            productId: output.product?.id || "",
            qty: output.qty,
            lotId: outputIds[output.key],
            expiry,
          })),
        };
      }
      fields.disabled = true;
      selection.lock(true);
      if (
        await ctx.mutate(
          continuation ? "reject_process" : "reject_mark",
          pendingPayload,
          { throwOnError: true },
        )
      )
        finish();
      else
        throw Error(
          "Status simpan belum terkonfirmasi. Periksa atau kirim ulang proses yang sama.",
        );
    } catch (err) {
      if (err.definitive) pendingPayload = null;
      // A later refresh can confirm a save whose reply was lost. Release the draft on navigation.
      if (pendingPayload && form.isConnected !== false) {
        document.addEventListener?.("pos-operation-confirmed", confirmed);
        const app = form.closest("#app");
        if (app && !pendingObserver) {
          pendingObserver = new MutationObserver(() => {
            if (!form.isConnected) stopWatching();
          });
          pendingObserver.observe(app, { childList: true });
        }
      }
      error.textContent =
        err.message +
        (pendingPayload
          ? " Data proses dikunci agar pengiriman ulang tidak mengubah stok dua kali."
          : "");
    } finally {
      saving = false;
      if (!completed) {
        fields.disabled = !!pendingPayload || !selectedFruit.pieces;
        selection.lock(!!pendingPayload);
        clear.disabled = !!pendingPayload;
        submit.disabled = !selectedFruit.pieces;
        submit.textContent = pendingPayload ? "Periksa / kirim ulang" : "Simpan hasil";
      }
    }
  };
  selection.focus();
}

export function openRejectDialog(kind, s, store, ctx, selected = "") {
  if (!["coral", "loss"].includes(kind)) return;
  if (!can(s, "waste") || !(s.rejectFlowVersion >= 63)) {
    ctx.toast("Hak akses atau pembaruan database belum tersedia");
    return;
  }
  const available = rejectLots(s, store, kind);
  if (!available.length) {
    ctx.toast(
      kind === "coral"
        ? "Belum ada Coral layak pakai."
        : "Tidak ada stok untuk tindakan ini.",
    );
    return;
  }
  const request = id(),
    outputLotId = id();
  const title =
    kind === "coral" ? "Olah Coral menjadi daging" : "Catat waste / barang dibuang";
  const quantities =
    kind === "loss"
      ? field("Jumlah hilang", input("qty")) +
        `<div data-fruit-pieces>${field("Butir hilang", '<input name="pieces" type="number" min="0" step="1" value="0" required>')}</div>`
      : field("Coral digunakan termasuk biji (kg)", input("kg")) +
        field("Daging bersih dihasilkan (kg)", input("netKg"));
  const body = `<p class="muted">Outlet ${e(lookup(s, "stores", store))} · ${today()} · Petugas ${e(s.me?.name || "Akun login")}</p>${field("Pilih stok / batch", `<select name="sourceLotId" required>${options(available.map((lot) => [lot.id, lotLabel(s, lot)]))}</select>`)}<div class="form-grid">${quantities}</div>${kind === "loss" ? field("Penyebab", `<select name="cause">${options(Object.entries(lossCauses))}</select>`) + proof("reject", "Foto bukti waste") : `<p data-flesh-name></p><div class="form-grid">${proof("coral", "Foto Coral sebelum diolah")}${proof("daging", "Foto daging bersih")}</div>${field("Kedaluwarsa hasil (opsional)", `<input name="expiry" type="date" min="${today()}">`)}`}${field("Alasan / catatan", '<input name="reason" required minlength="3" maxlength="300" placeholder="Jelaskan kondisi barang atau proses">')}<div class="callout" data-reject-preview aria-live="polite"></div>`;
  const d = ctx.modal(title, body);
  d.classList.add("reject-modal");
  const f = d.querySelector("form"),
    c = (name) => f.elements.namedItem(name),
    evidence = bindEvidence(f, []);
  let chosen = "",
    saving = false,
    completed = false;
  if (selected && available.some((lot) => lot.id === selected))
    c("sourceLotId").value = selected;
  function preview() {
    const source = available.find((lot) => lot.id === c("sourceLotId").value),
      product = s.products.find((item) => item.id === source?.productId);
    if (!source) return;
    if (chosen && chosen !== source.id) {
      for (const name of ["kg", "netKg", "qty", "pieces"])
        if (c(name)) c(name).value = name === "pieces" ? "0" : "";
      evidence.reset();
    }
    chosen = source.id;
    let message = `Tersedia: ${num(source.kg ?? source.qty)} ${source.kg !== undefined ? "kg / " + source.pieces + " butir" : source.unit}.`;
    if (kind === "coral") {
      const kg = Number(c("kg").value || 0),
        net = Number(c("netKg").value || 0);
      d.querySelector("[data-flesh-name]").textContent =
        "Hasil otomatis: " +
        (fleshProduct(s, product)?.name || "Master daging belum dihubungkan");
      message += ` Biji dan sisa proses ${num(kg - net)} kg${kg > 0 ? " · hasil bersih " + num((net / kg) * 100) + "%" : ""}.`;
    } else {
      const fruit = source.kg !== undefined;
      d.querySelector("[data-fruit-pieces]").hidden = !fruit;
      c("pieces").disabled = !fruit;
      c("qty").step = !fruit && ["pcs", "porsi"].includes(source.unit) ? "1" : "0.000001";
      const shrink = c("cause").querySelector('[value="shrinkage"]');
      if (shrink) shrink.disabled = true;
      if (c("cause").value === "shrinkage")
        c("cause").value = fruit ? "discard" : "spoiled";
      c("pieces").readOnly = fruit;
      message += " Stok berkurang tanpa menghasilkan produk.";
    }
    d.querySelector("[data-reject-preview]").textContent = message;
  }
  preview();
  if (kind === "loss" && selected) {
    const lot = available.find((item) => item.id === selected);
    c("qty").value = lot.kg ?? lot.qty;
    c("pieces").value = lot.pieces || 0;
    c("cause").value = "discard";
    preview();
  }
  const selection =
    kind === "coral"
      ? null
      : attachFruitScanSelection(d, {
          state: s,
          store,
          weightName: "qty",
          states: ["available", "reject"],
        });
  const updatePreview = (event) => {
    // The scanner confirms batch changes, then emits the committed quantity input.
    if (!selection || event.target !== c("sourceLotId")) preview();
  };
  f.addEventListener("input", updatePreview);
  f.addEventListener("change", updatePreview);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || completed) return;
    const error = d.querySelector("#form-error");
    error.textContent = "";
    if (evidence.busy()) {
      error.textContent = "Tunggu foto selesai diproses";
      return;
    }
    let scanned;
    try {
      scanned = selection?.payload() || {};
    } catch (err) {
      error.textContent = err.message;
      return;
    }
    const values = Object.fromEntries(new FormData(f));
    if (!available.some((lot) => lot.id === values.sourceLotId)) return;
    const p = {
      ...values,
      id: request,
      storeId: store,
      date: today(),
      outputLotId,
      evidence: evidence.values(),
      ...scanned,
    };
    if (
      scanned.barcodes?.length &&
      !(await confirmAction(
        `Selesaikan pencatatan ${scanned.pieces} butir (${num(scanned.kg)} kg) dari batch ini? Stok dan status buah akan diperbarui.`,
      ))
    )
      return;
    saving = true;
    const submit = d.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      if (await ctx.mutate("reject_" + kind, p)) {
        completed = true;
        d.close();
        ctx.render();
        ctx.toast("Pencatatan tersimpan; stok dan jejak batch diperbarui.");
      }
    } catch (err) {
      error.textContent = err.message;
    } finally {
      saving = false;
      if (!completed) submit.disabled = false;
    }
  };
  selection?.focus();
  return d;
}
export function bindWaste(view, s, store, ctx) {
  if (!["waste", "losses"].includes(view)) return;
  const desk = document.querySelector(".reject-desk");
  if (!desk) return;
  const form = desk.querySelector("[data-reject-form]");
  if (form && !desk.querySelector("#reject-start-scan").disabled)
    bindProcessing(desk, s, store, ctx);
  const allowOtherAction = async () => {
    if (form?.dataset.dirty !== "true") return true;
    if (form.querySelector("[data-reject-fields]").disabled) return false;
    if (!(await confirmAction("Batalkan proses reject yang belum disimpan?")))
      return false;
    ctx.render();
    return true;
  };
  desk
    .querySelectorAll('[data-reject-op="coral"], [data-reject-op="loss"]')
    .forEach((b) => {
      b.onclick = async () => {
        if (await allowOtherAction())
          openRejectDialog(
            b.dataset.rejectOp,
            ctx.getState?.() || s,
            store,
            ctx,
            b.dataset.lot,
          );
      };
    });
  let page = 0;
  const history = rows(s).filter((r) => !store || r.storeId === store),
    target = document.querySelector("#reject-history");
  const sourceProducts = new Map((s.products || []).map((p) => [p.id, p]));
  bindProductFilter(document.querySelector("#reject-history-search"), () =>
    history.map((r) => sourceProducts.get(r.sourceProductId)).filter(Boolean),
  );
  function draw() {
    const q = document.querySelector("#reject-history-search").value.toLowerCase().trim(),
      kind = document.querySelector("#reject-history-kind").value,
      status = document.querySelector("#reject-history-state").value;
    const filtered = history.filter(
      (r) =>
        (!kind || r.kind === kind) &&
        (!status || (status === "void") === r.voided) &&
        (!q ||
          matchesSearchWords(
            [
              r.sourceName,
              sourceProducts.get(r.sourceProductId)?.sku,
              r.reason,
              r.processedBy,
              r.sourceLotId,
              lookup(s, "suppliers", r.supplierId),
            ],
            q,
          )),
    );
    page = Math.min(page, Math.max(0, Math.ceil(filtered.length / 30) - 1));
    target.innerHTML =
      filtered
        .slice(page * 30, page * 30 + 30)
        .map((r) => {
          const lot = r.kind === "mark" && s.lots.find((l) => l.id === r.rejectLotId);
          const progress = r.voided
            ? "cancelled"
            : r.kind === "mark"
              ? rejectProgress(lot, r.markedKg ?? r.kg)
              : "done";
          return `<button type="button" class="reject-history-row" data-preview-manual data-reject-detail="${e(r.id)}">
        <span class="reject-record-line"><strong>${e(r.sourceName)}</strong>${progressBadge(progress)}</span>
        <span class="reject-record-line"><span>${e(rejectKinds[r.kind] || "Olahan lama")} · ${e(r.date)}</span><b>${num(r.kg ?? r.qty)} ${e(r.unit || "kg")}</b></span>
        <small>${e(lookup(s, "suppliers", r.supplierId))} · Pengolah: ${e(r.processedBy || "Belum tercatat")}${r.outputKg != null ? ` · Hasil ${num(r.outputKg)} kg` : ""}</small></button>`;
        })
        .join("") ||
      `<p class="reject-empty">${history.length ? "Tidak ada pencatatan yang cocok dengan pencarian atau filter." : "Belum ada pencatatan reject di cabang ini."}</p>`;
    document.querySelector(".reject-pagination").hidden = filtered.length <= 30;
    document.querySelector("#reject-history-count").textContent =
      `${filtered.length} pencatatan · halaman ${page + 1}`;
    document.querySelector("#reject-history-prev").disabled = page === 0;
    document.querySelector("#reject-history-next").disabled =
      (page + 1) * 30 >= filtered.length;
    target
      .querySelectorAll("[data-reject-detail]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            details(history.find((r) => r.id === b.dataset.rejectDetail))),
      );
  }
  function details(r) {
    const d = ctx.modal(
      rejectKinds[r.kind] || "Riwayat olahan lama",
      `<h3>${e(r.sourceName)}</h3>${recordFacts([
        ["Supplier", lookup(s, "suppliers", r.supplierId)],
        ["Tanggal masuk", r.receivedDate],
        ["Tanggal proses", r.date],
        ["Pengolah", r.processedBy || "Belum tercatat"],
        ["Batch sumber", r.sourceLotId?.slice(0, 8)],
        [
          "Bahan asal",
          `${num(r.kg ?? r.qty)} ${r.unit || "kg"}${r.pieces ? " · " + num(r.pieces) + " butir" : ""}`,
        ],
        ["Alasan", r.reason],
      ])}
      ${r.outputs?.length ? `<h3>Hasil olahan</h3>${recordFacts(r.outputs.map((o) => [o.name, `${num(o.qty)} ${o.unit}`]))}` : ""}
      ${recordFacts([
        [
          r.stage === 2 ? "Biji dan sisa proses" : "Kulit dan sisa proses",
          r.lossKg == null ? null : `${num(r.lossKg)} kg`,
        ],
        [
          "Hasil bersih",
          r.lossKg == null ? null : `${num(r.kg > 0 ? (r.outputKg / r.kg) * 100 : 0)}%`,
        ],
        [
          "Modal bahan",
          can(s, "finance")
            ? r.inputCost == null
              ? "Belum diketahui"
              : money(r.inputCost)
            : null,
        ],
        ["Alasan pembatalan", r.voided ? r.voidReason : null],
      ])}
      <button type="button" data-reject-proof>Lihat foto bukti</button><div data-reject-photos class="reject-photos"></div>${!r.voided && can(s, "cancel") ? '<button type="button" class="danger" data-reject-void>Batalkan pencatatan</button>' : ""}`,
      "Tutup",
    );
    d.classList.add("reject-modal");
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      d.close();
    };
    d.querySelector("[data-reject-proof]").onclick = async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      try {
        const proof =
          r.evidence ||
          (await (r.kind === "legacy"
            ? ctx.loadEvidence(r.id)
            : ctx.loadRejectEvidence(r.id)));
        d.querySelector("[data-reject-photos]").innerHTML =
          Object.entries(proof || {})
            .filter(([, v]) => v)
            .map(
              ([k, v]) =>
                `<figure><figcaption>${e({ reject: "Buah / waste", durpas500: "Durpas 500 gr", durpas1000: "Durpas 1 kg", coral: "Coral", daging: "Daging", processed: "Hasil olahan" }[k] || k)}</figcaption><img src="${e(v)}" alt="Bukti ${e(k)}" loading="lazy"></figure>`,
            )
            .join("") || "<p>Tidak ada foto.</p>";
      } catch (err) {
        ctx.toast(err.message);
        b.disabled = false;
      }
    };
    const undo = d.querySelector("[data-reject-void]");
    if (undo)
      undo.onclick = async () => {
        if (!(await allowOtherAction())) return;
        d.close();
        const form = ctx.modal(
          "Batalkan pencatatan",
          `<p>Stok akan dikembalikan. Hasil harus masih utuh; batalkan proses turunannya lebih dahulu jika sudah dipakai.</p>${field("Alasan pembatalan", '<input name="reason" minlength="3" maxlength="300" required>')}`,
          "Batalkan pencatatan",
        );
        let saving = false,
          done = false;
        const request = id();
        form.querySelector("form").onsubmit = async (ev) => {
          ev.preventDefault();
          if (saving || done) return;
          saving = true;
          try {
            const p = {
              id: request,
              storeId: r.storeId,
              date: today(),
              reason: form.querySelector('[name="reason"]').value,
              ...(r.kind === "legacy" ? { wasteId: r.id } : { recordId: r.id }),
            };
            if (await ctx.mutate(r.kind === "legacy" ? "waste_void" : "reject_void", p)) {
              done = true;
              form.close();
              ctx.render();
            }
          } catch (err) {
            form.querySelector("#form-error").textContent = err.message;
          } finally {
            saving = false;
          }
        };
      };
  }
  for (const name of ["search", "kind", "state"])
    document
      .querySelector("#reject-history-" + name)
      .addEventListener(name === "search" ? "input" : "change", () => {
        page = 0;
        draw();
      });
  document.querySelector("#reject-history-prev").onclick = () => {
    page--;
    draw();
  };
  document.querySelector("#reject-history-next").onclick = () => {
    page++;
    draw();
  };
  draw();
}
