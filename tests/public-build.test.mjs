import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  publicPath,
  publishText,
  publicFiles,
  offlineShell,
  validatePublicFiles,
} from "../scripts/lib/public-build.mjs";

test("feature folders publish at installed clients' existing URLs", () => {
  assert.equal(publicPath("web/index.html"), "index.html");
  assert.equal(publicPath("web/menu/menu.js"), "menu/menu.js");
  assert.equal(publicPath("pos/cashier/checkout-outbox.mjs"), "pos/checkout-outbox.mjs");
  assert.equal(publicPath("pos/assets/fonts/font.woff2"), "pos/assets/fonts/font.woff2");
  assert.equal(publicPath("pos/pemeliharaan/pos-recover.html"), "pos-recover.html");
  assert.equal(publicPath("shared/assets/logo.png"), "assets/logo.png");
  assert.equal(publicPath("pos/server/pos-login.js"), null);
});

test("publishing rewrites module URLs, nested HTML, CSS and import-meta assets", () => {
  const js = publishText(
    'import { v } from "../sistem/core.mjs"; export * from "../produk/catalog.mjs"; import("../../shared/confirmation.mjs"); const p = new URL(`../assets/dummy-products/${key}.webp`, import.meta.url); const privateValue = "../sistem/core.mjs";',
    "pos/cashier/example.mjs",
  );
  assert.match(js, /from "\.\/core\.mjs"/);
  assert.match(js, /from "\.\/catalog\.mjs"/);
  assert.match(js, /import\("\.\.\/shared\/confirmation\.mjs"\)/);
  assert.match(js, /new URL\(`\.\/assets\/dummy-products\/\$\{key\}\.webp`/);
  assert.match(
    js,
    /privateValue = "\.\.\/sistem\/core\.mjs"/,
    "ordinary data must not be rewritten",
  );
  const html = publishText(
    '<link rel="stylesheet" href="ui/ui-tokens.css?v=142"><script type="module">import {start} from "./sistem/pwa.mjs";</script><img src="/assets/logo.png">',
    "pos/index.html",
  );
  assert.match(html, /href="ui-tokens.css\?v=142"/);
  assert.match(html, /from "\.\/pwa.mjs"/);
  assert.match(html, /src="\/assets\/logo.png"/);
  assert.equal(
    publishText(
      '@font-face{src:url("../assets/fonts/font.woff2")} a{background:url(data:image/png;base64,abc)}',
      "pos/ui/theme.css",
    ),
    '@font-face{src:url("./assets/fonts/font.woff2")} a{background:url(data:image/png;base64,abc)}',
  );
  assert.throws(
    () => publishText('import "../server/pos-login.js";', "pos/cashier/example.mjs"),
    /private file/,
  );
  assert.equal(
    publishText(
      "const url = new URL(`../assets/${folder}/../icon.png`, import.meta.url);",
      "pos/perangkat/example.mjs",
    ),
    "const url = new URL(`./assets/${folder}/../icon.png`, import.meta.url);",
  );
  assert.equal(
    publishText('<a href="?fresh=1">Retry</a>', "pos/pemeliharaan/pos-recover.html"),
    '<a href="?fresh=1">Retry</a>',
  );
});

test("public build excludes server credentials/tooling and rejects URL collisions", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maniac-public-build-"));
  const write = (name, content = "") => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  };
  try {
    write("web/index.html", "<main>Website</main>");
    write("pos/index.html", '<script type="module" src="app.js"></script>');
    write("pos/app.js", 'import "./cashier/sale.mjs";');
    write("pos/cashier/sale.mjs", "export const sale = 1;");
    write("shared/utility.mjs", "export const value = 1;");
    write("pos/server/pos-login.js", "SECRET_SENTINEL");
    write("pos/.env", "SECRET_SENTINEL");
    write("pos/package.json", '{"type":"module"}');
    write("tests/private.js", "SECRET_SENTINEL");
    const { files } = publicFiles(root);
    validatePublicFiles(files);
    assert.equal(files.get("pos/app.js").toString(), 'import "./sale.mjs";');
    assert(
      ![...files.values()].some((data) => data.toString().includes("SECRET_SENTINEL")),
    );
    assert(!files.has("pos/package.json"));
    write("pos/inventory/sale.mjs", "export const other = 2;");
    assert.throws(() => publicFiles(root), /Public URL collision/);
    files.delete("pos/sale.mjs");
    assert.throws(() => validatePublicFiles(files), /missing import/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("offline release identity hashes published bytes and rejects missing shell assets", () => {
  const files = new Map([
    ["pos/index.html", Buffer.from("POS")],
    ["pos/sw.js", Buffer.from("SW")],
    ["pos/app.js", Buffer.from("A")],
    ["assets/logo.png", Buffer.from("logo")],
  ]);
  const before = offlineShell(files);
  assert(before.assets.includes("pos/app.js"));
  assert(!before.assets.includes("pos/sw.js"));
  files.set("pos/app.js", Buffer.from("B"));
  assert.notEqual(before.version, offlineShell(files).version);
  files.delete("pos/index.html");
  assert.throws(() => offlineShell(files), /missing/);
});

test("published root entries remain covered by import and server-boundary checks", () => {
  for (const name of [
    "index.html",
    "script.js",
    "pos-recover.html",
    "pos-recovery.mjs",
  ]) {
    const code = name.endsWith(".html")
      ? '<script type="module">import "./missing.mjs";</script>'
      : 'import "./missing.mjs";';
    assert.throws(
      () => validatePublicFiles(new Map([[name, Buffer.from(code)]])),
      /missing import/,
      name,
    );
  }
  const files = new Map([
    ["pos/app.js", Buffer.from('import "./server/pos-login.js";')],
    ["pos/server/pos-login.js", Buffer.from("module.exports = () => {};")],
  ]);
  assert.throws(() => validatePublicFiles(files), /development\/server/);
});
