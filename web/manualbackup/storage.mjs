import { validateRecords, newRecord, day } from "./records.mjs";

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Only publish a new snapshot after the read/write transaction commits.
// A second tab must never overwrite a newer payment with its older snapshot.
export async function openStore() {
  const request = indexedDB.open("md-manualbackup", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("journal");
  const db = await result(request);
  const transaction = (mode) => db.transaction("journal", mode);
  const read = () =>
    result(transaction("readonly").objectStore("journal").get("current"));
  const stored = await read();
  async function snapshot() {
    const data = await read();
    return validateRecords(data?.records ?? []);
  }
  let revision = stored?.revision ?? 0;
  const records = validateRecords(stored?.records ?? []);
  async function save(next) {
    validateRecords(next);
    const expected = revision;
    const tx = transaction("readwrite");
    const store = tx.objectStore("journal");
    const current = await result(store.get("current"));
    if ((current?.revision ?? 0) !== expected) {
      tx.abort();
      throw Error(
        "Data berubah di tab lain. Muat ulang sebelum menyimpan agar data terbaru tidak tertimpa.",
      );
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () =>
        reject(Error("Gagal menyimpan. Periksa ruang penyimpanan perangkat."));
      store.put({ records: next, revision: expected + 1 }, "current");
    });
    revision = expected + 1;
  }
  return { records, save, snapshot };
}

// A still-open tab on the old URL can carry its last weighing into the archive.
export async function recoverSession(store) {
  const key = "md-timbangan-v1";
  const rows = JSON.parse(sessionStorage.getItem(key) || "[]");
  if (!rows.length) return;
  const values = rows.map(({ grams, pieces, timestamp, itemCode }) => ({
    grams,
    pieces,
    timestamp,
    name: itemCode ? "Kode " + itemCode : "",
  }));
  if (
    !store.records.some(
      (r) => r.kind === "scale" && JSON.stringify(r.rows) === JSON.stringify(values),
    )
  ) {
    const record = newRecord("scale", store.records, day(values[0].timestamp));
    const next = [
      {
        ...record,
        rows: values,
        closed: store.records.some((r) => r.kind === "scale" && !r.closed),
      },
      ...store.records,
    ];
    await store.save(next);
    store.records = next;
  }
  sessionStorage.removeItem(key);
}
