import { escape as e } from "../sistem/core.mjs";
import { scanSession } from "./scan-session.mjs";
import { createScanQueue } from "./scan-queue.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";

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
  const update = (status) => {
    if (!active() || (session && !session.usable())) return;
    if (
      status.pending &&
      !status.error &&
      !status.rows[0]?.error &&
      (status.rows.length || status.writing) &&
      !automatic &&
      session
    ) {
      // Stable single-line progress, updated in place during a burst.
      box.hidden = false;
      dialog.dataset.scanQueuePending = "true";
      box.textContent =
        status.rows.length + status.writing + " scan menunggu konfirmasi server";
      changed?.(status);
      return;
    }
    dialog.dataset.scanQueuePending = String(status.pending);
    box.hidden = !status.pending && !status.error;
    const first = status.rows[0];
    box.innerHTML = status.error
      ? `<p class="error">${e(status.error)}</p>`
      : `${status.pending ? `<p>${status.rows.length + status.writing} scan menunggu konfirmasi server</p>` : ""}${first?.error ? `<p class="error"><code>${e(first.code)}</code> · ${e(first.error)}</p><button type="button" data-scan-queue-retry title="Kirim ulang scan">Ulangi</button>${first.discardable ? '<button type="button" data-scan-queue-discard title="Lewati scan yang ditolak">Lewati</button>' : ""}` : ""}`;
    if (automatic && first && !first.error && !status.sending && !status.error) {
      const resume = document.createElement("button");
      resume.type = "button";
      resume.textContent = "Lanjutkan";
      resume.onclick = () => {
        automatic = false;
        resume.remove();
        void queue.flush();
      };
      box.append(resume);
    }
    if (status.error || first?.error || (status.pending && (automatic || !session)))
      box.insertAdjacentHTML(
        "beforeend",
        '<button type="button" data-scan-queue-close title="Tutup dan simpan antrean di perangkat ini">Jeda</button>',
      );
    box
      .querySelector("[data-scan-queue-retry]")
      ?.addEventListener("click", () => queue.retry(first.id).catch(error));
    box
      .querySelector("[data-scan-queue-discard]")
      ?.addEventListener("click", async () => {
        if (
          await confirmAction(
            `Barcode ${first.code} belum tersimpan. Lewati barcode ini dari antrean?`,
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
