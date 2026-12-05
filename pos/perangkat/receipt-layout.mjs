import { escape as e, money, num } from "../sistem/core.mjs";
import { storedCashRounding } from "../cashier/cash-rounding.mjs";
import {
  displayedUnitPrice,
  grossSubtotal,
  lineNet,
  netSubtotal,
  productDiscountAmount,
} from "../cashier/line-discounts.mjs";

const pair = (label, value, strong = false) =>
  `<tr${strong ? ' class="receipt-grand-total"' : ""}><th scope="row">${e(label)}</th><td>${e(value)}</td></tr>`;

export function saleReceiptTable(order) {
  const items = order.lines
    .map((line) => {
      const unit = String(line.unit || "").toLowerCase();
      const discount = line.lineDiscount;
      const rate = money(displayedUnitPrice(line));
      const quantity = `${num(line.qty)} ${unit} × ${rate}`;
      const promotion = discount
        ? `<span class="receipt-item-detail">${e(discount.name)}${discount.kind === "per_kg" ? ` · ${money(discount.value)}/kg` : ""} (−${money(productDiscountAmount(line))})</span>`
        : "";
      return `<tr><td><strong>${e(line.name)}</strong><span class="receipt-item-detail">${e(quantity)}</span>${line.physical ? `<span class="receipt-item-detail">${e(line.physical)}</span>` : ""}${promotion}</td><td>${money(line.receiptAmount ?? lineNet(line))}</td></tr>`;
    })
    .join("");
  const gross = order.subtotal ?? grossSubtotal(order.lines);
  const hasItemDiscount = order.lines.some((l) => l.lineDiscount);
  const paid = Number(order.paid);
  const change = order.change ?? paid - order.total;
  const rounding = storedCashRounding(order);
  return `<table class="receipt-bill"><thead><tr><th scope="col">Produk</th><th scope="col">Subtotal</th></tr></thead><tbody>${items}</tbody>
  <tbody class="receipt-totals">${pair("Subtotal", money(gross))}
    ${hasItemDiscount ? pair("Diskon produk", "−" + money(gross - netSubtotal(order.lines))) : ""}
    ${order.discount ? pair("Diskon " + order.discount.name, "−" + money(order.discount.amount)) : ""}
    ${order.discount?.approvedName ? `<tr><td colspan="2">Disetujui: ${e(order.discount.approvedName)}</td></tr>` : ""}
    ${rounding ? pair("Pembulatan", money(rounding)) : ""}
    ${pair("Total", money(order.total), true)}
    ${pair("Pembayaran", order.payment)}
    ${order.payment === "Tunai" || change ? pair("Diterima", money(paid)) + pair("Kembalian", money(change)) : ""}</tbody></table>`;
}
