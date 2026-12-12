import { num } from "../sistem/core.mjs";
import { matchesSearchWords } from "../produk/product-search.mjs";
import { netSubtotal, lineNet } from "../cashier/line-discounts.mjs";
import { inTransitLots } from "../sistem/warehouse-flow.mjs";
// Quantities in ancestry are equivalents of the original fruit, used internally
// for attribution. Physical stock is always shown in each product's own unit.
export function batchReports(s, store = "") {
  const lots = new Map(
      [...s.lots, ...s.unitLots, ...inTransitLots(s)].map((l) => [l.id, l]),
    ),
    origins = new Map((s.origins || []).map((o) => [o.lot_id, o.inputs]));
  const seen = new Set((s.rejectRecords || []).map((r) => r.id));
  const records = [
    ...(s.rejectRecords || []),
    ...(s.wasteRuns || [])
      .filter((w) => !seen.has(w.id))
      .map((w) => ({ ...w, kind: "legacy", stage: 1 })),
  ];
  for (const r of [...(s.wasteRuns || []), ...(s.rejectRecords || [])]) {
    if (r.voided) continue;
    const parent = r.kind === "direct" ? r.rejectLotId || r.sourceLotId : r.sourceLotId;
    for (const o of r.outputs || []) {
      if (origins.has(o.lotId)) continue;
      if (r.kind === "coral") origins.set(o.lotId, [{ lotId: parent, qty: r.kg }]);
      else if (o.weightKg > 0 && r.outputKg > 0) {
        // Older batches allocated cost by net weight alone.
        const share = o.costShare ?? o.weightKg / r.outputKg;
        origins.set(o.lotId, [{ lotId: parent, qty: r.kg * share }]);
      }
    }
  }
  for (const r of s.productions || [])
    if (!r.voided && !origins.has(r.id) && r.used) origins.set(r.id, r.used);
  const cache = new Map();
  function ancestry(key, path = new Set()) {
    if (cache.has(key)) return cache.get(key);
    if (path.has(key)) return new Map();
    const l = lots.get(key),
      result = new Map();
    if (!l) return result;
    const next = new Set(path).add(key);
    const add = (parents, ratio) => {
      for (const [root, n] of parents)
        result.set(root, (result.get(root) || 0) + n * ratio);
    };
    if (origins.has(key)) {
      const denominator = l.receivedQty ?? l.receivedKg;
      if (denominator > 0)
        for (const from of origins.get(key))
          add(ancestry(from.lotId, next), from.qty / denominator);
    } else if (l.sourceLotId && lots.has(l.sourceLotId))
      add(ancestry(l.sourceLotId, next), 1);
    else if (l.kg !== undefined) result.set(l.id, 1);
    cache.set(key, result);
    return result;
  }
  // Central supplier attribution excludes internal transfer markup at every generation.
  const costCache = new Map();
  function supplierCost(key, path = new Set()) {
    if (costCache.has(key)) return costCache.get(key);
    if (path.has(key)) return null;
    const l = lots.get(key);
    if (!l) return null;
    const next = new Set(path).add(key);
    let cost;
    if (origins.has(key)) {
      const denominator = l.receivedQty ?? l.receivedKg,
        inputs = origins
          .get(key)
          .map((x) => ({ ...x, cost: supplierCost(x.lotId, next) }));
      cost =
        denominator > 0 && inputs.every((x) => x.cost != null)
          ? inputs.reduce((n, x) => n + x.qty * x.cost, 0) / denominator
          : null;
    } else if (l.sourceLotId && lots.has(l.sourceLotId))
      cost = supplierCost(l.sourceLotId, next);
    else cost = l.supplierUnitCost ?? l.unitCost ?? null;
    costCache.set(key, cost);
    return cost;
  }
  const reports = new Map(
    s.lots
      .filter((l) => !l.sourceLotId || !lots.has(l.sourceLotId))
      .map((root) => [
        root.id,
        {
          root,
          openingVoided: root.kind === "opening" && root.openingStatus === "voided",
          relatedStores: new Set([root.storeId]),
          transitKg: 0,
          stock: [],
          records: [],
          journal: [],
          pendingOrders: new Set(),
          readyKg: 0,
          readyPieces: 0,
          rejectKg: 0,
          rejectPieces: 0,
          otherFruitKg: 0,
          markedKg: 0,
          markedPieces: 0,
          processedKg: 0,
          firstLossKg: 0,
          coralKg: 0,
          fleshKg: 0,
          secondLossKg: 0,
          soldKg: 0,
          soldPieces: 0,
          soldEquivalent: 0,
          lostEquivalent: 0,
          adjustedEquivalent: 0,
          remainingEquivalent: 0,
          fruitRevenue: 0,
          allocatedRevenue: 0,
          revenueIncomplete: false,
          scopeIncomplete: !!root.sourceLotId && !lots.has(root.sourceLotId),
        },
      ]),
  );
  const distribute = (key, quantity, fn) => {
    for (const [root, factor] of ancestry(key)) {
      const r = reports.get(root);
      if (r) fn(r, quantity * factor);
    }
  };
  for (const l of lots.values()) {
    const qty = l.kg ?? l.qty;
    if (!(qty > 1e-8)) continue;
    distribute(l.id, qty, (r, equivalent) => {
      r.relatedStores.add(l.storeId);
      if (l.transit) {
        r.relatedStores.add(l.targetStoreId);
        r.transitKg += l.kg || 0;
      }
      r.remainingEquivalent += equivalent;
      r.stock.push({ lot: l, equivalent, mixed: ancestry(l.id).size > 1 });
      if (l.kg !== undefined) {
        if (l.quality === "reject") {
          r.rejectKg += l.kg;
          r.rejectPieces += l.pieces;
        } else if (l.quality === "ready") {
          r.readyKg += l.kg;
          r.readyPieces += l.pieces;
        } else r.otherFruitKg += l.kg;
      }
    });
  }
  for (const record of records) {
    const shares = ancestry(record.sourceLotId),
      denom = [...shares.values()].reduce((a, b) => a + b, 0);
    for (const [root, factor] of shares) {
      const r = reports.get(root);
      if (!r) continue;
      r.relatedStores.add(record.storeId);
      r.records.push(record);
      if (record.voided) continue;
      const share = denom ? factor / denom : 0;
      if (["mark", "direct"].includes(record.kind)) {
        r.markedKg += record.markedKg * share;
        r.markedPieces += record.markedPieces * share;
      }
      if (["process", "direct", "legacy"].includes(record.kind)) {
        r.processedKg += record.kg * share;
        r.firstLossKg += record.lossKg * share;
        if (record.outputKg === 0) r.lostEquivalent += record.kg * factor;
      }
      if (record.kind === "coral") {
        r.coralKg += record.kg * share;
        r.fleshKg += record.outputKg * share;
        r.secondLossKg += record.lossKg * share;
      }
      if (record.kind === "loss") r.lostEquivalent += record.qty * factor;
    }
  }
  const isPaid = (o) =>
    o.payment_status === "paid" || (!o.payment_status && o.status === "paid");
  for (const order of s.orders || []) {
    if (order.status === "cancelled") {
      if (order.void_meta) {
        for (const c of order.consumption || []) {
          const returned = (order.void_meta.returned || [])
            .filter((x) => x.lotId === c.lotId && x.lineId === c.lineId)
            .reduce((n, x) => n + x.qty, 0);
          distribute(
            c.lotId,
            Math.max(0, c.qty - returned),
            (r, q) => (r.lostEquivalent += q),
          );
        }
      }
      continue;
    }
    if (!isPaid(order)) continue;
    const gross = netSubtotal(order.lines);
    for (const line of order.lines) {
      const consumed = (order.consumption || []).filter((c) => c.lineId === line.lineId),
        costOf = (c) => (s.warehouseVersion ? supplierCost(c.lotId) : c.unitCost),
        known = consumed.length > 0 && consumed.every((c) => costOf(c) != null),
        base = known ? consumed.reduce((n, c) => n + c.qty * costOf(c), 0) : null,
        revenue = gross > 0 ? (lineNet(line) * order.total) / gross : 0;
      if (line.itemType === "fruit")
        distribute(line.lotId, 1, (r) => {
          r.soldKg += line.kg;
          r.soldPieces += line.pieces;
          r.fruitRevenue += revenue;
        });
      for (const c of consumed)
        distribute(c.lotId, c.qty, (r, equivalent) => {
          r.soldEquivalent += equivalent;
          if (order.status !== "paid") r.pendingOrders.add(order.id);
          if (line.itemType !== "fruit") {
            if (base > 0 && r.root.unitCost != null)
              r.allocatedRevenue += (revenue * equivalent * r.root.unitCost) / base;
            else r.revenueIncomplete = true;
          }
        });
    }
  }
  for (const sale of s.sales || [])
    if (!sale.voided)
      for (const line of sale.lines) {
        if (line.kind === "unit") {
          const base =
            line.qty * (s.warehouseVersion ? supplierCost(line.lotId) : line.unitCost);
          distribute(line.lotId, line.qty, (r, equivalent) => {
            r.soldEquivalent += equivalent;
            if (base > 0 && r.root.unitCost != null)
              r.allocatedRevenue += (line.total * equivalent * r.root.unitCost) / base;
            else r.revenueIncomplete = true;
          });
        } else
          distribute(line.lotId, line.kg, (r, q) => {
            r.soldEquivalent += q;
            r.soldKg += line.kg;
            r.soldPieces += line.pieces;
            r.fruitRevenue += line.total;
          });
      }
  // Legacy physical losses remain traceable where the permitted event payload is available.
  for (const event of s.events || [])
    if (event.action === "inventory_loss") {
      for (const j of s.journal || [])
        if (j.event_id === event.id)
          distribute(j.lot_id, -j.qty, (r, q) => (r.lostEquivalent += q));
    }
  const opnameEvents = new Set(
    (s.events || [])
      .filter((event) => event.action === "stock_opname_approve")
      .map((event) => event.id),
  );
  for (const j of s.journal || [])
    if (j.action === "stock_opname_approve" || opnameEvents.has(j.event_id))
      distribute(j.lot_id, Number(j.qty), (r, q) => (r.adjustedEquivalent += q));
  // Non-finance readers get physical journals, but no order cost/consumption document.
  // Net stock out to orders still reconciles the batch without exposing prices or cost.
  if (s.access && !s.access.finance) {
    for (const r of reports.values()) r.soldEquivalent = 0;
    const actions = new Map((s.events || []).map((e) => [e.id, e.action]));
    for (const j of s.journal || [])
      if (
        [
          "sale",
          "wholesale_sale",
          "void",
          "order_create",
          "order_start",
          "order_direct",
          "order_void",
        ].includes(actions.get(j.event_id))
      )
        distribute(j.lot_id, -j.qty, (r, q) => (r.soldEquivalent += q));
  }
  for (const order of s.batchOpenOrders || [])
    for (const lot of order.lotIds || [])
      distribute(lot, 1, (r) => r.pendingOrders.add(order.id));
  for (const move of s.movements || [])
    if (move.kind === "Transfer" && !s.stores.some((st) => st.id === move.toStoreId))
      distribute(move.lotId, 1, (r) => (r.scopeIncomplete = true));
  for (const j of s.journal || [])
    distribute(j.lot_id, 1, (r) => {
      r.relatedStores.add(j.store_id);
      r.journal.push(j);
    });
  return [...reports.values()]
    .map((r) => {
      const untraced =
        (r.openingVoided ? 0 : r.root.receivedKg) +
        r.adjustedEquivalent -
        r.remainingEquivalent -
        r.soldEquivalent -
        r.lostEquivalent;
      const known = r.root.unitCost != null;
      return {
        ...r,
        untraced,
        remainingCost: known ? r.remainingEquivalent * r.root.unitCost : null,
        cogs: known ? r.soldEquivalent * r.root.unitCost : null,
        lossCost: known ? r.lostEquivalent * r.root.unitCost : null,
        adjustmentCost: known ? -r.adjustedEquivalent * r.root.unitCost : null,
        totalCost: r.openingVoided
          ? 0
          : (r.root.totalCost ?? (known ? r.root.receivedKg * r.root.unitCost : null)),
        status: r.scopeIncomplete
          ? "scope"
          : Math.abs(untraced) > 1e-5
            ? "review"
            : r.stock.length || r.pendingOrders.size
              ? "active"
              : "closed",
      };
    })
    .filter((r) => !store || r.relatedStores.has(store))
    .sort(
      (a, b) =>
        b.root.date.localeCompare(a.root.date) || a.root.id.localeCompare(b.root.id),
    );
}

export function filteredBatches(rows, s, f) {
  const catalog = new Map(s.products.map((p) => [p.id, p]));
  return rows.filter((r) => {
    const p = catalog.get(r.root.productId);
    return (
      (!f.store || r.relatedStores.has(f.store)) &&
      (!f.supplier || r.root.supplierId === f.supplier) &&
      (!f.status || r.status === f.status) &&
      (!f.from || r.root.date >= f.from) &&
      (!f.to || r.root.date <= f.to) &&
      (!f.query || matchesSearchWords([p?.name, p?.sku, r.root.note, r.root.id], f.query))
    );
  });
}

export function batchOutputSummary(record) {
  return (record.outputs || [])
    .filter((output) => output.qty > 0)
    .map((output) => `${output.name || output.label} · ${num(output.qty)} ${output.unit}`)
    .join(", ");
}
