import { escape as e } from "../sistem/core.mjs";
import { createScanQueue } from "./scan-queue.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";

export function bindScanQueue(
  dialog,
  ctx,
  { kind, documentId, prepare, send, changed, saved, automatic = false },
) {
  const initial = ctx.getState();
  const actor = initial.me?.userId || initial.me?.id;
  const epoch = initial.dataEpoch || "legacy";
  const scope = JSON.stringify([actor, epoch, kind, documentId]);
  const box = document.createElement("div");
  box.dataset.scanQueue = "";
  box.setAttribute("role", "status");
  dialog.querySelector("form").insertBefore(box, dialog.querySelector(".modal-actions"));
  let queue;
  const active = () => {
    const current = ctx.getState();
    return (
      dialog.open &&
      (current.me?.userId || current.me?.id) === actor &&
      (current.dataEpoch || "legacy") === epoch
    );
  };
  const error = (err) => {
    if (active()) dialog.querySelector("#form-error").textContent = err.message;
  };
  const update = (status) => {
    if (!active()) return;
    dialog.dataset.scanQueuePending = String(status.pending);
    box.hidden = !status.pending && !status.error;
    const first = status.rows[0];
    box.innerHTML = status.error
      ? `<p class="error">${e(status.error)}</p>`
      : `${status.pending ? `<p>${status.rows.length} scan menunggu konfirmasi server${status.sending ? " · Mengirim…" : ""}. Stok bertambah setelah penerimaan diselesaikan.</p>` : ""}${first?.error ? `<p class="error"><code>${e(first.code)}</code> · ${e(first.error)}</p><button type="button" data-scan-queue-retry>Kirim ulang scan</button>${first.discardable ? '<button type="button" data-scan-queue-discard>Lewati scan yang ditolak</button>' : ""}` : ""}`;
    if (automatic && first && !first.error && !status.sending && !status.error) {
      const resume = document.createElement("button");
      resume.type = "button";
      resume.textContent = "Lanjutkan antrean scan";
      resume.onclick = () => {
        automatic = false;
        resume.remove();
        void queue.flush();
      };
      box.append(resume);
    }
    if (status.pending || status.error)
      box.insertAdjacentHTML(
        "beforeend",
        '<button type="button" data-scan-queue-close>Tutup, simpan antrean</button>',
      );
    box
      .querySelector("[data-scan-queue-retry]")
      ?.addEventListener("click", () => queue.retry(first.id).catch(error));
    box
      .querySelector("[data-scan-queue-discard]")
      ?.addEventListener("click", async () => {
        if (
          await confirmAction(
            `Scan barcode ${first.code} ditolak dan belum menambah stok. Lewati barcode ini dari antrean?`,
          )
        )
          await queue.discardRejected(first.id).catch(error);
      });
    box.querySelector("[data-scan-queue-close]")?.addEventListener("click", async () => {
      if (
        !(await confirmAction(
          "Antrean scan tetap tersimpan di perangkat ini. Tutup dan lanjutkan dari dokumen yang sama nanti?",
        ))
      )
        return;
      queue.close();
      dialog.dataset.dirty = "false";
      dialog.dataset.scanQueuePending = "false";
      dialog.close("exit-record");
    });
    changed?.(status);
  };
  try {
    queue = createScanQueue({
      scope,
      prepare,
      send,
      active,
      onChange: update,
      onSaved: saved,
    });
  } catch (err) {
    error(err);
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
  update(queue.status());
  if (!automatic) void queue.flush();
  return queue;
}
