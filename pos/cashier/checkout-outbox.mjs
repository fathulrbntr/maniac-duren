// Durable checkout records belong to the device until the server acknowledges
// their original operation ID. Network dispatch stays in the mutation dispatcher.
export const CHECKOUT_DATABASE = "maniac-pos-checkout-v1";
const VERSION = 2;
const ACTIONS = new Set(["order_create", "order_pay"]);
const STATUSES = new Set(["pending", "review", "synced", "rejected"]);
const object = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const identifier = (value) => typeof value === "string" && !!value.trim();
// App scopes are backend URL + ':' + account ID. Device ownership is shared by
// accounts on this browser, while their receipts and snapshots stay isolated.
const backendScope = (value) => {
  const split = value.lastIndexOf(":");
  return split < 0 ? value : value.slice(0, split);
};
const canonical = (value) =>
  JSON.stringify(value, (_, item) =>
    object(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
const blocked = (message) => Object.assign(Error(message), { checkoutBlocked: true });
const storageError = (cause) => {
  if (cause?.checkoutBlocked) return cause;
  return Object.assign(
    Error(
      "Penyimpanan data kasir belum berhasil. Periksa ruang penyimpanan dan jangan hapus data browser atau membuat pembayaran ulang.",
      { cause },
    ),
    { checkoutBlocked: true, outboxStorage: true },
  );
};
const corrupt = () =>
  Object.assign(
    blocked(
      "Catatan transaksi kasir tidak dapat dibaca. Jangan hapus data browser; periksa antrean sebelum melanjutkan.",
    ),
    { outboxStorage: true },
  );

function validateInput(record) {
  if (
    !object(record) ||
    !identifier(record.id) ||
    !ACTIONS.has(record.action) ||
    !object(record.payload) ||
    record.payload.id !== record.id ||
    !identifier(record.payload.storeId) ||
    !object(record.order) ||
    !identifier(record.order.id) ||
    record.order.id !==
      (record.action === "order_pay" ? record.payload.orderId : record.id)
  )
    throw blocked(
      "Data transaksi kasir belum lengkap; periksa pesanan sebelum menyimpan.",
    );
}

function validateStored(record, scope) {
  try {
    validateInput(record);
    if (
      record.scope !== scope ||
      !STATUSES.has(record.status) ||
      !Number.isSafeInteger(record.sequence) ||
      record.sequence < 1 ||
      !Number.isFinite(record.createdAt) ||
      !Number.isFinite(record.updatedAt) ||
      !Number.isSafeInteger(record.attempts) ||
      record.attempts < 0 ||
      (record.incorporatedAt != null &&
        (!Number.isFinite(record.incorporatedAt) || record.status !== "synced")) ||
      (record.status === "synced" &&
        (!object(record.ack) || record.ack.id !== record.id)) ||
      (record.status === "rejected" &&
        (!object(record.ack) ||
          record.ack.checkoutRejected !== true ||
          record.ack.operationId !== record.id ||
          record.ack.action !== record.action ||
          record.ack.dataEpoch !== record.payload.dataEpoch ||
          record.payload.checkoutOnline !== true)) ||
      record.fingerprint !==
        canonical({ action: record.action, payload: record.payload, order: record.order })
    )
      throw corrupt();
    return record;
  } catch {
    throw corrupt();
  }
}

const requestResult = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function createCheckoutOutbox({
  scope,
  indexedDB = globalThis.indexedDB,
  locks = globalThis.navigator?.locks,
  storage = globalThis.navigator?.storage,
  now = () => Date.now(),
} = {}) {
  if (!identifier(scope))
    throw blocked("Akun kasir diperlukan untuk membuka antrean transaksi.");
  let connection = null,
    opening = null,
    closed = false,
    upgraded = false,
    persistent = null;

  function assertOpen() {
    if (closed) throw blocked("Sesi antrean kasir sudah ditutup. Buka kembali POS.");
    if (upgraded)
      throw blocked(
        "Penyimpanan kasir diperbarui di tab lain. Muat ulang POS untuk melanjutkan.",
      );
  }

  async function database() {
    assertOpen();
    if (connection) return connection;
    if (opening) return opening;
    if (!indexedDB?.open) throw storageError(Error("IndexedDB tidak tersedia"));
    opening = new Promise((resolve, reject) => {
      let settled = false;
      const request = indexedDB.open(CHECKOUT_DATABASE, VERSION);
      const fail = (error) => {
        settled = true;
        reject(storageError(error));
      };
      request.onupgradeneeded = (event) => {
        const db = request.result;
        if (!db.objectStoreNames.contains("operations")) {
          const operations = db.createObjectStore("operations", {
            keyPath: ["scope", "id"],
          });
          operations.createIndex("scope", "scope");
          operations.createIndex("order", ["scope", "order.id"]);
        }
        if (event.oldVersion === 1) {
          const operations = request.transaction.objectStore("operations");
          operations.deleteIndex("order");
          operations.createIndex("order", ["scope", "order.id"]);
        }
        if (!db.objectStoreNames.contains("snapshots"))
          db.createObjectStore("snapshots", { keyPath: "scope" });
        if (!db.objectStoreNames.contains("meta"))
          db.createObjectStore("meta", { keyPath: "key" });
      };
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(Error("Penyimpanan kasir sedang dibuka versi lain"));
      request.onsuccess = () => {
        const db = request.result;
        if (settled || closed) {
          db.close();
          if (!settled) fail(Error("Sesi antrean ditutup"));
          return;
        }
        if (
          ["operations", "snapshots", "meta"].some(
            (name) => !db.objectStoreNames.contains(name),
          )
        ) {
          db.close();
          fail(corrupt());
          return;
        }
        db.onversionchange = () => {
          upgraded = true;
          db.close();
          connection = null;
        };
        connection = db;
        settled = true;
        resolve(db);
      };
    });
    try {
      return await opening;
    } finally {
      opening = null;
    }
  }

  // Work inside this callback is limited to IndexedDB requests. Waiting on network
  // or timers here would let the browser commit the transaction prematurely.
  async function transact(names, mode, work) {
    const db = await database();
    assertOpen();
    let tx;
    try {
      try {
        tx = db.transaction(names, mode, { durability: "strict" });
      } catch (error) {
        // Older engines may not accept the durability options dictionary.
        if (!(error instanceof TypeError)) throw error;
        tx = db.transaction(names, mode);
      }
      const complete = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error("Penyimpanan transaksi dibatalkan"));
        tx.onerror = () => {};
      });
      // Attach rejection handling immediately, including aborts that precede the
      // awaited request's error event. The transaction result is still awaited.
      complete.catch(() => {});
      let result;
      try {
        result = await work(tx);
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // A failed request may already have aborted the transaction.
        }
        await complete.catch(() => {});
        throw error;
      }
      await complete;
      return structuredClone(result);
    } catch (error) {
      throw storageError(error);
    }
  }

  async function ready() {
    await database();
    return { persistent };
  }

  async function requestPersistence() {
    try {
      persistent = !!(await storage?.persisted?.());
      if (!persistent && storage?.persist) persistent = !!(await storage.persist());
    } catch {
      persistent = false;
    }
    return persistent;
  }

  async function list({ includeSynced = true } = {}) {
    return transact(["operations"], "readonly", async (tx) => {
      const rows = await requestResult(
        tx.objectStore("operations").index("scope").getAll(scope),
      );
      return rows
        .map((record) => validateStored(record, scope))
        .filter((record) => includeSynced || record.status !== "synced")
        .sort((a, b) => a.sequence - b.sequence);
    });
  }

  async function hasUnresolvedForTerminal({ storeId, terminalId, dataEpoch }) {
    if (!identifier(storeId) || !identifier(terminalId))
      throw blocked("Identitas perangkat kasir belum lengkap.");
    return transact(["operations"], "readonly", async (tx) => {
      const rows = await requestResult(tx.objectStore("operations").getAll());
      // Return a boolean only; another account's receipts are never published.
      return rows.some((row) => {
        if (!identifier(row?.scope)) throw corrupt();
        if (backendScope(row.scope) !== backendScope(scope)) return false;
        const saved = validateStored(row, row.scope);
        return (
          !["synced", "rejected"].includes(saved.status) &&
          saved.payload.storeId === storeId &&
          saved.payload.checkoutTerminalId === terminalId &&
          (saved.payload.dataEpoch ?? null) === (dataEpoch ?? null)
        );
      });
    });
  }

  async function putSnapshot(tx, state) {
    const snapshots = tx.objectStore("snapshots");
    const previous = await requestResult(snapshots.get(scope));
    if (
      previous &&
      (previous.scope !== scope ||
        !object(previous.state) ||
        !Number.isFinite(previous.savedAt) ||
        (previous.revision != null &&
          (!Number.isSafeInteger(previous.revision) || previous.revision < 1)))
    )
      throw corrupt();
    const revision = (previous?.revision || 0) + 1;
    if (!Number.isSafeInteger(revision)) throw corrupt();
    const saved = {
      scope,
      state,
      revision,
      // A local claim/release may happen in the same millisecond as a refresh.
      // Preserve publication order even when wall-clock precision is coarse.
      savedAt: Math.max(now(), (previous?.savedAt || 0) + 1),
    };
    await requestResult(snapshots.put(saved));
    return saved;
  }

  async function prepareAndEnqueue(input, { snapshot } = {}) {
    validateInput(input);
    let record, savedSnapshot, fingerprint;
    try {
      record = structuredClone({
        id: input.id,
        action: input.action,
        payload: input.payload,
        order: input.order,
      });
      if (snapshot !== undefined && !object(snapshot))
        throw blocked("Data pemulihan kasir belum lengkap.");
      savedSnapshot = snapshot === undefined ? undefined : structuredClone(snapshot);
      fingerprint = canonical({
        action: record.action,
        payload: record.payload,
        order: record.order,
      });
    } catch (error) {
      throw storageError(error);
    }
    return transact(["operations", "meta", "snapshots"], "readwrite", async (tx) => {
      const operations = tx.objectStore("operations");
      const existing = await requestResult(operations.get([scope, record.id]));
      if (existing) {
        validateStored(existing, scope);
        if (existing.fingerprint !== fingerprint)
          throw blocked(
            "Nomor transaksi sudah tersimpan dengan isi berbeda. Periksa transaksi asal; jangan membuat pembayaran ulang.",
          );
        return existing;
      }
      const prior = await requestResult(
        operations.index("order").getAll([scope, record.order.id]),
      );
      const previous = prior
        .map((row) => validateStored(row, scope))
        .find((row) => row.status !== "rejected");
      if (previous) {
        throw blocked(
          "Pembayaran pesanan ini sudah tersimpan di kasir. Periksa transaksi asal sebelum melanjutkan.",
        );
      }
      const meta = tx.objectStore("meta"),
        key = "sequence:" + scope;
      const counter = await requestResult(meta.get(key));
      if (counter && (!Number.isSafeInteger(counter.value) || counter.value < 0))
        throw corrupt();
      const sequence = (counter?.value || 0) + 1;
      if (!Number.isSafeInteger(sequence)) throw corrupt();
      const stamp = now();
      const saved = {
        ...record,
        scope,
        fingerprint,
        sequence,
        status: "pending",
        createdAt: stamp,
        updatedAt: stamp,
        attempts: 0,
        lastError: null,
        ack: null,
        incorporatedAt: null,
      };
      await requestResult(operations.add(saved));
      await requestResult(meta.put({ key, value: sequence }));
      if (savedSnapshot !== undefined) await putSnapshot(tx, savedSnapshot);
      return saved;
    });
  }

  async function enqueue(input, options) {
    try {
      return await prepareAndEnqueue(input, options);
    } catch (error) {
      // Only this local-save path can establish that a new operation was not
      // dispatched. A failed acknowledgment write must remain retryable.
      throw Object.assign(storageError(error), { definitive: true, notSent: true });
    }
  }

  async function update(id, change) {
    if (!identifier(id)) throw blocked("Nomor transaksi diperlukan.");
    return transact(["operations"], "readwrite", async (tx) => {
      const operations = tx.objectStore("operations");
      const row = await requestResult(operations.get([scope, id]));
      if (!row) throw blocked("Transaksi belum ditemukan di perangkat kasir ini.");
      validateStored(row, scope);
      const next = change(row);
      if (next !== row) {
        validateStored(next, scope);
        await requestResult(operations.put(next));
      }
      return next;
    });
  }

  async function markSynced(id, acknowledgement) {
    let ack;
    try {
      ack = structuredClone(acknowledgement);
    } catch (error) {
      throw storageError(error);
    }
    return update(id, (row) => {
      if (
        !object(ack) ||
        ack.id !== id ||
        (ack.action != null && ack.action !== row.action) ||
        (ack.order != null && (!object(ack.order) || ack.order.id !== row.order.id))
      )
        throw blocked(
          "Konfirmasi server tidak sesuai transaksi. Catatan kasir tetap disimpan.",
        );
      if (row.status === "synced") return row;
      return { ...row, status: "synced", ack, updatedAt: now(), lastError: null };
    });
  }

  async function markError(id, error, { review = false } = {}) {
    const message = String(
      error?.message || error || "Pengiriman belum terkonfirmasi",
    ).slice(0, 2000);
    return update(id, (row) =>
      ["synced", "rejected"].includes(row.status)
        ? row
        : {
            ...row,
            status: review ? "review" : row.status,
            lastError: message,
            attempts: row.attempts + 1,
            updatedAt: now(),
          },
    );
  }

  async function markRejected(id, acknowledgement) {
    const ack = structuredClone(acknowledgement);
    return update(id, (row) => {
      if (
        ack?.checkoutRejected !== true ||
        ack.operationId !== id ||
        ack.action !== row.action ||
        ack.dataEpoch !== row.payload.dataEpoch ||
        row.payload.checkoutOnline !== true
      )
        throw blocked("Penolakan server tidak sesuai transaksi. Catatan tetap disimpan.");
      if (row.status === "synced")
        throw blocked("Transaksi sudah dikonfirmasi; penolakan tidak sesuai.");
      return { ...row, status: "rejected", ack, updatedAt: now(), lastError: ack.reason };
    });
  }

  async function markIncorporated(id) {
    return update(id, (row) => {
      if (row.status !== "synced")
        throw blocked("Konfirmasi transaksi diperlukan sebelum memperbarui saldo lokal.");
      if (row.incorporatedAt != null) return row;
      return { ...row, incorporatedAt: now(), updatedAt: now() };
    });
  }

  async function retry(id) {
    return update(id, (row) =>
      ["synced", "rejected"].includes(row.status)
        ? row
        : {
            ...row,
            status: "pending",
            lastError: null,
            updatedAt: now(),
          },
    );
  }

  async function saveSnapshot(state) {
    let snapshot;
    try {
      if (!object(state)) throw blocked("Data pemulihan kasir belum lengkap.");
      snapshot = structuredClone(state);
    } catch (error) {
      throw storageError(error);
    }
    return transact(["snapshots"], "readwrite", async (tx) => {
      return putSnapshot(tx, snapshot);
    });
  }

  async function readSnapshot() {
    return transact(["snapshots"], "readonly", async (tx) => {
      const saved = await requestResult(tx.objectStore("snapshots").get(scope));
      if (
        saved &&
        (saved.scope !== scope ||
          !object(saved.state) ||
          !Number.isFinite(saved.savedAt) ||
          (saved.revision != null &&
            (!Number.isSafeInteger(saved.revision) || saved.revision < 1)))
      )
        throw corrupt();
      return saved || null;
    });
  }

  async function deviceId() {
    return transact(["meta"], "readwrite", async (tx) => {
      const meta = tx.objectStore("meta");
      const saved = await requestResult(meta.get("device"));
      if (saved) {
        if (!identifier(saved.value)) throw corrupt();
        return saved.value;
      }
      if (!globalThis.crypto?.randomUUID)
        throw blocked("Perangkat belum mendukung identitas kasir yang aman.");
      const value = globalThis.crypto.randomUUID();
      await requestResult(meta.add({ key: "device", value }));
      return value;
    });
  }

  async function deviceCredentials() {
    // A fresh identity separates online registration from public legacy IDs.
    // It is shared across cashiers on this backend, never included in exports.
    return transact(["meta"], "readwrite", async (tx) => {
      const meta = tx.objectStore("meta");
      const key = "online-device:" + backendScope(scope);
      const saved = await requestResult(meta.get(key));
      if (saved) {
        if (
          !identifier(saved.value?.id) ||
          !/^[0-9a-f]{64}$/.test(saved.value?.proof || "")
        )
          throw corrupt();
        return saved.value;
      }
      if (!globalThis.crypto?.randomUUID || !globalThis.crypto?.getRandomValues)
        throw blocked("Perangkat belum mendukung identitas kasir yang aman.");
      const value = {
        id: globalThis.crypto.randomUUID(),
        proof: Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
      };
      await requestResult(meta.add({ key, value }));
      return value;
    });
  }

  async function withLock(name, callback) {
    assertOpen();
    if (!identifier(name) || typeof callback !== "function")
      throw blocked("Penguncian antrean kasir belum lengkap.");
    if (!locks?.request)
      throw blocked(
        "Browser belum mendukung penguncian transaksi kasir. Gunakan browser terbaru.",
      );
    return locks.request(
      "maniac-pos-checkout:" +
        (name === "device" ? backendScope(scope) : scope) +
        ":" +
        name,
      { mode: "exclusive" },
      async () => {
        assertOpen();
        return callback();
      },
    );
  }

  function close() {
    closed = true;
    connection?.close();
    connection = null;
  }

  return {
    scope,
    ready,
    requestPersistence,
    list,
    hasUnresolvedForTerminal,
    enqueue,
    markSynced,
    markRejected,
    markIncorporated,
    markError,
    retry,
    saveSnapshot,
    readSnapshot,
    deviceId,
    deviceCredentials,
    withLock,
    close,
  };
}
