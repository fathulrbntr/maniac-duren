import assert from "node:assert/strict";
import { bindEvidence } from "../pos/reject/waste-evidence.mjs";
import { Node } from "./variant-dom.mjs";

const before = {
  createImageBitmap: globalThis.createImageBitmap,
  FileReader: globalThis.FileReader,
};
const bitmap = () => ({ width: 1, height: 1, close() {} });
globalThis.createImageBitmap = async () => bitmap();
globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString("base64")}`;
      this.onload();
    });
  }
};
const photo = (suffix) => new Blob(["png-" + suffix], { type: "image/png" });
const form = new Node("form");
form.innerHTML = `
  <input type="file" data-proof-file="reject">
  <small data-proof-status="reject">Pilih foto buah</small>
  <img data-proof-preview="reject" alt="Bukti reject" hidden>
  <input type="file" data-proof-file="coral">
  <small data-proof-status="coral">Pilih foto Coral</small>`;
const input = form.querySelector('[data-proof-file="reject"]'),
  preview = form.querySelector('[data-proof-preview="reject"]'),
  status = form.querySelector('[data-proof-status="reject"]'),
  evidence = bindEvidence(form, []);
const upload = (file) => {
  input.files = file ? [file] : [];
  return input.onchange({ target: input });
};
try {
  await upload(photo("first"));
  const first = evidence.values().reject;
  assert.match(first, /^data:image\/png;base64,/);
  assert.equal(preview.getAttribute("src"), first);
  assert.equal(preview.hidden, false);
  assert.equal(evidence.busy(), false);

  await upload(null);
  assert.equal(evidence.values().reject, first, "Canceling the picker keeps its photo");

  await upload(new Blob(["invalid"], { type: "text/plain" }));
  assert.equal(evidence.values().reject, "", "Failed replacement cannot use old proof");
  assert.equal(preview.hidden, true);
  assert.equal(preview.getAttribute("src"), null);
  assert.equal(status.dataset.error, "true");

  const slow = photo("slow");
  let release;
  globalThis.createImageBitmap = (file) =>
    file === slow
      ? new Promise((resolve) => (release = () => resolve(bitmap())))
      : Promise.resolve(bitmap());
  const pending = upload(slow);
  assert.equal(evidence.busy(), true);
  await upload(photo("latest"));
  const latest = evidence.values().reject;
  release();
  await pending;
  assert.equal(evidence.values().reject, latest, "An older decode cannot replace proof");
  assert.equal(preview.getAttribute("src"), latest);
  assert.equal(status.dataset.error, "false");
  assert.equal(evidence.busy(), false);

  const resetPending = upload(slow);
  assert.equal(evidence.busy(), true);
  evidence.reset();
  release();
  await resetPending;
  assert.equal(evidence.values().reject, "", "Reset invalidates pending photo results");
  assert.equal(preview.hidden, true);
  assert.equal(preview.getAttribute("src"), null);
  assert.equal(status.textContent, "Pilih foto buah");
  assert.equal(evidence.busy(), false);

  const coral = form.querySelector('[data-proof-file="coral"]');
  coral.files = [photo("coral")];
  await coral.onchange({ target: coral });
  assert.match(evidence.values().coral, /^data:image\/png;base64,/);
  console.log(
    "PASS evidence: preview, canceled picker, failed replacement, concurrent uploads, reset during decode, and legacy fields without preview.",
  );
} finally {
  Object.assign(globalThis, before);
}
