// Keep the history list light. Read pictures only for detail and backup.
export async function openStorage() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("md-rejectrecord", 1);
    request.onupgradeneeded = () => {
      const records = request.result.createObjectStore("records", { keyPath: "id" });
      // Enforce uniqueness across tabs, even if both saw the same empty history.
      records.createIndex("labels", "keys", { unique: true, multiEntry: true });
      request.result.createObjectStore("photos");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(Error("Tutup tab Reject manual lainnya dan buka kembali."));
  });
  db.onversionchange = () => db.close();

  function run(stores, mode, handler) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () =>
        reject(
          failure ||
            (tx.error?.name === "ConstraintError"
              ? Error("Barcode sudah tersimpan. Periksa riwayat reject.")
              : Error(
                  "Data lokal tidak dapat diproses. Periksa ruang penyimpanan perangkat.",
                )),
        );
      try {
        handler(
          tx.objectStore("records"),
          stores.includes("photos") ? tx.objectStore("photos") : null,
          (data) => {
            result = data;
          },
          (error) => {
            failure = error;
            tx.abort();
          },
        );
      } catch (error) {
        failure = error;
        tx.abort();
      }
    });
  }

  return {
    list: () =>
      run(["records"], "readonly", (records, _, done) => {
        records.getAll().onsuccess = (event) =>
          done(
            event.target.result.sort(
              (a, b) => b.date.localeCompare(a.date) || b.created - a.created,
            ),
          );
      }),
    photos: (id) =>
      run(["records", "photos"], "readonly", (_, photos, done) => {
        photos.get(id).onsuccess = (event) => done(event.target.result);
      }),
    add: ({ record, photos }) =>
      run(["records", "photos"], "readwrite", (rows, proofs) => {
        rows.add(record);
        proofs.add(photos, record.id);
      }),
    cancel: (id) =>
      run(["records"], "readwrite", (rows, _, done, fail) => {
        rows.get(id).onsuccess = (event) => {
          const r = event.target.result;
          if (!r || r.voided) return fail(Error("Catatan tidak aktif."));
          rows.put({ ...r, voided: Date.now(), keys: [] });
        };
      }),
    backup: () =>
      run(["records", "photos"], "readonly", (rows, proofs, done) => {
        const entries = [];
        rows.openCursor().onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor) return done({ type: "md-rejectrecord", version: 1, entries });
          const record = cursor.value;
          proofs.get(record.id).onsuccess = (e) => {
            entries.push({ ...record, photos: e.target.result });
            cursor.continue();
          };
        };
      }),
    // Merge atomically. An older backup must never undo a local cancellation.
    restore: (entries) =>
      run(["records", "photos"], "readwrite", (rows, proofs, done) => {
        let count = 0;
        for (const { record, photos } of entries) {
          rows.getKey(record.id).onsuccess = (event) => {
            if (event.target.result !== undefined) return;
            rows.add(record);
            proofs.add(photos, record.id);
            done(++count);
          };
        }
        done(0);
      }),
  };
}
