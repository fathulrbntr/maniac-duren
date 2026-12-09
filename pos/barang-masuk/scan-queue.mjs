import { id } from "../sistem/core.mjs";

// Capture labels durably while the current server request is still running.
// This journal never changes stock. The existing mutation dispatcher remains
// responsible for authorization, retries, acknowledgements and posting stock.
const clone = (value) => structuredClone(value);
const object = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const invalid = () =>
  Error(
    "Antrean scan tidak dapat dibaca. Jangan hapus data browser; periksa antrean terlebih dahulu.",
  );

export function createScanQueue({
  scope,
  prepare,
  send,
  active = () => true,
  onChange = () => {},
  onSaved = () => {},
  storage = globalThis.localStorage,
  locks = globalThis.navigator?.locks,
  newId = id,
}) {
  if (!scope || !locks?.request)
    throw Error(
      "Browser belum mendukung antrean scan aman. Perbarui browser sebelum scan.",
    );
  const key = "maniac-receiving-scan-queue-v1:" + scope;
  const journalLock = key + ":journal";
  let rows = [],
    writing = 0,
    sending = false,
    stopped = false,
    running = null,
    storageError = "";

  function read() {
    const raw = storage.getItem(key);
    if (raw === null) return [];
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      throw invalid();
    }
    if (
      value?.version !== 1 ||
      value.scope !== scope ||
      !Array.isArray(value.rows) ||
      new Set(value.rows.map((row) => row?.id)).size !== value.rows.length ||
      value.rows.some(
        (row) =>
          !object(row) ||
          typeof row.id !== "string" ||
          !row.id ||
          typeof row.code !== "string" ||
          !row.code ||
          (row.payload !== null &&
            (!object(row.payload) ||
              row.payload.id !== row.id ||
              row.fingerprint !== JSON.stringify(row.payload))) ||
          typeof row.error !== "string" ||
          typeof row.discardable !== "boolean",
      )
    )
      throw invalid();
    return value.rows;
  }
  function write(next) {
    const serialized = JSON.stringify({ version: 1, scope, rows: next });
    storage.setItem(key, serialized);
    if (storage.getItem(key) !== serialized) throw invalid();
    rows = next;
  }
  function status() {
    return {
      rows: clone(rows),
      writing,
      sending,
      pending: rows.length + writing > 0 || sending || !!storageError,
      error: storageError,
    };
  }
  const notify = () => onChange(status());
  async function edit(change) {
    return locks.request(journalLock, { mode: "exclusive" }, () => {
      let current;
      try {
        current = read();
      } catch (error) {
        storageError = error.message;
        throw error;
      }
      const result = change(current);
      try {
        write(current);
      } catch (error) {
        storageError = error.message;
        throw error;
      }
      return result;
    });
  }
  const usable = () => !stopped && active();
  rows = read();
  const storageChanged = (event) => {
    if (event.key !== key || !usable()) return;
    try {
      rows = read();
    } catch (error) {
      storageError = error.message;
    }
    notify();
  };
  globalThis.addEventListener?.("storage", storageChanged);

  async function enqueue(code) {
    if (!usable()) throw Error("Sesi scan berubah. Buka kembali dokumen penerimaan.");
    if (storageError) throw Error(storageError);
    writing++;
    notify();
    try {
      return await edit((current) => {
        if (!usable()) throw Error("Sesi scan berubah. Buka kembali dokumen penerimaan.");
        const duplicate = current.find((row) => row.code === code);
        if (duplicate) return { duplicate: true, id: duplicate.id };
        const row = {
          id: newId(),
          code,
          payload: null,
          fingerprint: null,
          error: "",
          discardable: false,
        };
        current.push(row);
        return { duplicate: false, id: row.id };
      });
    } finally {
      writing--;
      notify();
    }
  }

  async function flush() {
    if (running) return running;
    if (!usable() || storageError) return;
    let acquired = false;
    running = locks
      .request(key + ":drain", { mode: "exclusive" }, async (lock) => {
        if (!lock) return;
        acquired = true;
        while (usable()) {
          let entry;
          try {
            entry = await edit((current) => {
              const head = current[0];
              if (!head || head.error || !usable()) return null;
              if (!head.payload) {
                let payload;
                try {
                  payload = clone(prepare(clone(head)));
                } catch (error) {
                  head.error = error.message;
                  head.discardable = true; // Never dispatched to the server.
                  return null;
                }
                if (!object(payload) || payload.id !== head.id) throw invalid();
                head.payload = payload;
                head.fingerprint = JSON.stringify(payload);
              }
              return clone(head);
            });
            if (!entry) break;
            sending = true;
            notify();
            if (!usable()) break;
            await send(clone(entry.payload));
            await edit((current) => {
              const index = current.findIndex((row) => row.id === entry.id);
              if (index >= 0) current.splice(index, 1);
            });
            if (usable()) onSaved(entry.code);
          } catch (error) {
            if (entry && !storageError)
              await edit((current) => {
                const head = current.find((row) => row.id === entry.id);
                if (head) {
                  head.error = error.message;
                  head.discardable = error.definitive === true;
                }
              }).catch(() => {});
            break;
          } finally {
            sending = false;
            notify();
          }
        }
      })
      .finally(() => {
        running = null;
        notify();
        // Capture can finish just after an empty drain read. Do not leave that
        // final durable label waiting for another scan to start the worker.
        if (acquired && usable() && rows.length && !rows[0].error && !storageError)
          void flush();
      });
    return running;
  }
  function rejectedHead(current, expectedId) {
    const head = current[0];
    if (!usable() || head?.id !== expectedId || !head?.error)
      throw Error("Antrean scan berubah. Periksa barcode teratas sebelum melanjutkan.");
    return head;
  }
  async function retry(expectedId) {
    if (!usable() || sending || storageError) return;
    await edit((current) => {
      rejectedHead(current, expectedId).error = "";
    });
    notify();
    return flush();
  }
  async function discardRejected(expectedId) {
    if (!usable() || sending || storageError) return;
    await edit((current) => {
      if (!rejectedHead(current, expectedId).discardable)
        throw Error(
          "Scan yang belum pasti tidak boleh dihapus. Periksa atau kirim ulang dengan ID yang sama.",
        );
      current.shift();
    });
    notify();
    return flush();
  }
  return {
    enqueue,
    flush,
    retry,
    discardRejected,
    status,
    close() {
      stopped = true;
      globalThis.removeEventListener?.("storage", storageChanged);
    },
  };
}
