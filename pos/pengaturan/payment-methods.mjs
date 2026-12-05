// Shared by settings, checkout and demo. Historical transaction labels stay unchanged.
export const paymentCatalogVersion = 143;
export const paymentGroups = [
  { id: "cash", name: "Tunai", hint: "Uang fisik yang masuk ke laci kasir." },
  { id: "qris", name: "QRIS", hint: "Catat pembayaran dari QRIS toko." },
  {
    id: "bank",
    name: "Transfer Bank",
    hint: "Satu pilihan Transfer untuk pembayaran ke rekening toko.",
  },
  {
    id: "card",
    name: "Kartu Debit / Kredit",
    hint: "Pilih bank kartu debit atau kartu kredit untuk pembayaran melalui EDC toko.",
  },
  {
    id: "ewallet",
    name: "E-Wallet",
    hint: "Pembayaran langsung melalui dompet digital.",
  },
  {
    id: "ecommerce",
    name: "E-Commerce",
    hint: "Pesanan yang sudah dibayar melalui marketplace.",
  },
  {
    id: "delivery",
    name: "Pesan Antar",
    hint: "Pesanan yang sudah dibayar melalui aplikasi pesan antar.",
  },
];
const rows = [
  ["cash", "cash", "Tunai"],
  ["qris", "qris", "QRIS"],
  ["transfer", "bank", "Transfer"],
  ["debit", "card", "Kartu Debit"],
  ["debit_bca", "card", "Debit BCA"],
  ["debit_bri", "card", "Debit BRI"],
  ["debit_bni", "card", "Debit BNI"],
  ["debit_mandiri", "card", "Debit Mandiri"],
  ["debit_cimb", "card", "Debit CIMB Niaga"],
  ["debit_permata", "card", "Debit Permata"],
  ["debit_bsi", "card", "Debit BSI"],
  ["credit", "card", "Kartu Kredit"],
  ["gopay", "ewallet", "GoPay"],
  ["ovo", "ewallet", "OVO"],
  ["dana", "ewallet", "DANA"],
  ["shopeepay", "ewallet", "ShopeePay"],
  ["linkaja", "ewallet", "LinkAja"],
  ["shopee", "ecommerce", "Shopee"],
  ["tokopedia", "ecommerce", "Tokopedia"],
  ["tiktok", "ecommerce", "TikTok Shop"],
  ["lazada", "ecommerce", "Lazada"],
  ["marketplace_other", "ecommerce", "E-Commerce Lainnya"],
  ["gofood", "delivery", "GoFood"],
  ["grabfood", "delivery", "GrabFood"],
  ["shopeefood", "delivery", "ShopeeFood"],
];
export const paymentMethods = rows.map(([id, group, label]) => ({ id, group, label }));
const legacyBankIds = ["bca", "bri", "bni", "mandiri", "cimb", "permata", "bsi"];
const legacyPaymentLabels = new Set([
  "Transfer BCA",
  "Transfer BRI",
  "Transfer BNI",
  "Transfer Mandiri",
  "Transfer CIMB Niaga",
  "Transfer Permata",
  "Transfer BSI",
]);
// Known historical labels remain valid data; only availablePayments permits new sales.
export const isPaymentLabel = (label) =>
  paymentMethods.some((m) => m.label === label) || legacyPaymentLabels.has(label);
