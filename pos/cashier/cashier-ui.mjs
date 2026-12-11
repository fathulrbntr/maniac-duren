import {
  grossSubtotal,
  netSubtotal,
  lineNet,
  productDiscountAmount,
  discountRateLabel,
} from "./line-discounts.mjs";
import { showWirelessDisplay } from "../perangkat/customer-display-wireless-host.mjs";
import {
  customerSnapshot,
  publishCustomer,
  publishCustomerCart,
  getDisplayEpoch,
} from "../perangkat/customer-display-channel.mjs";
import { orderVoidHistory, voidStatus } from "./order-void-history.mjs";
import { paymentQRFields, bindPaymentQR } from "./payment-qr-ui.mjs";
import { memberFields, bindMemberPicker, memberReceipt } from "../crm/crm-ui.mjs";
import {
  requireEnabledPayment,
  availablePayments,
} from "../pengaturan/payment-methods.mjs";
import { paymentOptions, paymentInfo } from "../pengaturan/payment-methods-ui.mjs";
import { cashierName, requireShift, activeShift } from "./cashier-shifts.mjs";
import { id, today, money, num, escape as e, receiptCode } from "../sistem/core.mjs";
import {
  isOwner,
  tableLabel,
  cashierQuote,
  checkoutTotals,
  findDiscountApproval,
  validPayment,
} from "./cashier.mjs";
import { checkOrder } from "./order-stock.mjs";
import { saleReceiptTable } from "../perangkat/receipt-layout.mjs";
import { printReceipt } from "../perangkat/receipt-printer.mjs";
import {
  receiptHeader,
  fillReceiptLogo,
  cachedStoreLogo,
} from "../pengaturan/store-profile.mjs";
import { readDeviceSettings } from "../perangkat/device-settings.mjs";
import { cashPaymentTotals, cashRoundingAvailable } from "./cash-rounding.mjs";
const statusName = {
  pending: "Menunggu owner",
  approved: "Disetujui",
  rejected: "Ditolak",
  used: "Sudah dipakai",
};
const err = (d, error) => {
  d.querySelector("#form-error").textContent = error.message;
};
const submitted = (d) => d.querySelector("[type=submit]");
const ready = (s) => {
  if (!(s.cashierVersion >= 54))
    throw Error(
      "Jalankan database/pos-cashier-controls.sql terlebih dahulu, lalu muat ulang POS.",
    );
};
const policyLabel = (d) => d.name + " · " + discountRateLabel(d);
const dispositionLabel = (value) =>
  value
    ? "Masih layak jual — kembali ke stok"
    : "Tidak layak jual / sudah terpakai — waste";
const dispositionField = (value) =>
  `<label class="field">Kondisi barang setelah void<select name="returnStock" required><option value="" ${typeof value === "boolean" ? "" : "selected"}>Pilih kondisi barang</option><option value="true" ${value === true ? "selected" : ""}>${dispositionLabel(true)}</option><option value="false" ${value === false ? "selected" : ""}>${dispositionLabel(false)}</option></select></label>`;
