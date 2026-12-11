import { isOwner } from "./cashier.mjs";

export function voidStatus(order, request) {
  if (order?.status === "cancelled" || request?.status === "used") return "Void selesai";
  if (request?.status === "rejected") return "Ditolak";
  if (request?.status === "expired" || Date.parse(request?.expires_at) <= Date.now())
    return "Kedaluwarsa";
  return request?.status === "approved" ? "Disetujui" : "Menunggu owner";
}

// One row per transaction, including older cancellations without an approval record.
export function orderVoidHistory(state, store) {
  const orders = new Map(
    (state.orders || []).filter((o) => o.store_id === store).map((o) => [o.id, o]),
  );
  const rows = new Map();
  for (const order of orders.values()) {
    if (order.status === "cancelled") rows.set(order.id, { orderId: order.id, order });
  }
  for (const request of state.cashierApprovals || []) {
    const orderId = request.details?.orderId;
    if (
      !orderId ||
      request.store_id !== store ||
      request.kind !== "void" ||
      (!isOwner(state) && request.requested_by !== state.me?.id)
    )
      continue;
    const previous = rows.get(orderId)?.request;
    if (previous && (previous.created_at || "") > (request.created_at || "")) continue;
    rows.set(orderId, { orderId, order: orders.get(orderId), request });
  }
  const date = ({ order, request }) =>
    request?.created_at || order?.void_meta?.date || order?.business_date || "";
  return [...rows.values()].sort((a, b) => date(b).localeCompare(date(a)));
}