export function defaultPaymentSettings() {
  return {
    groups: Object.fromEntries(
      paymentGroups.map((g) => [g.id, ["cash", "qris", "bank"].includes(g.id)]),
    ),
    methods: Object.fromEntries(
      paymentMethods.map((m) => [
        m.id,
        {
          enabled: !m.id.startsWith("debit_"),
          bank: "",
          accountName: "",
          accountNumber: "",
          note: "",
        },
      ]),
    ),
  };
}
export function normalizePaymentSettings(input) {
  if (!input || typeof input !== "object" || !input.groups || !input.methods)
    throw Error("Pengaturan pembayaran tidak valid");
  if (
    Object.keys(input).some((k) => !["groups", "methods"].includes(k)) ||
    Object.keys(input.groups).some((k) => !paymentGroups.some((g) => g.id === k)) ||
    Object.keys(input.methods).some((k) => !paymentMethods.some((m) => m.id === k))
  )
    throw Error("Metode pembayaran tidak dikenal");
  const result = { groups: {}, methods: {} };
  for (const g of paymentGroups) {
    if (typeof input.groups[g.id] !== "boolean")
      throw Error("Status kategori tidak valid");
    result.groups[g.id] = input.groups[g.id];
  }
  for (const m of paymentMethods) {
    const v = input.methods[m.id];
    if (!v || typeof v.enabled !== "boolean") throw Error("Status metode tidak valid");
    if (
      Object.keys(v).some(
        (k) => !["enabled", "bank", "accountName", "accountNumber", "note"].includes(k),
      )
    )
      throw Error("Detail metode tidak valid");
    const clean = { enabled: v.enabled };
    for (const [key, max] of [
      ["bank", 60],
      ["accountName", 100],
      ["accountNumber", 50],
      ["note", 200],
    ]) {
      if (
        typeof v[key] !== "string" ||
        v[key].length > max ||
        /[\u0000-\u001f\u007f]/.test(v[key])
      )
        throw Error("Detail rekening / catatan tidak valid");
      clean[key] = v[key].trim();
    }
    result.methods[m.id] = clean;
  }
  if (!paymentMethods.some((m) => result.groups[m.group] && result.methods[m.id].enabled))
    throw Error("Aktifkan minimal satu metode pembayaran");
  return result;
}
export function paymentSettingsFor(s, storeId) {
  const defaults = defaultPaymentSettings(),
    entry = s.paymentSettings?.find((x) => x.storeId === storeId),
    config = entry?.config;
  // Old bank-transfer settings are not debit settings. Keep their stored history,
  // but expose only current choices and leave new debit banks off by default.
  const projected = {
    storeId,
    revision: 0,
    ...entry,
    config: {
      groups: Object.fromEntries(
        paymentGroups.map((g) => [g.id, config?.groups?.[g.id] ?? defaults.groups[g.id]]),
      ),
      methods: Object.fromEntries(
        paymentMethods.map((m) => [
          m.id,
          { ...defaults.methods[m.id], ...config?.methods?.[m.id] },
        ]),
      ),
    },
  };
  if (
    s.paymentMethodsVersion >= paymentCatalogVersion &&
    legacyBankIds.some((key) => config?.methods?.[key]?.enabled === true)
  )
    projected.config.methods.transfer.enabled = true;
  return projected;
}
export function availablePayments(s, storeId) {
  const config = paymentSettingsFor(s, storeId).config;
  // Old databases continue to offer only their established methods until SQL 084 is installed.
  return paymentMethods
    .filter(
      (m) =>
        (s.paymentMethodsVersion >= 84 || ["cash", "qris", "transfer"].includes(m.id)) &&
        (s.paymentMethodsVersion >= paymentCatalogVersion ||
          !m.id.startsWith("debit_")) &&
        config.groups[m.group] &&
        config.methods[m.id]?.enabled,
    )
    .map((m) => ({ ...m, ...config.methods[m.id] }));
}
export function requireEnabledPayment(s, storeId, label) {
  const m = availablePayments(s, storeId).find((m) => m.label === label);
  if (!m)
    throw Error(
      "Metode pembayaran tidak aktif di outlet ini. Pilih kembali metode pembayaran.",
    );
  return m;
}
export function savePaymentSettingsDemo(s, p) {
  if (s.me?.role !== "owner")
    throw Error("Hanya owner yang dapat mengatur metode pembayaran");
  if (!s.stores.some((x) => x.id === p.storeId)) throw Error("Outlet tidak tersedia");
  const old = paymentSettingsFor(s, p.storeId);
  if (old.revision !== p.expectedRevision)
    throw Error("Pengaturan berubah. Muat ulang sebelum menyimpan.");
  const config = normalizePaymentSettings(p.config);
  s.paymentSettings ||= [];
  s.paymentSettings = s.paymentSettings.filter((x) => x.storeId !== p.storeId);
  s.paymentSettings.push({
    storeId: p.storeId,
    revision: old.revision + 1,
    config,
    eventId: p.id,
  });
}