function selectedDisposition(form) {
  const value = form.elements.namedItem("returnStock")?.value;
  if (!["true", "false"].includes(value))
    throw Object.assign(Error("Pilih kondisi barang setelah void"), { definitive: true });
  return value === "true";
}
export function cashierFields(s) {
  return `${memberFields(s)}<label class="field">Nomor meja<select id="order-table"><option value="">Tanpa meja / takeaway</option>${Array.from({ length: 50 }, (_, i) => `<option value="${i + 1}">Meja ${i + 1}</option>`).join("")}</select></label><label class="field">Catatan pesanan<input id="order-note" maxlength="300" placeholder="Permintaan khusus / catatan tambahan"></label><section class="checkout-discount"><label class="field">Diskon<select id="order-discount"><option value="">Tanpa diskon</option>${(
    s.discounts || []
  )
    .filter((d) => d.active && d.kind !== "per_kg")
    .map((d) => `<option value="${e(d.id)}">${e(policyLabel(d))}</option>`)
    .join(
      "",
    )}</select></label><p id="discount-status" class="muted" role="status">Diskon membutuhkan persetujuan owner.</p><button id="request-discount" type="button" class="small" hidden>${isOwner(s) ? "Setujui diskon untuk pesanan ini" : "Minta persetujuan owner"}</button></section>`;
}
export function resultPopup(ctx, { success, title, message, orderId, print = false }) {
  const d = ctx.modal(
    title,
    `<div class="checkout-result ${success ? "is-success" : "is-cancel"}"><span aria-hidden="true">${success ? "✓" : "×"}</span><h3>${e(title)}</h3><p>${e(message)}</p></div>${orderId ? '<button type="button" id="result-receipt">Lihat / cetak struk</button>' : ""}`,
    "Selesai",
  );
  d.querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    d.close();
  };
  d.querySelectorAll(".modal-actions .close").forEach((b) => {
    b.textContent = "Tutup";
  });
  if (orderId)
    d.querySelector("#result-receipt").onclick = () => {
      d.close();
      showReceipt(ctx, orderId);
    };
  // Printing follows a confirmed durable save (local outbox or server).
  if (print && orderId) {
    d.close();
    showReceipt(ctx, orderId, true, { title, message });
  }
  return d;
}
function voidRequestSummary(order, request) {
  return `<section class="record-section"><h3>${e(voidStatus(order, request))}</h3><p>${e(request.details.reason || "Alasan belum dicatat")}</p><small>${e(request.requested_name || "Kasir")} · ${e(request.created_at?.slice(0, 10) || "—")}</small></section>`;
}
export function showVoidRecord(ctx, store, orderId) {
  const s = ctx.getState(),
    entry = orderVoidHistory(s, store).find((row) => row.orderId === orderId);
  if (!entry) return ctx.toast("Data void sudah berubah. Pilih kembali transaksi.");
  if (entry.order)
    return showReceipt(ctx, orderId, false, {
      transaction: true,
      request: entry.request,
    });
  const d = ctx.modal(
    "Void #" + e(receiptCode(orderId)),
    voidRequestSummary(null, entry.request),
    "Tutup",
  );
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    d.close();
  };
  return d;
}
export function showReceipt(ctx, orderId, autoPrint = false, result) {
  const s = ctx.getState(),
    o = s.orders.find((x) => x.id === orderId) || ctx.getLocalReceipt?.(orderId);
  if (!o) return ctx.toast("Pesanan tidak ditemukan");
  const fastReceipt = s.checkoutVersion >= 149 && !s.stockDemo;
  const profile = s.stores.find((x) => x.id === o.store_id);
  const outlet = fastReceipt ? { ...profile, logo: cachedStoreLogo(profile) } : profile,
    logoContext = { ...ctx, demo: !!s.stockDemo };
  const d = ctx.modal(
    result?.title || "Detail / struk",
    `${result?.message ? `<p class="checkout-success" role="status">✓ ${e(result.message)}</p>` : ""}${result?.request ? voidRequestSummary(o, result.request) : ""}<div class="receipt-print">${s.stockDemo ? "<h3>DEMO · BUKAN TRANSAKSI NYATA</h3>" : ""}${receiptHeader(outlet)}${o.status === "cancelled" ? "<h3>VOID / DIBATALKAN</h3>" : ""}<p class="receipt-meta">${e(o.paid_date || o.business_date)}<br>#${e(receiptCode(o.id))}<br>Kasir: ${e(cashierName(o))}${o.table_no ? ` · ${e(tableLabel(o.table_no))}` : ""}${o.note ? `<br>${e(o.note)}` : ""}</p>${memberReceipt(o)}${saleReceiptTable(o)}${o.void_meta ? `<p>Alasan void: ${e(o.void_meta.reason)}<br>Pelaksana: ${e(o.void_meta.byName)}<br>Persetujuan: ${e(o.void_meta.approvedName)}</p>` : ""}</div>${result?.transaction ? "" : '<p class="muted no-print">Transaksi sudah tersimpan. Menutup dialog printer hanya membatalkan cetak.</p><button id="print-order" type="button">Cetak struk</button>'}${isOwner(s) && !s.stockDemo && s.voidStockVersion >= 152 && o.status === "cancelled" && o.void_meta ? '<button id="correct-void-stock" type="button">Koreksi stok void</button>' : ""}`,
    result?.transaction ? "Cetak" : "Selesai",
  );
  // The POS print stylesheet hides every body child except a receipt dialog.
  d.classList.add("receipt-dialog", "cashier-receipt-dialog");
  if (result?.transaction) {
    d.classList.add("detail-dialog");
    const canVoid =
      (!s.access || s.access.sell) &&
      o.status !== "cancelled" &&
      (!result.request || activeVoidApproval(s, orderId)?.id === result.request.id) &&
      s.orders.some((order) => order.id === orderId && order.store_id === o.store_id);
    d.querySelector(".modal-actions").innerHTML =
      `${canVoid ? `<button type="button" class="danger" data-receipt-void data-id="${e(o.id)}" title="${e(voidActionLabel(s, o.id))}">Void</button>` : ""}<button type="button" id="print-order" class="primary">Cetak</button>`;
    const voidButton = d.querySelector("[data-receipt-void]");
    if (voidButton)
      voidButton.onclick = () => {
        d.close();
        voidDialog(ctx, o.store_id, o.id);
      };
  } else {
    d.querySelectorAll(".modal-actions .close").forEach((b) => (b.textContent = "Tutup"));
  }
  d.querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    if (!result?.transaction) d.close();
  };
  if (!fastReceipt)
    fillReceiptLogo(d, outlet, logoContext).catch((error) => ctx.toast(error.message));
  const button = d.querySelector("#print-order");
  const print = async () => {
    if (button.disabled || !d.hasAttribute("open")) return;
    button.disabled = true;
    try {
      if (!fastReceipt) await fillReceiptLogo(d, outlet, logoContext);
      if (d.hasAttribute("open")) await printReceipt(d.querySelector(".receipt-print"));
    } catch (error) {
      ctx.toast("Pesanan tetap tersimpan. " + error.message);
    } finally {
      button.disabled = false;
    }
  };
  button.onclick = print;
  d.querySelector("#correct-void-stock")?.addEventListener("click", () => {
    d.close();
    voidStockCorrectionDialog(ctx, orderId);
  });
  if (autoPrint) requestAnimationFrame(print);
  return d;
}
export function bindCheckout(ctx, store, getDraft, clearDraft) {
  const table = document.querySelector("#order-table"),
    note = document.querySelector("#order-note"),
    select = document.querySelector("#order-discount"),
    requestButton = document.querySelector("#request-discount"),
    status = document.querySelector("#discount-status"),
    save = document.querySelector("#save-order");
  if (!table || !select) return () => {};
  const memberPicker = bindMemberPicker(ctx, document, getDraft);
  document.querySelector("#customer-display-open")?.addEventListener("click", () => {
    try {
      showWirelessDisplay(ctx, store);
    } catch (error) {
      ctx.toast(error.message);
    }
  });
  const checkout = () => ({
    storeId: store,
    date: today(),
    lines: structuredClone(getDraft()),
    tableNo: table.value ? Number(table.value) : null,
    note: note.value,
    memberId: memberPicker.get()?.id || null,
    memberName: memberPicker.get()?.name || null,
  });
  const approval = () => {
    const s = ctx.getState(),
      p = checkout();
    if (!select.value) return { s, p, a: null };
    const quote = cashierQuote(s, p);
    return { s, p, a: findDiscountApproval(s, quote, select.value) };
  };
  let requesting = false,
    lastError = "";
  const update = () => {
    memberPicker.refresh();
    const s = ctx.getState(),
      selected = select.value;
    let a = null,
      invalid = false,
      total = netSubtotal(getDraft()),
      reason = "Diskon membutuhkan persetujuan owner.";
    try {
      const x = approval();
      a = x.a;
      if (getDraft().some((l) => l.lineDiscount)) total = checkoutTotals(s, x.p).total;
      if (selected && a?.status === "approved") {
        const t = checkoutTotals(s, { ...x.p, discountApprovalId: a.id });
        total = t.total;
        reason = `Disetujui ${a.decided_name} · potongan ${money(t.discountAmount)}`;
      } else if (selected)
        reason = a ? statusName[a.status] : "Belum ada persetujuan untuk pesanan ini.";
    } catch (error) {
      reason = error.message;
      invalid = true;
      a = null;
    }
    status.textContent = lastError || reason;
    requestButton.hidden = !selected || !getDraft().length || a?.status === "approved";
    requestButton.disabled = requesting || a?.status === "pending";
    const stock = checkOrder(s, store, getDraft(), today());
    save.disabled =
      !getDraft().length ||
      !stock.ok ||
      invalid ||
      !!(selected && a?.status !== "approved");
    if (!(s.cashierVersion >= 54)) {
      save.disabled = true;
      status.textContent = "Jalankan SQL kasir 054 terlebih dahulu.";
    }
    if (!(s.cashierShiftVersion >= 83) || !activeShift(s, store)) {
      save.disabled = true;
      status.textContent =
        s.cashierShiftVersion >= 83
          ? "Buka kasir sebelum menerima pembayaran."
          : "Pasang SQL cashier-shifts-083 terlebih dahulu.";
    }
    const subtotal = grossSubtotal(getDraft());
    publishCustomerCart(
      customerSnapshot(s, checkout(), {
        subtotal,
        total,
        discountAmount: Math.max(0, subtotal - total),
      }),
    );
    const subtotalNode = document.querySelector("#order-subtotal"),
      discountNode = document.querySelector("#order-discount-amount"),
      blockReason = document.querySelector("#checkout-block-reason");
    if (subtotalNode) subtotalNode.textContent = money(subtotal);
    if (discountNode)
      discountNode.textContent =
        total < subtotal ? "−" + money(subtotal - total) : money(0);
    if (blockReason) {
      blockReason.hidden = !save.disabled || !getDraft().length;
      blockReason.textContent = !stock.ok ? stock.reason : status.textContent;
    }
    document.querySelector("#order-total").textContent = money(total);
    save.textContent = `${s.stockDemo ? "Uji pembayaran" : "Bayar sekarang"} · ${money(total)}`;
  };
  for (const node of [table, note, select]) {
    node.addEventListener("change", () => {
      lastError = "";
      update();
    });
    node.addEventListener("input", () => {
      lastError = "";
      update();
    });
  }
  requestButton.onclick = async () => {
    if (requesting) return;
    requesting = true;
    lastError = "";
    update();
    try {
      const s = ctx.getState();
      ready(s);
      const p = checkout(),
        d = s.discounts.find((d) => d.id === select.value);
      cashierQuote(s, p);
      if (!d) throw Error("Pilih diskon");
      await ctx.mutate(
        "cashier_approval_request",
        {
          id: id(),
          storeId: store,
          date: today(),
          kind: "discount",
          discountId: d.id,
          expectedVersion: d.version,
          checkout: p,
        },
        { throwOnError: true },
      );
    } catch (error) {
      lastError = error.message;
    } finally {
      requesting = false;
      update();
    }
  };
  save.onclick = () => {
    try {
      ctx.assertCheckoutReady?.();
      ready(ctx.getState());
      requireShift(ctx.getState(), store);
      const { s, p, a } = approval();
      if (select.value && a?.status !== "approved")
        throw Error("Tunggu persetujuan owner");
      if (a) p.discountApprovalId = a.id;
      const t = checkoutTotals(s, p);
      if (!checkOrder(s, store, p.lines, p.date).ok)
        throw Error("Stok berubah. Periksa pesanan");
      paymentDialog(ctx, { ...p, id: id() }, t, () => {
        clearDraft();
      });
    } catch (error) {
      ctx.toast(error.message);
    }
  };
  document.querySelector("#order-products")?.addEventListener("stock-refresh", () => {
    const current = select.value;
    select.innerHTML =
      '<option value="">Tanpa diskon</option>' +
      (ctx.getState().discounts || [])
        .filter((d) => d.active && d.kind !== "per_kg")
        .map((d) => `<option value="${e(d.id)}">${e(policyLabel(d))}</option>`)
        .join("");
    if (current && ![...select.options].some((o) => o.value === current))
      select.innerHTML += `<option value="${e(current)}">Diskon tidak aktif — pilih ulang</option>`;
    select.value = current;
    update();
  });
  update();
  return update;
}
export function payExistingOrder(ctx, store, orderId) {
  try {
    ctx.assertCheckoutReady?.();
    requireShift(ctx.getState(), store);
  } catch (error) {
    return ctx.toast(error.message);
  }
  const s = ctx.getState(),
    o = s.orders.find((o) => o.id === orderId && o.store_id === store);
  if (!o || o.payment_status !== "unpaid" || o.status === "cancelled")
    return ctx.toast("Pesanan sudah dibayar atau dibatalkan");
  paymentDialog(
    ctx,
    {
      id: id(),
      orderId,
      storeId: store,
      date: today(),
      tableNo: o.table_no,
      note: o.note,
      lines: o.lines,
    },
    {
      subtotal: o.subtotal ?? o.total,
      discountAmount: (o.subtotal ?? o.total) - o.total,
      total: o.total,
    },
    () => {},
  );
}
function paymentContext(ctx) {
  const state = ctx.getState(),
    employeeId = state.me?.id,
    userId = state.me?.userId,
    demo = !!state.stockDemo,
    displayEpoch = getDisplayEpoch();
  // The display is reset when the workspace or outlet changes. A durable save
  // may still finish afterward, but its dialog must not affect the new cart.
  return () => {
    const current = ctx.getState();
    return (
      displayEpoch === getDisplayEpoch() &&
      current.me?.id === employeeId &&
      current.me?.userId === userId &&
      !!current.stockDemo === demo
    );
  };
}
function paymentDialog(ctx, p, t, onSaved) {
  const s = ctx.getState(),
    roundCash = cashRoundingAvailable(s);
  if (!availablePayments(s, p.storeId).length)
    return ctx.toast("Tidak ada metode pembayaran aktif. Hubungi owner.");
  const d = ctx.modal(
    "Pembayaran pesanan",
    `<h3 data-payment-total>${money(t.total)}</h3><p data-cash-rounding hidden></p><p>${e(tableLabel(p.tableNo))}</p>${p.orderId ? memberFields(s) : `<p>${p.memberId ? "Member: " + e(p.memberName) : "Tanpa member"}</p>`}<label class="field">Metode pembayaran<select name="payment" required>${paymentOptions(s, p.storeId)}</select></label><label class="field">Uang diterima<input type="number" name="paid" min="${t.total}" step="any" value="${t.total}" required></label><p id="payment-change"></p><p class="payment-account-info" data-payment-info></p>${paymentQRFields(!!s.stockDemo)}<label class="payment-receive-confirm" data-receive-label hidden><input type="checkbox" name="paymentConfirmed"><span>Saya sudah memeriksa dan memastikan pembayaran berhasil di aplikasi / mesin EDC.</span></label><p class="muted">${s.stockDemo ? "Simulasi pembayaran demo." : "Pembayaran non-tunai dicatat manual setelah diverifikasi kasir."}</p>`,
    "Lanjut konfirmasi",
  );
  const picker = p.orderId ? bindMemberPicker(ctx, d, () => p.lines) : null;
  const f = d.querySelector("form"),
    method = f.elements.namedItem("payment"),
    amount = f.elements.namedItem("paid");
  let advanced = false,
    cancelled = false,
    selectedTotals = t;
  const selectedPayment = () => ({
    ...p,
    payment: method.value,
    ...(roundCash && method.value === "Tunai" ? { cashDown500: true } : {}),
  });
  const isCurrent = paymentContext(ctx);
  const display = (phase = "payment", qr = null) => {
    if (isCurrent() && !(advanced && phase === "payment"))
      publishCustomer(
        customerSnapshot(
          ctx.getState(),
          selectedPayment(),
          phase === "cart" ? t : selectedTotals,
          phase,
          qr,
        ),
      );
  };
  const qrUI = bindPaymentQR(d, {
    total: t.total,
    transactionId: p.id,
    demo: !!s.stockDemo,
    onOpenDisplay: () => {
      if (isCurrent()) showWirelessDisplay(ctx, p.storeId);
    },
    onQR: (qr) => {
      if (!isCurrent()) return;
      if (qr) {
        const fresh = p.orderId
          ? ctx.getState().orders.find((o) => o.id === p.orderId)
          : checkoutTotals(ctx.getState(), p);
        if (fresh?.total !== t.total)
          throw Error("Total berubah. Tutup pembayaran dan periksa pesanan.");
      }
      display("payment", qr);
    },
    onError: (error) => {
      if (isCurrent()) err(d, error);
    },
  });
  const update = () => {
    amount.readOnly = method.value !== "Tunai";
    if (amount.readOnly) amount.value = selectedTotals.total;
    d.querySelector("#payment-change").textContent =
      "Kembalian: " + money(Math.max(0, Number(amount.value) - selectedTotals.total));
  };
  const received = f.elements.namedItem("paymentConfirmed");
  const methodChanged = () => {
    selectedTotals = { ...t, ...cashPaymentTotals(s, selectedPayment(), t.total) };
    amount.value = selectedTotals.total;
    amount.min = selectedTotals.total;
    d.querySelector("[data-payment-total]").textContent = money(selectedTotals.total);
    const rounding = d.querySelector("[data-cash-rounding]");
    rounding.hidden = !selectedTotals.cashRoundingRule;
    rounding.textContent = selectedTotals.cashRoundingRule
      ? `Sebelum pembulatan: ${money(t.total)}. Pembulatan tunai ke bawah (kelipatan Rp500): −${money(-selectedTotals.cashRounding)}.`
      : "";
    qrUI.setMethod(method.value);
    received.checked = false;
    received.required = method.value !== "Tunai";
    d.querySelector("[data-receive-label]").hidden = !received.required;
    d.querySelector("[data-payment-info]").textContent = paymentInfo(
      ctx.getState(),
      p.storeId,
      method.value,
    );
    update();
  };
  method.onchange = methodChanged;
  amount.oninput = update;
  methodChanged();
  const cancel = () => {
    if (advanced || cancelled || !isCurrent()) return;
    cancelled = true;
    resultPopup(ctx, {
      success: false,
      title: "Pembayaran dibatalkan",
      message: "Pesanan belum disimpan. Keranjang tetap tersedia.",
    });
  };
  d.addEventListener("close", () => {
    qrUI.dispose();
    if (!advanced) display("cart");
    cancel();
  });
  f.onsubmit = (ev) => {
    ev.preventDefault();
    if (!isCurrent()) return;
    try {
      const payment = {
        ...selectedPayment(),
        ...(picker
          ? { memberId: picker.get()?.id || null, memberName: picker.get()?.name || null }
          : {}),
        paid: amount.value,
        paymentConfirmed: method.value === "Tunai" || received.checked,
      };
      requireEnabledPayment(ctx.getState(), p.storeId, method.value);
      if (method.value !== "Tunai" && !received.checked)
        throw Error("Periksa dan konfirmasi pembayaran terlebih dahulu");
      validPayment(payment, selectedTotals.total);
      advanced = true;
      d.close();
      display("confirming");
      confirmPayment(ctx, payment, selectedTotals, onSaved);
    } catch (error) {
      err(d, error);
    }
  };
}
function confirmPayment(ctx, p, t, onSaved) {
  // Keep the confirmed payment independent of later edits to the displayed cart.
  p = structuredClone(p);
  t = structuredClone(t);
  const autoPrint = readDeviceSettings().printer.autoPrint;
  const s = ctx.getState(),
    d = ctx.modal(
      "Konfirmasi pembayaran",
      `<p><b>${e(tableLabel(p.tableNo))}</b> · ${e(p.note || "Tanpa catatan")}</p><p>${p.memberId ? "Member: " + e(p.memberName) : "Tanpa member"}</p><div class="checkout-review">${p.lines.map((l) => `<p>${e(s.products.find((x) => x.id === l.productId)?.name)} × ${num(l.qty)}${l.lineDiscount ? ` · ${e(l.lineDiscount.name)}${l.lineDiscount.kind === "per_kg" ? " · " + discountRateLabel(l.lineDiscount) : ""} (−${money(productDiscountAmount(l))})` : ""} <b>${money(lineNet(l))}</b></p>`).join("")}<hr><p>Subtotal <b>${money(t.subtotal)}</b></p><p>Diskon <b>−${money(t.discountAmount)}</b></p>${t.cashRoundingRule ? `<p>Pembulatan tunai ke bawah (Rp500) <b>−${money(-t.cashRounding)}</b></p>` : ""}<p>Total dibayar <b>${money(t.total)}</b></p><p>${e(p.payment)} <b>${money(p.paid)}</b></p><p>Kembalian <b>${money(Number(p.paid) - t.total)}</b></p></div><p class="muted">${s.stockDemo ? "Ini transaksi demo." : autoPrint ? "Konfirmasi menyimpan transaksi dan membuka proses cetak struk." : "Konfirmasi menyimpan transaksi. Struk dapat dicetak dari detail pesanan."}</p><p id="confirmation-status" role="status"></p>`,
      autoPrint ? "Konfirmasi & cetak struk" : "Konfirmasi pembayaran",
    );
  const isCurrent = paymentContext(ctx);
  const display = (phase) => {
    if (isCurrent()) publishCustomer(customerSnapshot(ctx.getState(), p, t, phase));
  };
  let saving = false,
    done = false,
    cancelled = false,
    declined = false,
    uncertain = false;
  const cancel = () => {
    if (done || cancelled || declined || !isCurrent()) return;
    cancelled = true;
    uncertain ||= saving;
    display(uncertain ? "uncertain" : "cart");
    resultPopup(ctx, {
      success: false,
      title: uncertain ? "Status pembayaran belum pasti" : "Pembayaran dibatalkan",
      message: uncertain
        ? "Periksa transaksi / pengiriman tertunda sebelum mencoba pembayaran lagi."
        : "Pesanan belum disimpan. Keranjang tetap tersedia.",
    });
  };
  const finish = () => {
    if (done) return;
    done = true;
    if (cancelled || !d.open || !isCurrent()) return;
    onSaved();
    d.close();
    ctx.render();
    const current =
      ctx.getState().orders.find((o) => o.id === (p.orderId || p.id)) ||
      ctx.getLocalReceipt?.(p.orderId || p.id);
    const paid =
      current?.status !== "cancelled" &&
      (current?.payment_status === "paid" ||
        (!current?.payment_status && current?.status === "paid"));
    display(paid ? "paid" : "cart");
    resultPopup(ctx, {
      success: true,
      title: paid ? "Pesanan berhasil" : "Transaksi sudah terkonfirmasi",
      message: paid
        ? current.localSync && current.localSync !== "synced"
          ? "Pembayaran tersimpan di kasir. Struk siap dicetak; data dikirim otomatis ke pusat."
          : "Pembayaran tersimpan. Struk siap dicetak."
        : "Transaksi sudah tercatat. Periksa status terbarunya pada daftar transaksi.",
      orderId: current?.id,
      print: paid && autoPrint,
    });
  };
  const confirmed = (event) => {
    if (
      d.open &&
      event.detail?.id === p.id &&
      event.detail?.action === (p.orderId ? "order_pay" : "order_create")
    )
      finish();
  };
  const rejectPayment = (reason) => {
    if (declined) return;
    declined = true;
    uncertain = false;
    display("cart");
    err(d, Error(reason || "Pembayaran ditolak server."));
    d.querySelector("#confirmation-status").textContent =
      "Ditolak server. Tutup konfirmasi dan periksa keranjang sebelum membuat pembayaran baru.";
    submitted(d).disabled = true;
  };
  const rejected = (event) => {
    if (
      d.open &&
      isCurrent() &&
      event.detail?.id === p.id &&
      event.detail?.action === (p.orderId ? "order_pay" : "order_create")
    )
      rejectPayment(event.detail.reason);
  };
  document.addEventListener("pos-operation-confirmed", confirmed);
  document.addEventListener("pos-operation-rejected", rejected);
  d.addEventListener("close", () => {
    document.removeEventListener("pos-operation-confirmed", confirmed);
    document.removeEventListener("pos-operation-rejected", rejected);
    cancel();
  });
  // Local checkout commits without the app-wide busy flag. Keep the confirmation
  // open until that commit settles; closing it is not a payment cancellation.
  const closeButtons = [...d.querySelectorAll(".close")];
  d.addEventListener(
    "cancel",
    (event) => {
      if (saving && !done && isCurrent()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  d.querySelectorAll(".modal-actions .close").forEach((b) => (b.textContent = "Cancel"));
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || done || cancelled || declined || !d.open || !isCurrent()) return;
    saving = true;
    submitted(d).disabled = true;
    closeButtons.forEach((button) => (button.disabled = true));
    let sent = false;
    try {
      if (uncertain && !s.stockDemo) {
        await ctx.refresh?.();
        if (done || cancelled || !d.open || !isCurrent()) return;
        // Replay the original operation. The server checks its idempotency record
        // before current stock, shift and price rules, which may have changed.
      } else {
        requireShift(ctx.getState(), p.storeId);
        const existing = p.orderId
          ? ctx.getState().orders.find((o) => o.id === p.orderId)
          : null;
        if (
          p.orderId &&
          (!existing ||
            existing.payment_status !== "unpaid" ||
            existing.status === "cancelled")
        )
          throw Error("Pesanan sudah dibayar atau dibatalkan");
        const current = existing
          ? cashPaymentTotals(ctx.getState(), p, existing.total)
          : checkoutTotals(ctx.getState(), p);
        validPayment(p, current.total);
        requireEnabledPayment(ctx.getState(), p.storeId, p.payment);
        if (
          current.total !== t.total ||
          current.cashRounding !== t.cashRounding ||
          current.cashRoundingRule !== t.cashRoundingRule
        )
          throw Error("Total berubah. Tutup dan periksa kembali pesanan");
      }
      display("confirming");
      sent = true;
      const ok = await ctx.mutate(p.orderId ? "order_pay" : "order_create", p, {
        throwOnError: true,
      });
      if (!ok) throw Error("Transaksi belum tersimpan");
      finish();
    } catch (error) {
      if (done || !isCurrent()) return;
      if (error.checkoutRejected && d.open) {
        rejectPayment(error.message);
        return;
      }
      if (declined) return;
      uncertain ||= !s.stockDemo && sent && !error.definitive;
      if (cancelled || !d.open) return;
      display(uncertain ? "uncertain" : "cart");
      err(d, error);
      d.querySelector("#confirmation-status").textContent = uncertain
        ? "Status belum pasti. Periksa transaksi sebelum membayar lagi."
        : "";
    } finally {
      saving = false;
      if (!done && !cancelled && d.open && isCurrent()) {
        submitted(d).disabled = declined;
        closeButtons.forEach((button) => (button.disabled = false));
      }
    }
  };
}
const voidReady = (s) => {
  ready(s);
  if (!s.stockDemo && !(s.voidApprovalVersion >= 150))
    throw Error(
      "Pembaruan persetujuan void belum tersedia. Muat ulang POS atau hubungi owner.",
    );
};
function activeVoidApproval(s, orderId) {
  const order = (s.orders || []).find((row) => row.id === orderId);
  return (s.cashierApprovals || [])
    .filter(
      (a) =>
        a.kind === "void" &&
        (isOwner(s) || a.requested_by === s.me.id) &&
        a.details.orderId === orderId &&
        ["pending", "approved"].includes(a.status) &&
        new Date(a.expires_at) > new Date() &&
        (isOwner(s) ||
          !order ||
          !a.details.paymentStatus ||
          a.details.paymentStatus === order.payment_status) &&
        (isOwner(s) ||
          !a.details.refundShiftId ||
          !activeShift(s, a.store_id) ||
          activeShift(s, a.store_id).id === a.details.refundShiftId),
    )
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))[0];
}
export function voidStockCorrectionDialog(ctx, orderId) {
  const s = ctx.getState();
  if (!isOwner(s)) return ctx.toast("Koreksi stok void hanya untuk owner");
  if (s.stockDemo || !(s.voidStockVersion >= 152))
    return ctx.toast("Koreksi stok void belum tersedia pada data ini");
  const order = s.orders.find((row) => row.id === orderId);
  if (!order?.void_meta || order.status !== "cancelled")
    return ctx.toast("Pilih transaksi yang sudah selesai void");
  const d = ctx.modal(
    "Koreksi stok void",
    `<p><b>#${e(receiptCode(orderId))}</b><br>Kondisi tercatat: ${e(dispositionLabel(order.void_meta.returnStock))}</p>${dispositionField()}<label class="field">Alasan koreksi<input name="reason" minlength="3" maxlength="300" required placeholder="Contoh: salah memilih waste, barang masih utuh"></label><label class="cashier-void-refund"><input name="physicalConfirmed" type="checkbox" required><span>Saya sudah memastikan kondisi dan keberadaan barang.</span></label><p class="muted">Koreksi berlaku untuk barang siap jual pada transaksi ini. Bahan menu yang sudah dipakai tetap waste. Refund dan pembayaran pelanggan tidak diulang.</p><p data-void-send-status role="status"></p>`,
    "Simpan koreksi stok",
  );
  const isCurrent = paymentContext(ctx),
    requestId = id();
  let saving = false,
    sentPayload;
  d.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    if (saving || !d.open || !isCurrent() || !isOwner(ctx.getState())) return;
    saving = true;
    submitted(d).disabled = true;
    try {
      if (!sentPayload) {
        const form = event.currentTarget,
          reason = form.elements.namedItem("reason").value.trim(),
          returnStock = selectedDisposition(form);
        if (reason.length < 3 || reason.length > 300)
          throw Object.assign(Error("Alasan koreksi wajib, 3–300 karakter"), {
            definitive: true,
          });
        if (returnStock === !!order.void_meta.returnStock)
          throw Object.assign(Error("Kondisi stok sudah sesuai; tidak ada perubahan"), {
            definitive: true,
          });
        if (!form.elements.namedItem("physicalConfirmed").checked)
          throw Object.assign(Error("Pastikan kondisi dan keberadaan barang dahulu"), {
            definitive: true,
          });
        sentPayload = {
          id: requestId,
          storeId: order.store_id,
          orderId,
          voidEventId: order.void_meta.eventId,
          expectedRevision: order.void_meta.stockCorrectionRevision || 0,
          returnStock,
          reason,
          physicalConfirmed: true,
        };
      }
      if (
        !(await ctx.mutate("order_void_stock_correct", sentPayload, {
          throwOnError: true,
        }))
      )
        throw Error("Koreksi belum terkonfirmasi. Periksa status sebelum mencoba lagi.");
      if (!d.open || !isCurrent()) return;
      d.close();
      ctx.render();
      resultPopup(ctx, {
        success: true,
        title: "Koreksi stok tersimpan",
        message: sentPayload.returnStock
          ? "Barang kembali ke batch asal. Refund tetap satu kali."
          : "Barang dicatat sebagai waste. Refund tetap satu kali.",
        orderId,
      });
    } catch (error) {
      if (error.definitive) sentPayload = undefined;
      if (d.open && isCurrent()) {
        err(d, error);
        d.querySelectorAll("input, select, textarea").forEach(
          (field) => (field.disabled = !!sentPayload),
        );
        d.querySelector("[data-void-send-status]").textContent = sentPayload
          ? "Status belum terkonfirmasi. Coba lagi mengirim koreksi yang sama."
          : "";
        submitted(d).textContent = sentPayload ? "Coba lagi" : "Simpan koreksi stok";
      }
    } finally {
      saving = false;
      if (d.open && isCurrent()) submitted(d).disabled = false;
    }
  };
  return d;
}
export function voidActionLabel(s, orderId) {
  return activeVoidApproval(s, orderId)
    ? isOwner(s)
      ? "Periksa void"
      : "Menunggu owner"
    : isOwner(s)
      ? "Void"
      : "Ajukan void";
}
export function voidDialog(ctx, store, orderId) {
  const s = ctx.getState();
  try {
    voidReady(s);
  } catch (error) {
    return ctx.toast(error.message);
  }
  const o = s.orders.find((o) => o.id === orderId && o.store_id === store);
  if (!o || o.status === "cancelled")
    return ctx.toast("Pesanan sudah void atau tidak ditemukan");
  const approval = activeVoidApproval(s, orderId);
  if (approval && isOwner(s)) return approvalDialog(ctx, approval);
  if (approval) {
    const d = ctx.modal(
      "Menunggu owner",
      `<p>#${e(receiptCode(o.id))} · ${e(tableLabel(o.table_no))}<br>Total transaksi: <b>${money(o.total)}</b></p><p>Alasan: ${e(approval.details.reason)}</p><p role="status">${approval.status === "approved" ? "Permintaan telah disetujui dan menunggu penyelesaian dari akun owner." : "Permintaan void sedang menunggu persetujuan owner."}</p><p class="muted">Pesanan belum dibatalkan. Hanya akun owner yang dapat menyelesaikan void.</p>`,
      "Tutup",
    );
    d.querySelectorAll(".modal-actions .close").forEach(
      (button) => (button.hidden = true),
    );
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      d.close();
    };
    return d;
  }
  const d = ctx.modal(
    "Ajukan void",
    `<p>#${e(receiptCode(o.id))} · ${e(tableLabel(o.table_no))}<br>Total transaksi: <b>${money(o.total)}</b></p><label class="field">Alasan void<input name="reason" minlength="3" maxlength="300" required></label>${dispositionField()}<p class="muted">Permintaan ini belum membatalkan transaksi. Persetujuan dan penyelesaian void dilakukan dari akun owner.</p><p class="muted">Bahan menu yang sudah dibuat kitchen tidak kembali menjadi stok. Bahan yang belum dipakai dilepas dari cadangan.</p><p data-void-send-status role="status"></p>`,
    isOwner(s) ? "Lanjut periksa void" : "Ajukan void",
  );
  const isCurrent = paymentContext(ctx),
    requestId = id();
  let saving = false,
    sentPayload;
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || !d.open || !isCurrent()) return;
    saving = true;
    submitted(d).disabled = true;
    try {
      const f = ev.currentTarget;
      if (!sentPayload) {
        const reason = f.elements.namedItem("reason").value.trim();
        if (reason.length < 3 || reason.length > 300)
          throw Object.assign(Error("Alasan void wajib, 3–300 karakter"), {
            definitive: true,
          });
        sentPayload = {
          id: requestId,
          storeId: store,
          date: today(),
          orderId,
          kind: "void",
          reason,
          returnStock: selectedDisposition(f),
        };
      }
      const ok = await ctx.mutate("cashier_approval_request", sentPayload, {
        throwOnError: true,
      });
      if (!ok)
        throw Error(
          "Permintaan belum terkonfirmasi. Periksa status sebelum mengajukan ulang.",
        );
      if (!d.open || !isCurrent()) return;
      d.close();
      ctx.render();
      if (isOwner(s)) voidDialog(ctx, store, orderId);
      else
        resultPopup(ctx, {
          success: true,
          title: "Permintaan void terkirim",
          message: "Menunggu persetujuan owner. Pesanan belum dibatalkan.",
        });
    } catch (error) {
      if (error.definitive || s.stockDemo) sentPayload = undefined;
      if (d.open && isCurrent()) {
        err(d, error);
        if (sentPayload) {
          d.querySelectorAll("input, select, textarea").forEach(
            (field) => (field.disabled = true),
          );
          d.querySelector("[data-void-send-status]").textContent =
            "Status belum terkonfirmasi. Coba lagi dengan permintaan yang sama atau periksa status terbaru.";
          submitted(d).textContent = "Coba lagi";
        } else {
          d.querySelectorAll("input, select, textarea").forEach(
            (field) => (field.disabled = false),
          );
          d.querySelector("[data-void-send-status]").textContent = "";
          submitted(d).textContent = isOwner(s) ? "Lanjut periksa void" : "Ajukan void";
        }
      }
    } finally {
      saving = false;
      if (d.open && isCurrent()) submitted(d).disabled = false;
    }
  };
  return d;
}
function approvalDialog(ctx, approval) {
  const s = ctx.getState();
  if (!isOwner(s)) return ctx.toast("Persetujuan hanya untuk owner");
  const a = (s.cashierApprovals || []).find((row) => row.id === approval.id);
  if (!a) return ctx.toast("Permintaan tidak ditemukan. Perbarui data.");
  const voidRequest = a.kind === "void";
  if (voidRequest) {
    try {
      voidReady(s);
    } catch (error) {
      return ctx.toast(error.message);
    }
  }
  const ownerDisposition = voidRequest && (s.stockDemo || s.voidStockVersion >= 152);
  const order = voidRequest ? s.orders.find((o) => o.id === a.details.orderId) : null;
  const refundRequired =
    voidRequest &&
    (order?.payment_status || a.details.paymentStatus || "paid") === "paid";
  const d = ctx.modal(
    voidRequest ? "Persetujuan void owner" : "Persetujuan owner",
    `${voidRequest ? `<p><b>#${e(receiptCode(a.details.orderId))}</b> · ${e(s.stores.find((x) => x.id === a.store_id)?.name || "Cabang transaksi")}<br>Pengaju: ${e(a.requested_name)}<br>Total transaksi: <b>${money(a.details.total)}</b></p><p>Alasan: ${e(a.details.reason)}</p>${ownerDisposition ? `${dispositionField(a.details.returnStock)}<p class="muted">Owner dapat mengoreksi kondisi barang sebelum menyetujui. Bahan menu yang sudah dipakai tetap waste.</p>` : `<p>${a.details.returnStock ? "Barang siap jual yang layak dikembalikan ke stok." : "Barang yang telah keluar tidak dikembalikan ke stok."}</p>`}<p class="muted">Menyetujui permintaan sekaligus menyelesaikan void. Kasir tidak perlu mengonfirmasi lagi.</p>` : `<p>${e(a.requested_name)} meminta diskon ${e(a.details.name)} sebesar ${money(a.details.amount)}</p><p>${e(tableLabel(a.details.quote.tableNo))} · ${e(a.details.quote.note)}</p>`}<label class="field">Keputusan<select name="decision"><option value="approved">${voidRequest ? "Setujui & selesaikan void" : "Setujui"}</option><option value="rejected">Tolak</option></select></label>${refundRequired ? `<label class="cashier-void-refund" data-void-refund><input type="checkbox" name="refundConfirmed" required><span>${s.stockDemo ? "Konfirmasi simulasi refund" : "Saya memastikan pembayaran telah dikembalikan kepada pelanggan"}</span></label><p class="muted" data-void-refund-note>Refund mengikuti metode pembayaran ${e(order?.payment || a.details.payment || "transaksi")} dan dicatat pada shift kasir pengaju yang masih terbuka.</p>` : ""}<label class="field">Catatan owner<input name="note" maxlength="300"></label><p data-void-send-status role="status"></p>`,
    voidRequest ? "Setujui & selesaikan void" : "Konfirmasi keputusan",
  );
  const isCurrent = paymentContext(ctx),
    requestId = id();
  const decision = d.querySelector('[name="decision"]'),
    refund = d.querySelector('[name="refundConfirmed"]');
  const updateDecision = () => {
    const approve = decision.value === "approved";
    const disposition = d.querySelector('[name="returnStock"]');
    if (disposition) disposition.disabled = !approve;
    if (refund) {
      refund.required = approve;
      refund.disabled = !approve;
      d.querySelector("[data-void-refund]").hidden = !approve;
      d.querySelector("[data-void-refund-note]").hidden = !approve;
    }
    submitted(d).textContent = voidRequest
      ? approve
        ? "Setujui & selesaikan void"
        : "Tolak permintaan"
      : "Konfirmasi keputusan";
  };
  decision.onchange = updateDecision;
  updateDecision();
  let saving = false,
    sentPayload;
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || !d.open || !isCurrent() || !isOwner(ctx.getState())) return;
    saving = true;
    submitted(d).disabled = true;
    try {
      const f = ev.currentTarget;
      if (!sentPayload) {
        if (decision.value === "approved" && refundRequired && !refund.checked)
          throw Object.assign(
            Error("Konfirmasi pengembalian pembayaran terlebih dahulu"),
            { definitive: true },
          );
        sentPayload = {
          id: requestId,
          approvalId: a.id,
          decision: decision.value,
          note: f.elements.namedItem("note").value,
          ...(ownerDisposition && decision.value === "approved"
            ? { returnStock: selectedDisposition(f) }
            : {}),
          ...(voidRequest
            ? { refundConfirmed: decision.value === "approved" && !!refund?.checked }
            : {}),
        };
      }
      const ok = await ctx.mutate("cashier_approval_decide", sentPayload, {
        throwOnError: true,
      });
      if (!ok)
        throw Error(
          "Keputusan belum terkonfirmasi. Periksa status sebelum mencoba lagi.",
        );
      if (!d.open || !isCurrent()) return;
      d.close();
      ctx.render();
      if (voidRequest)
        resultPopup(ctx, {
          success: true,
          title:
            sentPayload.decision === "approved"
              ? "Pesanan dibatalkan"
              : "Permintaan void ditolak",
          message:
            sentPayload.decision === "approved"
              ? "Void selesai dari akun owner. Alasan, refund, dan keputusan tersimpan."
              : "Pesanan tetap aktif dan tidak dibatalkan.",
          ...(sentPayload.decision === "approved" ? { orderId: a.details.orderId } : {}),
        });
    } catch (error) {
      if (error.definitive || s.stockDemo) sentPayload = undefined;
      if (d.open && isCurrent()) {
        err(d, error);
        if (sentPayload) {
          d.querySelectorAll("input, select, textarea").forEach(
            (field) => (field.disabled = true),
          );
          d.querySelector("[data-void-send-status]").textContent =
            "Status belum terkonfirmasi. Coba lagi dengan permintaan yang sama atau periksa status terbaru.";
          submitted(d).textContent = "Coba lagi";
        } else {
          d.querySelectorAll("input, select, textarea").forEach(
            (field) => (field.disabled = false),
          );
          d.querySelector("[data-void-send-status]").textContent = "";
          updateDecision();
        }
      }
    } finally {
      saving = false;
      if (d.open && isCurrent()) submitted(d).disabled = false;
    }
  };
  return d;
}
export function discountsPage(s) {
  if (!isOwner(s))
    return '<p class="error">Pengaturan dan persetujuan hanya untuk owner.</p>';
  const approvals = (s.cashierApprovals || []).filter(
    (a) =>
      (a.status === "pending" || (a.kind === "void" && a.status === "approved")) &&
      new Date(a.expires_at) > new Date(),
  );
  return `<div class="header-row"><div><h2>Diskon & Persetujuan</h2><p class="muted">Owner mengatur diskon dan menyetujui diskon / void per pesanan.</p></div><button id="new-discount" class="primary">+ Tambah diskon</button></div>${s.cashierVersion >= 54 ? "" : '<p class="error">Jalankan database/pos-cashier-controls.sql terlebih dahulu.</p>'}<section class="panel"><h3>Permintaan menunggu (${approvals.length})</h3><div class="approval-list">${approvals.map((a) => `<article class="approval-card"><div><b>${a.kind === "discount" ? "Diskon " + e(a.details.name) : "Void #" + e(receiptCode(a.details.orderId))}</b><p>${e(a.requested_name)} · ${e(s.stores.find((x) => x.id === a.store_id)?.name)}</p>${a.kind === "discount" ? `<p>${e(tableLabel(a.details.quote.tableNo))} · subtotal ${money(a.details.quote.subtotal)}<br>Potongan ${money(a.details.amount)}<br>${a.details.quote.lines.map((l) => e(s.products.find((x) => x.id === l.productId)?.name) + " × " + num(l.qty)).join(", ")}<br>${e(a.details.quote.note)}</p>` : `<p>${e(a.details.reason)} · refund ${money(a.details.total)}<br>${a.details.returnStock ? "Barang siap jual kembali ke stok" : "Stok tidak kembali"}</p>`}</div><button data-review-approval="${e(a.id)}">Periksa permintaan</button></article>`).join("") || '<p class="muted">Belum ada permintaan menunggu.</p>'}</div></section><section class="panel"><h3>Daftar diskon</h3><div data-list-rows="discounts">${(s.discounts || []).map((d) => `<div class="discount-row"><div><b>${e(policyLabel(d))}</b><small>${d.active ? "Aktif" : "Nonaktif"}</small></div><button data-edit-discount="${e(d.id)}">Ubah</button></div>`).join("") || '<p class="muted">Tambahkan diskon agar kasir dapat memilihnya.</p>'}</div></section>`;
}
export function bindDiscounts(ctx) {
  const s = ctx.getState();
  if (!isOwner(s)) return;
  const edit = (key) => {
    try {
      ready(s);
    } catch (error) {
      return ctx.toast(error.message);
    }
    const old = (s.discounts || []).find((d) => d.id === key),
      d = ctx.modal(
        old ? "Ubah diskon" : "Tambah diskon",
        `<label class="field">Nama diskon<input name="name" maxlength="80" value="${e(old?.name || "")}" required></label><label class="field">Jenis<select name="kind"><option value="percent" ${old?.kind === "percent" ? "selected" : ""}>Persen (%)</option><option value="amount" ${old?.kind === "amount" ? "selected" : ""}>Nominal tetap (Rp)</option>${s.stockDemo || s.lineDiscountVersion >= 148 ? `<option value="per_kg" ${old?.kind === "per_kg" ? "selected" : ""}>Nominal per kg (Rp/kg)</option>` : ""}</select></label><label class="field">Nilai<input type="number" name="value" min="0.01" step="any" value="${old?.value || ""}" required></label><label><input type="checkbox" name="active" ${old?.active !== false ? "checked" : ""}> Aktif</label>`,
      );
    const requestId = id(),
      discountId = old?.id || id();
    let saving = false;
    d.querySelector("form").onsubmit = async (ev) => {
      ev.preventDefault();
      if (saving) return;
      saving = true;
      try {
        const f = ev.currentTarget;
        await ctx.mutate(
          "discount_save",
          {
            id: requestId,
            discountId,
            expectedVersion: old?.version || 0,
            name: f.elements.namedItem("name").value,
            kind: f.elements.namedItem("kind").value,
            value: Number(f.elements.namedItem("value").value),
            active: f.elements.namedItem("active").checked,
          },
          { throwOnError: true },
        );
        d.close();
        ctx.render();
      } catch (error) {
        err(d, error);
      } finally {
        saving = false;
      }
    };
  };
  document.querySelector("#new-discount")?.addEventListener("click", () => edit());
  document
    .querySelectorAll("[data-edit-discount]")
    .forEach((b) => (b.onclick = () => edit(b.dataset.editDiscount)));
  document.querySelectorAll("[data-review-approval]").forEach((b) => {
    b.onclick = () => {
      const a = ctx
        .getState()
        .cashierApprovals.find((a) => a.id === b.dataset.reviewApproval);
      if (a) approvalDialog(ctx, a);
    };
  });
}
