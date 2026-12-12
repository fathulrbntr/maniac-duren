"use strict";
(function (root) {
  const types = { durian: "Durian", makanan: "Makanan", minuman: "Minuman" };
  const menuType = (value) => (Object.hasOwn(types, value) ? value : "durian");
  function documentData(data) {
    if (Array.isArray(data)) return { cartEnabled: true, products: data };
    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.products) ||
      typeof data.cartEnabled !== "boolean"
    )
      throw Error("Format menu tidak valid.");
    return { cartEnabled: data.cartEnabled, products: data.products };
  }
  function price(value) {
    if (value == null || value === "") return null;
    if (typeof value !== "number" && !(typeof value === "string" && /^\d+$/.test(value)))
      throw Error("Harga harus angka Rupiah utuh atau kosong untuk Stok Habis.");
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0 || n > 1000000000)
      throw Error(
        "Harga harus antara Rp. 0,00 dan Rp. 1.000.000.000,00 dalam rupiah utuh.",
      );
    return n;
  }
  const rupiahDigits = new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const money = (n) => "Rp. " + rupiahDigits.format(n);
  function migrate(items) {
    if (!Array.isArray(items)) return items;
    return items.map((item) => {
      if (!item || typeof item.price !== "string" || /^\d*$/.test(item.price))
        return item;
      const m = item.price.match(
        /^(?:Mulai\s+)?Rp\.?\s*([\d.]+)(?:,00)?(?:\s*\/\s*(kg|porsi|paket|box|buah))?$/i,
      );
      return {
        ...item,
        price: m ? Number(m[1].replaceAll(".", "")) : null,
        unit: item.unit || m?.[2]?.toLowerCase() || "porsi",
      };
    });
  }
  function reconcile(cart, products) {
    if (!Array.isArray(cart)) return [];
    const result = new Map();
    cart.forEach((line) => {
      if (
        !line ||
        !products.some((p) => p.id === line.id && p.price !== null) ||
        !Number.isInteger(line.qty) ||
        line.qty < 1
      )
        return;
      result.set(line.id, {
        id: line.id,
        qty: Math.min(99, (result.get(line.id)?.qty || 0) + line.qty),
        note: typeof line.note === "string" ? line.note.slice(0, 300) : "",
      });
    });
    return [...result.values()];
  }
  const total = (cart, products) =>
    cart.reduce(
      (sum, line) =>
        sum + (products.find((p) => p.id === line.id)?.price || 0) * line.qty,
      0,
    );
  function message(cart, products) {
    return [
      "Halo Maniac Duren, saya ingin pesan:",
      ...cart.map((line, i) => {
        const p = products.find((p) => p.id === line.id);
        return `${i + 1}. ${p.name} — ${line.qty} ${p.unit} × ${money(p.price)} = ${money(p.price * line.qty)}${line.note ? "\n   Catatan: " + line.note : ""}`;
      }),
      "",
      `Total: ${money(total(cart, products))}`,
      "Belum termasuk ongkir. Mohon konfirmasi stok, berat akhir (untuk kg), dan total pembayaran.",
    ].join("\n");
  }
  // Keep the v1 payloads readable by existing browsers and exported menu files.
  // Web Locks serialize the entire read/modify/write, not just the final write.
  function localStore(key) {
    let temporary = false,
      memory = null;
    function read() {
      if (!temporary) {
        try {
          memory = root.localStorage.getItem(key);
        } catch {
          temporary = true;
        }
      }
      return memory;
    }
    function write(value) {
      memory = JSON.stringify(value);
      if (!temporary) {
        try {
          root.localStorage.setItem(key, memory);
        } catch {
          // Preserve the new data even when the browser refuses a large draft.
          temporary = true;
        }
      }
      return !temporary;
    }
    async function exclusive(change) {
      const locks = root.navigator?.locks;
      if (locks) return locks.request(key, change);
      // Older browsers run the synchronous read and write in one event turn.
      return change();
    }
    function subscribe(sync) {
      const refresh = () => {
        if (!temporary) sync();
      };
      root.addEventListener("storage", (event) => {
        if (event.key === key || event.key === null) refresh();
      });
      root.addEventListener("pageshow", refresh);
      root.document.addEventListener("visibilitychange", () => {
        if (!root.document.hidden) refresh();
      });
    }
    return { read, write, exclusive, subscribe };
  }

  // Apply only edited fields to the latest product. A deleted product or a
  // competing edit to the same field needs an explicit decision from the editor.
  function mergeProduct(before, edited, current, override = false) {
    if (!current) return null;
    const merged = { ...current };
    for (const field of Object.keys(edited)) {
      if (edited[field] === before[field]) continue;
      if (
        !override &&
        current[field] !== before[field] &&
        current[field] !== edited[field]
      )
        return null;
      merged[field] = edited[field];
    }
    return merged;
  }

  root.MenuLogic = {
    localStore,
    mergeProduct,
    documentData,
    types,
    menuType,
    price,
    money,
    migrate,
    reconcile,
    total,
    message,
  };
  if (typeof module !== "undefined") module.exports = root.MenuLogic;
})(globalThis);
