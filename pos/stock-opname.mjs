export const stockOpnameActions = new Set([
  "stock_opname_create",
  "stock_opname_count",
  "stock_opname_submit",
  "stock_opname_approve",
  "stock_opname_cancel",
]);

export const stockOpnameStatuses = {
  draft: "Sedang dihitung",
  submitted: "Menunggu persetujuan",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};

export const stockOpnameStage = (status) =>
  ({ draft: "active", submitted: "pending", completed: "done", cancelled: "cancelled" })[
    status
  ] || "pending";

export const canStockOpname = (s) =>
  Boolean(
    s.stockOpnameVersion >= 141 &&
    !s.stockDemo &&
    (s.access?.stock || s.access?.backoffice),
  );

export const canApproveStockOpname = (s, workspace) =>
  canStockOpname(s) &&
  workspace === "backoffice" &&
  s.access?.backoffice &&
  ["owner", "admin"].includes(s.me?.role);

export function stockOpnameStores(s, storeId, workspace) {
  const stores = s.stores || [];
  return workspace === "backoffice" && s.access?.backoffice
    ? stores
    : stores.filter((store) => store.id === storeId);
}

export const opnameLineKey = (line) => line.kind + ":" + line.lotId;
export const opnameCounted = (line) =>
  line.physicalQty !== null && line.physicalQty !== undefined;
const round = (value) => Number(value.toFixed(6));
export function stockOpnameDifference(line) {
  if (!opnameCounted(line)) return null;
  return {
    qty: round(Number(line.physicalQty) - Number(line.systemQty)),
    pieces:
      line.kind === "fruit" ? Number(line.physicalPieces) - Number(line.systemPieces) : 0,
  };
}
export const opnameHasDifference = (line) => {
  const delta = stockOpnameDifference(line);
  return Boolean(
    delta && (delta.qty !== 0 || delta.pieces !== 0 || line.identityChanged),
  );
};
export function opnameIdentityChanged(line, barcodes) {
  const expected = (line.availableBarcodes || [])
    .filter((row) => row.status !== "missing")
    .map((row) => row.barcode);
  return (
    expected.length !== barcodes.length ||
    expected.some((code) => !barcodes.includes(code))
  );
}
export function stockOpnameSummary(session) {
  const lines = session.lines || [];
  return {
    total: lines.length,
    counted: lines.filter(opnameCounted).length,
    differences: lines.filter(opnameHasDifference).length,
    complete: lines.length > 0 && lines.every(opnameCounted),
  };
}

// A blank physical count is different from an explicit count of zero.
export function stockOpnameCount(line, input) {
  const reason = String(input.reason || "").trim();
  if (reason.length > 300) throw Error("Alasan maksimal 300 karakter.");
  let physicalQty, physicalPieces;
  const payload = { lotId: line.lotId, kind: line.kind, reason };
  if (line.kind === "fruit") {
    const codes = input.barcodes;
    if (!Array.isArray(codes) || codes.some((code) => typeof code !== "string"))
      throw Error("Scan barcode buah untuk mencatat hitungan.");
    if (new Set(codes).size !== codes.length)
      throw Error("Barcode yang sama tidak boleh dihitung dua kali.");
    const available = new Map(
      (line.availableBarcodes || []).map((row) => [row.barcode, row]),
    );
    let grams = 0;
    for (const code of codes) {
      const row = available.get(code);
      if (!row || !["available", "reject", "missing"].includes(row.status))
        throw Error(
          "Barcode tidak termasuk batch ini. Periksa cabang dan batch; barang baru harus melalui nota supplier.",
        );
      if (!Number.isFinite(Number(row.grams)) || Number(row.grams) <= 0)
        throw Error("Berat barcode tidak valid. Perbarui data sebelum menghitung.");
      grams += Number(row.grams);
    }
    physicalQty = round(grams / 1000);
    physicalPieces = codes.length;
    payload.barcodes = [...codes];
  } else if (line.kind === "unit") {
    const raw = String(input.qty ?? "").trim();
    if (!/^\d+(?:\.\d{1,6})?$/.test(raw))
      throw Error("Isi jumlah fisik; gunakan 0 bila barang tidak ditemukan.");
    physicalQty = Number(raw);
    if (
      !Number.isFinite(physicalQty) ||
      physicalQty > 1000000000 ||
      (["pcs", "porsi"].includes(line.unit) && !Number.isInteger(physicalQty))
    )
      throw Error("Jumlah fisik tidak valid; pcs dan porsi harus bilangan bulat.");
    if (line.maxQty != null && physicalQty > Number(line.maxQty))
      throw Error(
        "Jumlah melebihi penerimaan batch. Catat barang tambahan melalui nota supplier.",
      );
    payload.qty = physicalQty;
  } else throw Error("Jenis stok tidak dikenali.");
  if (
    opnameHasDifference({
      ...line,
      physicalQty,
      physicalPieces,
      identityChanged:
        line.kind === "fruit" && opnameIdentityChanged(line, payload.barcodes),
    }) &&
    reason.length < 3
  )
    throw Error("Isi alasan selisih minimal 3 karakter sebelum menyimpan hitungan.");
  return { payload, physicalQty, physicalPieces };
}

export function addOpnameBarcode(line, scanned, barcode) {
  if (scanned.includes(barcode)) throw Error("Barcode ini sudah dihitung.");
  const row = (line.availableBarcodes || []).find((entry) => entry.barcode === barcode);
  if (!row || !["available", "reject", "missing"].includes(row.status))
    throw Error(
      "Barcode tidak termasuk batch ini. Periksa cabang dan batch; barang baru harus melalui nota supplier.",
    );
  return [...scanned, barcode];
}
