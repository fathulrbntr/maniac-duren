import { readyBarcodeInput } from "../perangkat/barcode-scanner.mjs";
import { escape as e } from "../sistem/core.mjs";
import { scanSession } from "./scan-session.mjs";
import { createScanQueue } from "./scan-queue.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";

// A rejected label blocks the head of the queue. Only the rows behind it
// are waiting. A missing acknowledgment never allows skipping a scan.
function scanIssue(first, behind, kind) {
  const reused =
    kind === "supplier" &&
    first.discardable &&
    first.error === "Barcode atau nomor label sudah digunakan pada penerimaan lain";
  const reason = reused
    ? "Nomor label sudah dipakai."
    : first.error.startsWith("Failed to fetch")
      ? "Periksa koneksi lalu coba lagi."
      : first.error;
  const title = first.discardable ? "Ditolak" : "Belum terkonfirmasi";
  return `<p class="error"><strong>${title}</strong> · ${e(reason)}<code>${e(first.code)}</code>${behind ? `<span>${behind} scan berikutnya tertahan</span>` : ""}</p>
    ${reused ? "" : '<button type="button" data-scan-queue-retry title="Kirim ulang scan">Ulangi</button>'}
    ${first.discardable ? '<button type="button" data-scan-queue-discard title="Lewati scan yang ditolak">Lewati</button>' : ""}`;
}

export async function pauseScanQueue(dialog, queue) {
  if (
    !(await confirmAction("Jeda scan? Antrean tetap tersimpan di perangkat ini.", "Jeda"))
  )
    return;
  const status = queue.status();
  if (!dialog.open || !status.pending || status.writing || status.sending) return;
  queue.close();
  dialog.dataset.dirty = "false";
  dialog.dataset.scanQueuePending = "false";
  dialog.close("exit-record");
}

export function bindScanQueue(
  dialog,
  ctx,
  { kind, documentId, prepare, send, changed, saved, reload, automatic = false },
) {
  const initial = ctx.getState();
  const actor = initial.me?.userId || initial.me?.id;
  const epoch = initial.dataEpoch || "legacy";
  const scope = JSON.stringify([actor, epoch, kind, documentId]);
  const box = document.createElement("div");
  box.dataset.scanQueue = "";
  box.setAttribute("role", "status");
  dialog.querySelector("form").insertBefore(box, dialog.querySelector(".modal-actions"));
  let queue, session;
  const active = () => {
    const current = ctx.getState();
    return (
      dialog.open &&
      (current.me?.userId || current.me?.id) === actor &&
      (current.dataEpoch || "legacy") === epoch
    );
  };
  const error = (err) => {
    if (!active()) return;
    const feedback = dialog.querySelector("#form-error");
    feedback.className = "error";
    feedback.textContent = err.message;
  };
  const resumeScan = () => {
    automatic = false;
    readyBarcodeInput(dialog.querySelector("[data-scan-queue-input]"));
  };
  const update = (status) => {
    if (!active() || (session && !session.usable())) return;
    const first = status.rows[0];
    const count = status.rows.length + status.writing;
    dialog.dataset.scanQueuePending = String(status.pending);
    box.hidden = !status.pending && !status.error;
    if (status.error) box.innerHTML = `<p class="error">${e(status.error)}</p>`;
    else if (first?.error) box.innerHTML = scanIssue(first, status.rows.length - 1, kind);
    else {
      box.textContent = count
        ? count +
          (automatic ? " scan belum dikonfirmasi" : " scan menunggu konfirmasi server")
        : "";
      if (!automatic && session) {
        changed?.(status);
        return;
      }
    }
    if (automatic && first && !first.error && !status.sending && !status.error) {
      const resume = document.createElement("button");
      resume.type = "button";
      resume.textContent = "Lanjutkan";
      resume.onclick = () => {
        resumeScan();
        resume.remove();
        void queue.flush();
      };
      box.append(resume);
    }
    if (
      !dialog.querySelector("[data-session-pause]") &&
      (status.error || first?.error || (status.pending && (automatic || !session)))
    )
      box.insertAdjacentHTML(
        "beforeend",
        '<button type="button" data-scan-queue-close title="Tutup dan simpan antrean di perangkat ini">Jeda</button>',
      );
    box.querySelector("[data-scan-queue-retry]")?.addEventListener("click", () => {
      resumeScan();
      void queue.retry(first.id).catch(error);
    });
    box
      .querySelector("[data-scan-queue-discard]")
      ?.addEventListener("click", async () => {
        if (
          await confirmAction(
            `Lewati label ${first.code}? Barang yang sudah tercatat tetap tersimpan.`,
            "Lewati",
          )
        ) {
          resumeScan();
          await queue.discardRejected(first.id).catch(error);
        }
      });
    box
      .querySelector("[data-scan-queue-close]")
      ?.addEventListener("click", () => pauseScanQueue(dialog, queue));
    changed?.(status);
  };
  try {
    queue = createScanQueue({
      scope,
      prepare,
      send: async (payload) => {
        try {
          await send(payload, session ? { ...ctx, mutate: session.mutate } : ctx);
        } catch (err) {
          if (session && err.code === "P0173") {
            err.definitive = false;
            session.blocked(err.message);
          }
          throw err;
        }
      },
      active: () => active() && (!session || session.usable()),
      onChange: update,
      onSaved: saved,
    });
  } catch (err) {
    queue = {
      enqueue: async () => {
        throw err;
      },
      flush: async () => {},
      close: () => {},
      status: () => ({
        rows: [],
        pending: true,
        writing: 0,
        sending: false,
        error: err.message,
      }),
    };
    update(queue.status());
    return queue;
  }
  dialog.addEventListener("close", () => queue.close());
  const ready = () => {
    if (!queue.status().pending) automatic = false;
    update(queue.status());
    if (!automatic && queue.status().pending) void queue.flush();
  };
  if (initial.scanSessionVersion >= 173) {
    session = scanSession(dialog, ctx, {
      kind,
      documentId,
      active,
      onReady: ready,
      reload,
    });
    queue.syncSession = (enabled) => session.sync(enabled);
    session.sync(!!dialog.querySelector("[data-scan-queue-input]"));
  } else ready();
  return queue;
}
