import {
  grossSubtotal,
  netSubtotal,
  lineNet,
  productDiscountAmount,
  discountRateLabel,
} from "./line-discounts.mjs";
import { showWirelessDisplay } from "./customer-display-wireless-host.mjs";
import {
  customerSnapshot,
  publishCustomer,
  publishCustomerCart,
  getDisplayEpoch,
} from "./customer-display-channel.mjs";
import { paymentQRFields, bindPaymentQR } from "./payment-qr-ui.mjs";
import { memberFields, bindMemberPicker, memberReceipt } from "./crm-ui.mjs";
import { requireEnabledPayment, availablePayments } from "./payment-methods.mjs";
import { paymentOptions, paymentInfo } from "./payment-methods-ui.mjs";
import { cashierName, requireShift, activeShift } from "./cashier-shifts.mjs";
import { id, today, money, num, escape as e, receiptCode } from "./core.mjs";
import {
  isOwner,
  tableLabel,
  cashierQuote,
  checkoutTotals,
  findDiscountApproval,
  validPayment,
} from "./cashier.mjs";
import { checkOrder } from "./order-stock.mjs";
import { saleReceiptTable } from "./receipt-layout.mjs";
import { printReceipt } from "./receipt-printer.mjs";
import { receiptHeader, fillReceiptLogo, cachedStoreLogo } from "./store-profile.mjs";
import { readDeviceSettings } from "./device-settings.mjs";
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
    `${result ? `<p class="checkout-success" role="status">✓ ${e(result.message)}</p>` : ""}<div class="receipt-print">${s.stockDemo ? "<h3>DEMO · BUKAN TRANSAKSI NYATA</h3>" : ""}${receiptHeader(outlet)}${o.status === "cancelled" ? "<h3>VOID / DIBATALKAN</h3>" : ""}<p class="receipt-meta">${e(o.business_date)}<br>#${e(receiptCode(o.id))}<br>Kasir: ${e(cashierName(o))}${o.table_no ? ` · ${e(tableLabel(o.table_no))}` : ""}${o.note ? `<br>${e(o.note)}` : ""}</p>${memberReceipt(o)}${saleReceiptTable(o)}${o.void_meta ? `<p>Alasan void: ${e(o.void_meta.reason)}<br>Pelaksana: ${e(o.void_meta.byName)}<br>Persetujuan: ${e(o.void_meta.approvedName)}</p>` : ""}</div><p class="muted no-print">Transaksi sudah tersimpan. Menutup dialog printer hanya membatalkan cetak.</p><button id="print-order" type="button">Cetak struk</button>`,
    "Selesai",
  );
  // The POS print stylesheet hides every body child except a receipt dialog.
  d.classList.add("receipt-dialog", "cashier-receipt-dialog");
  d.querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    d.close();
  };
  d.querySelectorAll(".modal-actions .close").forEach((b) => (b.textContent = "Tutup"));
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
  const s = ctx.getState();
  if (!availablePayments(s, p.storeId).length)
    return ctx.toast("Tidak ada metode pembayaran aktif. Hubungi owner.");
  const d = ctx.modal(
    "Pembayaran pesanan",
    `<h3>${money(t.total)}</h3><p>${e(tableLabel(p.tableNo))}</p>${p.orderId ? memberFields(s) : `<p>${p.memberId ? "Member: " + e(p.memberName) : "Tanpa member"}</p>`}<label class="field">Metode pembayaran<select name="payment" required>${paymentOptions(s, p.storeId)}</select></label><label class="field">Uang diterima<input type="number" name="paid" min="${t.total}" step="any" value="${t.total}" required></label><p id="payment-change"></p><p class="payment-account-info" data-payment-info></p>${paymentQRFields(!!s.stockDemo)}<label class="payment-receive-confirm" data-receive-label hidden><input type="checkbox" name="paymentConfirmed"><span>Saya sudah memeriksa dan memastikan pembayaran berhasil di aplikasi / mesin EDC.</span></label><p class="muted">${s.stockDemo ? "Simulasi pembayaran demo." : "Pembayaran non-tunai dicatat manual setelah diverifikasi kasir."}</p>`,
    "Lanjut konfirmasi",
  );
  const picker = p.orderId ? bindMemberPicker(ctx, d, () => p.lines) : null;
  const f = d.querySelector("form"),
    method = f.elements.namedItem("payment"),
    amount = f.elements.namedItem("paid");
  let advanced = false,
    cancelled = false;
  const isCurrent = paymentContext(ctx);
  const display = (phase = "payment", qr = null) => {
    if (isCurrent() && !(advanced && phase === "payment"))
      publishCustomer(
        customerSnapshot(ctx.getState(), { ...p, payment: method.value }, t, phase, qr),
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
    if (amount.readOnly) amount.value = t.total;
    d.querySelector("#payment-change").textContent =
      "Kembalian: " + money(Math.max(0, Number(amount.value) - t.total));
  };
  const received = f.elements.namedItem("paymentConfirmed");
  const methodChanged = () => {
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
        ...p,
        ...(picker
          ? { memberId: picker.get()?.id || null, memberName: picker.get()?.name || null }
          : {}),
        payment: method.value,
        paid: amount.value,
        paymentConfirmed: method.value === "Tunai" || received.checked,
      };
      requireEnabledPayment(ctx.getState(), p.storeId, method.value);
      if (method.value !== "Tunai" && !received.checked)
        throw Error("Periksa dan konfirmasi pembayaran terlebih dahulu");
      validPayment(payment, t.total);
      advanced = true;
      d.close();
      display("confirming");
      confirmPayment(ctx, payment, t, onSaved);
    } catch (error) {
      err(d, error);
    }
  };
}
function confirmPayment(ctx, p, t, onSaved) {
  // Keep the confirmed payment independent of later edits to the displayed cart.
  p = structuredClone(p);
  const autoPrint = readDeviceSettings().printer.autoPrint;
  const s = ctx.getState(),
    d = ctx.modal(
      "Konfirmasi pembayaran",
      `<p><b>${e(tableLabel(p.tableNo))}</b> · ${e(p.note || "Tanpa catatan")}</p><p>${p.memberId ? "Member: " + e(p.memberName) : "Tanpa member"}</p><div class="checkout-review">${p.lines.map((l) => `<p>${e(s.products.find((x) => x.id === l.productId)?.name)} × ${num(l.qty)}${l.lineDiscount ? ` · ${e(l.lineDiscount.name)}${l.lineDiscount.kind === "per_kg" ? " · " + discountRateLabel(l.lineDiscount) : ""} (−${money(productDiscountAmount(l))})` : ""} <b>${money(lineNet(l))}</b></p>`).join("")}<hr><p>Subtotal <b>${money(t.subtotal)}</b></p><p>Diskon <b>−${money(t.discountAmount)}</b></p><p>Total dibayar <b>${money(t.total)}</b></p><p>${e(p.payment)} <b>${money(p.paid)}</b></p><p>Kembalian <b>${money(Number(p.paid) - t.total)}</b></p></div><p class="muted">${s.stockDemo ? "Ini transaksi demo." : autoPrint ? "Konfirmasi menyimpan transaksi dan membuka proses cetak struk." : "Konfirmasi menyimpan transaksi. Struk dapat dicetak dari detail pesanan."}</p><p id="confirmation-status" role="status"></p>`,
      autoPrint ? "Konfirmasi & cetak struk" : "Konfirmasi pembayaran",
    );
  const isCurrent = paymentContext(ctx);
  const display = (phase) => {
    if (isCurrent()) publishCustomer(customerSnapshot(ctx.getState(), p, t, phase));
  };
  let saving = false,
    done = false,
    cancelled = false,
    uncertain = false;
  const cancel = () => {
    if (done || cancelled || !isCurrent()) return;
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
  document.addEventListener("pos-operation-confirmed", confirmed);
  d.addEventListener("close", () => {
    document.removeEventListener("pos-operation-confirmed", confirmed);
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
    if (saving || done || cancelled || !d.open || !isCurrent()) return;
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
          ? { total: existing.total }
          : checkoutTotals(ctx.getState(), p);
        validPayment(p, current.total);
        requireEnabledPayment(ctx.getState(), p.storeId, p.payment);
        if (current.total !== t.total)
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
      uncertain = uncertain || (!s.stockDemo && sent && !error.definitive);
      if (cancelled || !d.open) return;
      display(uncertain ? "uncertain" : "cart");
      err(d, error);
      d.querySelector("#confirmation-status").textContent = uncertain
        ? "Status belum pasti. Periksa transaksi sebelum membayar lagi."
        : "";
    } finally {
      saving = false;
      if (!done && !cancelled && d.open && isCurrent()) {
        submitted(d).disabled = false;
        closeButtons.forEach((button) => (button.disabled = false));
      }
    }
  };
}
export function voidDialog(ctx, store, orderId) {
  const s = ctx.getState();
  try {
    ready(s);
  } catch (error) {
    return ctx.toast(error.message);
  }
  const o = s.orders.find((o) => o.id === orderId);
  if (!o || o.status === "cancelled")
    return ctx.toast("Pesanan sudah void atau tidak ditemukan");
  const approval = (s.cashierApprovals || [])
    .filter(
      (a) =>
        a.kind === "void" &&
        a.requested_by === s.me.id &&
        a.details.orderId === orderId &&
        a.status !== "used" &&
        new Date(a.expires_at) > new Date(),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const approved = approval?.status === "approved";
  const d = ctx.modal(
    approved ? "Konfirmasi void" : "Void pesanan",
    `<p>#${e(receiptCode(o.id))} · ${e(tableLabel(o.table_no))}<br>Total pengembalian: <b>${money(o.total)}</b></p>${approved ? `<p>Disetujui ${e(approval.decided_name)}<br>Alasan: ${e(approval.details.reason)}<br>${approval.details.returnStock ? "Barang siap jual yang layak dikembalikan ke stok." : "Barang yang telah keluar tidak dikembalikan ke stok."}</p>${o.payment_status === "paid" ? `<label><input type="checkbox" name="refundConfirmed" required> ${s.stockDemo ? "Konfirmasi simulasi refund" : "Saya sudah mengembalikan pembayaran kepada pelanggan"}</label><p class="muted">Refund dicatat sebagai ${e(o.payment)} pada shift kasir yang memproses pengembalian.</p>` : ""}` : `<label class="field">Alasan void<input name="reason" minlength="3" maxlength="300" required></label><label class="field">Barang siap jual<select name="returnStock"><option value="false">Tidak kembali / tidak layak jual</option><option value="true">Kembali dan masih layak jual</option></select></label>${approval ? `<p>${e(statusName[approval.status])}</p>` : ""}`}<p class="muted">Bahan menu yang sudah dibuat kitchen tidak kembali menjadi stok. Bahan yang belum dipakai dilepas dari cadangan.</p>`,
    approved
      ? "Konfirmasi void"
      : isOwner(s)
        ? "Setujui void"
        : "Minta persetujuan owner",
  );
  if (approval?.status === "pending") {
    submitted(d).disabled = true;
    return d;
  }
  let saving = false,
    requestId = id();
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return;
    saving = true;
    try {
      const f = ev.currentTarget;
      let payload = { id: requestId, storeId: store, date: today(), orderId };
      if (approved) {
        if (o.payment_status === "paid") requireShift(ctx.getState(), store);
        payload = {
          ...payload,
          approvalId: approval.id,
          refundConfirmed: !!f.elements.namedItem("refundConfirmed")?.checked,
        };
        await ctx.mutate("order_void", payload, { throwOnError: true });
        d.close();
        ctx.render();
        resultPopup(ctx, {
          success: true,
          title: "Pesanan dibatalkan",
          message: "Void tersimpan beserta alasan dan persetujuan owner.",
          orderId,
        });
      } else {
        await ctx.mutate(
          "cashier_approval_request",
          {
            ...payload,
            kind: "void",
            reason: f.elements.namedItem("reason").value,
            returnStock: f.elements.namedItem("returnStock").value === "true",
          },
          { throwOnError: true },
        );
        d.close();
        ctx.render();
        if (isOwner(s)) voidDialog(ctx, store, orderId);
        else
          resultPopup(ctx, {
            success: true,
            title: "Permintaan void terkirim",
            message: "Menunggu persetujuan owner. Pesanan belum dibatalkan.",
          });
      }
    } catch (error) {
      err(d, error);
    } finally {
      saving = false;
    }
  };
  return d;
}
export function discountsPage(s) {
  if (!isOwner(s))
    return '<p class="error">Pengaturan dan persetujuan hanya untuk owner.</p>';
  const approvals = (s.cashierApprovals || []).filter(
    (a) => a.status === "pending" && new Date(a.expires_at) > new Date(),
  );
  return `<div class="header-row"><div><h2>Diskon & Persetujuan</h2><p class="muted">Owner mengatur diskon dan menyetujui diskon / void per pesanan.</p></div><button id="new-discount" class="primary">+ Tambah diskon</button></div>${s.cashierVersion >= 54 ? "" : '<p class="error">Jalankan database/pos-cashier-controls.sql terlebih dahulu.</p>'}<section class="panel"><h3>Permintaan menunggu (${approvals.length})</h3><div class="approval-list">${approvals.map((a) => `<article class="approval-card"><div><b>${a.kind === "discount" ? "Diskon " + e(a.details.name) : "Void #" + e(receiptCode(a.details.orderId))}</b><p>${e(a.requested_name)} · ${e(s.stores.find((x) => x.id === a.store_id)?.name)}</p>${a.kind === "discount" ? `<p>${e(tableLabel(a.details.quote.tableNo))} · subtotal ${money(a.details.quote.subtotal)}<br>Potongan ${money(a.details.amount)}<br>${a.details.quote.lines.map((l) => e(s.products.find((x) => x.id === l.productId)?.name) + " × " + num(l.qty)).join(", ")}<br>${e(a.details.quote.note)}</p>` : `<p>${e(a.details.reason)} · refund ${money(a.details.total)}<br>${a.details.returnStock ? "Barang siap jual kembali ke stok" : "Stok tidak kembali"}</p>`}</div><button data-review-approval="${e(a.id)}">Periksa permintaan</button></article>`).join("") || '<p class="muted">Belum ada permintaan menunggu.</p>'}</div></section><section class="panel"><h3>Daftar diskon</h3>${(s.discounts || []).map((d) => `<div class="discount-row"><div><b>${e(policyLabel(d))}</b><small>${d.active ? "Aktif" : "Nonaktif"}</small></div><button data-edit-discount="${e(d.id)}">Ubah</button></div>`).join("") || '<p class="muted">Tambahkan diskon agar kasir dapat memilihnya.</p>'}</section>`;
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
  document.querySelectorAll("[data-review-approval]").forEach(
    (b) =>
      (b.onclick = () => {
        const a = ctx
          .getState()
          .cashierApprovals.find((a) => a.id === b.dataset.reviewApproval);
        const d = ctx.modal(
          "Persetujuan owner",
          `<p>${e(a.requested_name)} meminta ${a.kind === "discount" ? "diskon " + e(a.details.name) + " sebesar " + money(a.details.amount) : "void " + money(a.details.total)}</p><p>${a.kind === "discount" ? e(tableLabel(a.details.quote.tableNo)) + " · " + e(a.details.quote.note) : e(a.details.reason)}</p><label class="field">Keputusan<select name="decision"><option value="approved">Setujui</option><option value="rejected">Tolak</option></select></label><label class="field">Catatan owner<input name="note" maxlength="300"></label>`,
          "Konfirmasi keputusan",
        );
        const requestId = id();
        let saving = false;
        d.querySelector("form").onsubmit = async (ev) => {
          ev.preventDefault();
          if (saving) return;
          saving = true;
          try {
            const f = ev.currentTarget;
            await ctx.mutate(
              "cashier_approval_decide",
              {
                id: requestId,
                approvalId: a.id,
                decision: f.elements.namedItem("decision").value,
                note: f.elements.namedItem("note").value,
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
      }),
  );
}
