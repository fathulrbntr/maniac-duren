import { createCheckoutOutbox } from "./checkout-outbox.mjs";
import {
  checkoutSnapshotMaxAge,
  localCheckoutActions,
  localCheckoutReceipt,
  prepareLocalCheckout,
  projectCheckoutState,
} from "./checkout-local.mjs";
import { id } from "../sistem/core.mjs";
import { stable } from "./cashier.mjs";

const originalPayload = (payload) =>
  Object.fromEntries(
    Object.entries(payload).filter(
      ([key]) =>
        ![
          "dataEpoch",
          "checkoutTerminalId",
          "checkoutShiftId",
          "checkoutRecipeVersions",
          "checkoutOnline",
        ].includes(key),
    ),
  );

// The app provides the existing mutation dispatcher and session guard. This
// controller never fetches, charges a payment provider, or clears a failed sale.
export function createCheckoutSync({
  scope,
  userId,
  send,
  isCurrent,
  canSend,
  onChange = () => {},
  onStatus = () => {},
  onSynced = () => {},
  onConfirmed = () => {},
  onRejected = () => {},
  now = () => Date.now(),
  outbox = createCheckoutOutbox({ scope }),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  channelFactory = (name) =>
    typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null,
}) {
  let base = null,
    records = [],
    terminalId = "",
    legacyTerminalId = "",
    credentials = null,
    verifiedAt = 0;
  let stopped = false,
    failure = null,
    flushing = null,
    timer = null,
    claiming = null;
  let nextAttempt = 0,
    snapshotWrittenAt = 0;
  const serverReads = new WeakMap();
  const channel = channelFactory("maniac-pos-checkout:" + scope);
  const current = () => !stopped && isCurrent();
  const enabled = () => current() && base?.checkoutVersion >= 149;
  const onlineRequired = () => base?.checkoutVersion >= 160;
  const selectTerminal = () => {
    terminalId = onlineRequired() ? credentials?.id || "" : legacyTerminalId;
  };
  const authorizePayload = (payload) =>
    onlineRequired()
      ? {
          ...payload,
          checkoutDeviceId: credentials.id,
          checkoutDeviceProof: credentials.proof,
        }
      : payload;
  const bundle = () => ({ state: base, verifiedAt, userId });
  const unresolved = (storeId) =>
    records.filter(
      (r) =>
        !["synced", "rejected"].includes(r.status) &&
        r.payload.dataEpoch === base?.dataEpoch &&
        (!storeId || r.payload.storeId === storeId),
    );
  function status() {
    return {
      enabled: enabled(),
      onlineRequired: onlineRequired(),
      terminalId,
      verifiedAt,
      records: structuredClone(records),
      pending: unresolved().filter((r) => r.status === "pending").length,
      review: records.filter((r) => r.status === "review").length,
      syncing: !!flushing,
      claiming: !!claiming,
      error: failure,
      terminals: structuredClone(base?.checkoutTerminals || []),
    };
  }
  function notify(changed = true) {
    if (!current()) return;
    try {
      if (changed && base) onChange(projectCheckoutState(base, records));
    } catch (cause) {
      failure = Object.assign(
        Error(
          "Transaksi tersimpan di kasir; tampilan belum diperbarui. Muat ulang POS sebelum melanjutkan.",
          { cause },
        ),
        { checkoutView: true },
      );
    }
    try {
      onStatus(status());
    } catch {
      /* A view callback cannot undo a saved sale. */
    }
  }
  const announce = () => {
    try {
      channel?.postMessage({ changed: true });
    } catch {
      /* The next local operation rereads durable records without this hint. */
    }
  };
  async function reloadRecords() {
    records = await outbox.list();
    return records;
  }
  function checkCurrent() {
    if (!current())
      throw Object.assign(Error("Sesi kasir berubah. Masuk kembali."), {
        sessionChanged: true,
      });
  }
  function adoptCached(cached) {
    if (!cached || !current() || cached.savedAt < snapshotWrittenAt) return false;
    const saved = cached.state;
    if (
      saved?.userId !== userId ||
      saved.state?.me?.userId !== userId ||
      !(saved.state.checkoutVersion >= 149)
    )
      return false;
    base = saved.state;
    selectTerminal();
    verifiedAt = saved.verifiedAt;
    snapshotWrittenAt = cached.savedAt;
    return true;
  }
  async function refreshLocal() {
    await reloadRecords();
    checkCurrent();
    const cached = await outbox.readSnapshot();
    checkCurrent();
    adoptCached(cached);
  }
  async function saveBundle() {
    const saved = await outbox.saveSnapshot(bundle());
    snapshotWrittenAt = saved.savedAt;
  }
  function assertAvailable(storeId) {
    if (!enabled())
      throw Error("Penyimpanan cepat belum siap. Sambungkan dan muat ulang POS.");
    if (failure) throw failure;
    if (onlineRequired()) {
      if (!canSend())
        throw Object.assign(
          Error("Koneksi terputus. Pembayaran berhenti sampai POS terhubung kembali."),
          { definitive: true, offline: true, notSent: true },
        );
      if (unresolved(storeId).length)
        throw Error(
          "Periksa pembayaran yang belum terkonfirmasi sebelum pembayaran baru.",
        );
    }
    if (
      !Number.isFinite(verifiedAt) ||
      now() - verifiedAt > checkoutSnapshotMaxAge ||
      verifiedAt > now() + 60000
    )
      throw Error(
        "Data kasir perlu diperbarui. Sambungkan internet sebelum melanjutkan penjualan.",
      );
    if (
      !base.checkoutTerminals?.some(
        (t) => t.storeId === storeId && t.terminalId === terminalId,
      )
    )
      throw Error("Aktifkan perangkat kasir untuk cabang ini saat terhubung.");
  }
  async function ready() {
    await outbox.ready();
    checkCurrent();
    legacyTerminalId = await outbox.deviceId();
    credentials = await outbox.deviceCredentials();
    selectTerminal();
    checkCurrent();
    const cached = await outbox.readSnapshot();
    await reloadRecords();
    checkCurrent();
    const restored = adoptCached(cached);
    if (restored) notify();
    return restored;
  }
  async function captureServerRead({ allowInactive = false } = {}) {
    const checkReadable = () => {
      if (stopped || !allowInactive) checkCurrent();
    };
    try {
      return await outbox.withLock("snapshot", async () => {
        checkReadable();
        const cached = await outbox.readSnapshot();
        checkReadable();
        const authoritative = cached?.state?.state ?? base;
        if (authoritative && authoritative.me?.userId !== userId)
          throw Error("Data sinkronisasi bukan milik akun kasir ini.");
        const token = Object.freeze({});
        serverReads.set(token, {
          revision: cached?.revision || 0,
          savedAt: cached?.savedAt ?? null,
          state: structuredClone(authoritative),
        });
        return token;
      });
    } catch (error) {
      if (current()) failure = error;
      throw error;
    }
  }
  function serverStateForRead(token) {
    checkCurrent();
    const captured = serverReads.get(token);
    if (!captured)
      throw Error("Data kasir perlu dibaca ulang sebelum perubahan dilanjutkan.");
    // Partial warehouse responses must merge into the server base, never into
    // the projected paid receipts and stock reservations shown by the cashier UI.
    return structuredClone(captured.state);
  }
  async function acceptServer(fresh, options = {}) {
    if (!current()) return false;
    if (fresh?.stockDemo || fresh?.me?.userId !== userId)
      throw Error("Data sinkronisasi bukan milik akun kasir ini.");
    const incoming = structuredClone(fresh);
    delete incoming.checkoutLocal;
    let accepted = false;
    try {
      await outbox.withLock("snapshot", async () => {
        checkCurrent();
        let previousVerifiedAt = verifiedAt;
        if (Object.hasOwn(options, "token")) {
          const watermark = serverReads.get(options.token);
          serverReads.delete(options.token);
          if (!watermark)
            throw Object.assign(
              Error("Data kasir perlu dibaca ulang sebelum penjualan dilanjutkan."),
              { checkoutBlocked: true },
            );
          const cached = await outbox.readSnapshot();
          checkCurrent();
          previousVerifiedAt = cached?.state?.verifiedAt ?? verifiedAt;
          if (
            watermark.revision !== (cached?.revision || 0) ||
            watermark.savedAt !== (cached?.savedAt ?? null)
          ) {
            // Another tab may have closed a shift, released a terminal, or
            // incorporated sales while this network response was in flight.
            // BroadcastChannel delivery is not needed to reject that old read.
            await reloadRecords();
            checkCurrent();
            adoptCached(cached);
            return;
          }
        }
        base = incoming;
        selectTerminal();
        // A scan acknowledgment verifies its document, not the prices, active
        // shift, and other records covered by the last complete server read.
        verifiedAt = options.partial === true ? previousVerifiedAt : now();
        if (!(base.checkoutVersion >= 149)) {
          accepted = true;
          return;
        }
        await reloadRecords();
        checkCurrent();
        for (const record of records.filter(
          (r) => r.status !== "synced" && r.payload.dataEpoch !== base.dataEpoch,
        ))
          await outbox.markError(
            record.id,
            "Data operasional sudah direset. Catatan pembayaran lama tetap tersimpan untuk pemeriksaan Back Office.",
            { review: true },
          );
        checkCurrent();
        // Persist the full state first. A crash before incorporation is harmless;
        // marking incorporation before this write could expose old stock again.
        await saveBundle();
        checkCurrent();
        for (const record of records.filter(
          (r) =>
            options.partial !== true &&
            r.status === "synced" &&
            r.incorporatedAt == null &&
            r.payload.dataEpoch === base.dataEpoch,
        )) {
          const known = base.orders?.find((o) => o.id === record.order.id);
          if (
            known &&
            (known.payment_status === "paid" ||
              known.payment_status === "refunded" ||
              known.status === "cancelled")
          )
            await outbox.markIncorporated(record.id);
        }
        await reloadRecords();
        failure = null;
        accepted = true;
      });
    } catch (error) {
      if (current()) failure = error;
    }
    notify();
    if (current()) {
      void outbox.requestPersistence();
      schedule(0);
    }
    return accepted;
  }
  async function invalidateSnapshot() {
    try {
      await outbox.withLock("snapshot", async () => {
        await refreshLocal();
        if (!base)
          throw Error("Data kasir belum tersedia. Sambungkan dan muat ulang POS.");
        // A confirmed mutation may finish after another publication. Fence new
        // local sales until an accepted fresh read describes that mutation.
        verifiedAt = 0;
        await saveBundle();
      });
    } catch (error) {
      if (current()) failure = error;
      notify(false);
      throw error;
    }
    notify();
    announce();
  }
  async function submit(action, payload) {
    let saved;
    try {
      if (!localCheckoutActions.has(action)) throw Error("Aksi kasir tidak sesuai.");
      await outbox.withLock("device", () =>
        outbox.withLock("enqueue", () =>
          outbox.withLock("snapshot", async () => {
            checkCurrent();
            await refreshLocal();
            const existing = records.find((r) => r.id === payload.id);
            if (existing) {
              if (existing.payload.dataEpoch !== base?.dataEpoch)
                throw Error(
                  "Catatan ini berasal dari sebelum reset. Periksa transaksi asal bersama Back Office.",
                );
              // The immutable local payload remains authoritative after a UI retry.
              if (
                existing.action !== action ||
                stable(originalPayload(existing.payload)) !==
                  stable(originalPayload(payload))
              )
                throw Error("Nomor transaksi sudah digunakan. Periksa transaksi asal.");
              saved = existing;
              return;
            }
            assertAvailable(payload.storeId);
            const record = prepareLocalCheckout(
              projectCheckoutState(base, records),
              action,
              onlineRequired() ? { ...payload, checkoutOnline: true } : payload,
              terminalId,
              now(),
            );
            saved = await outbox.enqueue(record, { snapshot: bundle() });
            records.push(saved);
          }),
        ),
      );
    } catch (error) {
      if (!saved) {
        if (error.outboxStorage) failure = error;
        notify(false);
        throw Object.assign(error, { definitive: true, notSent: true });
      }
    }
    notify();
    announce();
    if (onlineRequired() || saved.payload.checkoutOnline === true) {
      // Durable intent supports an exact retry; it is not a paid receipt.
      nextAttempt = 0;
      await (flushing || flush());
      checkCurrent();
      await reloadRecords();
      const confirmed = records.find((r) => r.id === saved.id);
      if (confirmed?.status !== "synced")
        throw Object.assign(
          Error(
            confirmed?.lastError ||
              "Pembayaran belum dikonfirmasi server. Periksa transaksi yang sama; jangan menagih ulang.",
          ),
          {
            checkoutPending: confirmed?.status !== "rejected",
            definitive: confirmed?.status === "rejected",
            checkoutRejected: confirmed?.status === "rejected",
          },
        );
      return { serverConfirmed: true, id: saved.id, orderId: saved.order.id };
    }
    schedule(0);
    return { localSaved: true, id: saved.id, orderId: saved.order.id };
  }
  function schedule(delay = 2000) {
    if (!current()) return;
    clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, delay);
  }
  async function flush() {
    if (!enabled() || flushing || failure || !canSend()) return;
    if (now() < nextAttempt) {
      schedule(nextAttempt - now());
      return;
    }
    const previousSnapshot = snapshotWrittenAt,
      previousRecords = records;
    const operation = outbox.withLock("sync", async () => {
      let sent = false;
      while (current() && canSend()) {
        await outbox.withLock("snapshot", refreshLocal);
        checkCurrent();
        if (!canSend()) break;
        const record = records.find((r) => r.status === "pending");
        if (!record) break;
        if (record.payload.dataEpoch !== base.dataEpoch) {
          await outbox.markError(
            record.id,
            "Data operasional sudah direset. Periksa pembayaran lama bersama Back Office.",
            { review: true },
          );
          continue;
        }
        // A legacy queue may be restored before online device enrollment finishes.
        // Wait for claim instead of turning a recoverable payment into review.
        if (
          onlineRequired() &&
          !base.checkoutTerminals?.some(
            (terminal) =>
              terminal.storeId === record.payload.storeId &&
              terminal.terminalId === terminalId,
          )
        )
          break;
        let ack;
        try {
          ack = await send(
            record.action,
            authorizePayload(structuredClone(record.payload)),
            base,
          );
          if (!current()) return;
          if (
            Number(ack.order?.total) !== Number(record.order.total) ||
            Number(ack.order?.paid) !== Number(record.order.paid) ||
            ack.order?.payment !== record.order.payment ||
            (record.payload.cashDown500 === true &&
              (ack.order?.cash_rounding == null ||
                Number(ack.order.cash_rounding) !== Number(record.order.cash_rounding) ||
                ack.order.cash_rounding_rule !== record.order.cash_rounding_rule))
          )
            throw Object.assign(
              Error(
                "Nominal konfirmasi server berbeda dari struk tersimpan. Periksa transaksi bersama Back Office; jangan menagih pelanggan lagi.",
              ),
              { definitive: true },
            );
          await outbox.withLock("snapshot", async () => {
            await refreshLocal();
            if (
              record.payload.dataEpoch !== base?.dataEpoch ||
              ack.dataEpoch !== base?.dataEpoch
            ) {
              await outbox.markError(
                record.id,
                "Data operasional berubah ketika transaksi dikirim. Catatan pembayaran lama tetap disimpan untuk pemeriksaan.",
                { review: true },
              );
              return;
            }
            await outbox.markSynced(record.id, { ...ack, id: ack.operationId });
            sent = true;
            nextAttempt = 0;
          });
        } catch (error) {
          if (!current()) return;
          if (error.checkoutRejected && record.payload.checkoutOnline === true) {
            await outbox.markRejected(record.id, error.acknowledgement);
            nextAttempt = 0;
          } else if (error.outboxStorage || error.checkoutBlocked) {
            failure = error;
            break;
          } else {
            const review =
              !!error.definitive && !error.authExpired && !error.sessionChanged;
            await outbox.markError(record.id, error, { review });
            if (!review) {
              nextAttempt =
                now() + Math.min(60000, 2000 * 2 ** Math.min(record.attempts, 5));
              break;
            }
          }
        }
        await reloadRecords();
        notify();
        if (records.some((row) => row.id === record.id && row.status === "synced")) {
          try {
            onConfirmed({ id: record.id, action: record.action });
          } catch {
            /* UI cannot undo a commit. */
          }
        }
        const declined = records.find(
          (row) => row.id === record.id && row.status === "rejected",
        );
        if (declined) {
          try {
            onRejected({
              id: record.id,
              action: record.action,
              reason: declined.lastError,
            });
          } catch {
            /* UI cannot change an authoritative rejection. */
          }
        }
        announce();
      }
      if (sent && current()) {
        try {
          await onSynced();
        } catch {
          /* A failed refresh cannot undo the acknowledged sale. */
        }
      }
    });
    flushing = operation;
    notify(false);
    try {
      await operation;
    } catch (error) {
      if (current()) failure = error;
    } finally {
      if (flushing === operation) flushing = null;
      if (current()) {
        try {
          await reloadRecords();
        } catch (error) {
          failure = error;
        }
        // An idle sync shares the live-read timer. Publishing an unchanged
        // snapshot would advance the UI revision and discard the server reply.
        const changed =
          previousSnapshot !== snapshotWrittenAt ||
          previousRecords.length !== records.length ||
          records.some((row, i) => {
            const old = previousRecords[i];
            return (
              old.id !== row.id ||
              old.status !== row.status ||
              old.updatedAt !== row.updatedAt ||
              old.attempts !== row.attempts ||
              old.incorporatedAt !== row.incorporatedAt
            );
          });
        notify(changed);
        if (changed) announce();
        if (unresolved().some((r) => r.status === "pending") && !failure)
          schedule(Math.max(2000, nextAttempt - now()));
      }
    }
  }
  async function claim(storeId, release = false) {
    if (claiming) return claiming;
    if (!enabled() || !canSend())
      throw Error("Sambungkan internet untuk mengatur perangkat kasir.");
    const operation = outbox.withLock("device", () =>
      outbox.withLock("enqueue", async () => {
        await outbox.withLock("snapshot", refreshLocal);
        if (
          release &&
          (unresolved(storeId).length ||
            (await outbox.hasUnresolvedForTerminal({
              storeId,
              terminalId,
              dataEpoch: base?.dataEpoch,
            })) ||
            (onlineRequired() &&
              (await outbox.hasUnresolvedForTerminal({
                storeId,
                terminalId: legacyTerminalId,
                dataEpoch: base?.dataEpoch,
              }))))
        )
          throw Error(
            "Selesaikan semua transaksi tertunda dari setiap akun di perangkat ini sebelum melepas perangkat kasir utama.",
          );
        const action = release ? "checkout_terminal_release" : "checkout_terminal_claim";
        const payload = {
          id: id(),
          storeId,
          checkoutTerminalId: terminalId,
          dataEpoch: base.dataEpoch,
        };
        const ack = await send(action, authorizePayload(payload), base);
        await outbox.withLock("snapshot", async () => {
          await refreshLocal();
          if (payload.dataEpoch !== base?.dataEpoch || ack.dataEpoch !== base?.dataEpoch)
            throw Error(
              "Data operasional berubah. Perbarui perangkat kasir sebelum melanjutkan.",
            );
          base.checkoutTerminals = (base.checkoutTerminals || []).filter(
            (t) =>
              t.storeId !== storeId || (onlineRequired() && t.terminalId !== terminalId),
          );
          if (ack.terminal) base.checkoutTerminals.push(ack.terminal);
          await saveBundle();
          failure = null;
        });
        notify();
        announce();
        if (!release) schedule(0);
        return true;
      }),
    );
    claiming = operation;
    notify(false);
    try {
      return await operation;
    } finally {
      claiming = null;
      notify(false);
    }
  }
  async function retry(recordId) {
    await outbox.withLock("enqueue", () =>
      outbox.withLock("snapshot", async () => {
        await refreshLocal();
        const record = records.find((r) => r.id === recordId);
        if (!record || record.payload.dataEpoch !== base?.dataEpoch)
          throw Error(
            "Catatan ini berasal dari sebelum reset. Periksa bersama Back Office tanpa membuat pembayaran baru.",
          );
        await outbox.retry(recordId);
        failure = null;
        nextAttempt = 0;
        await reloadRecords();
      }),
    );
    notify();
    announce();
    schedule(0);
  }
  async function withDrained(callback, storeId) {
    return outbox.withLock("enqueue", async () => {
      await outbox.withLock("snapshot", refreshLocal);
      if (unresolved(storeId).length)
        throw Error(
          "Selesaikan semua transaksi tertunda sebelum menutup shift, keluar, atau mengganti akun kasir.",
        );
      // Keep enqueue locked through the transition. The callback may accept a
      // server snapshot because the short snapshot lock has already been released.
      return callback();
    });
  }
  const assertDrained = (storeId) => withDrained(() => true, storeId);
  if (channel)
    channel.onmessage = async () => {
      if (!current()) return;
      try {
        await outbox.withLock("snapshot", refreshLocal);
        notify();
      } catch (error) {
        if (current()) {
          failure = error;
          notify(false);
        }
      }
    };
  function close() {
    stopped = true;
    clearTimer(timer);
    channel?.close();
    outbox.close();
  }
  return {
    ready,
    captureServerRead,
    serverStateForRead,
    acceptServer,
    invalidateSnapshot,
    submit,
    flush,
    schedule,
    claim,
    retry,
    status,
    enabled,
    assertAvailable,
    authorizePayload,
    assertDrained,
    withDrained,
    hasUnresolved: (storeId) => unresolved(storeId).length > 0,
    receipt: (orderId) => {
      const record = records.find((r) => r.order.id === orderId);
      return record &&
        record.status !== "rejected" &&
        !(record.payload.checkoutOnline === true && record.status !== "synced")
        ? localCheckoutReceipt(record)
        : null;
    },
    close,
  };
}
