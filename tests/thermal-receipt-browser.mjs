import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright";

const root = process.cwd(),
  output = "test-results/thermal-receipt";
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  await page.route("https://receipt.test/**", (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/pos/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Maniac Duren POS</title><body></body>",
      });
    return route.fulfill({
      contentType: name.endsWith(".html")
        ? "text/html"
        : name.endsWith(".css")
          ? "text/css"
          : name.endsWith(".woff2")
            ? "font/woff2"
            : name.endsWith(".svg")
              ? "image/svg+xml"
              : "text/javascript",
      body: fs.readFileSync(path.join(root, "dist", name)),
    });
  });
  await page.goto("https://receipt.test/pos/");
  for (const [width, count, copies, rounded = false] of [
    [58, 1, 1],
    [80, 1, 1],
    [58, 100, 1],
    [80, 1, 2],
    [80, 1, 2, true],
  ]) {
    const variant = rounded ? "-rounded" : "";
    const layout = await page.evaluate(
      async ({ width, count, copies, rounded }) => {
        const { showReceipt } = await import("/pos/cashier-ui.mjs");
        const { deviceSettingsKey } = await import("/pos/device-settings.mjs");
        localStorage.setItem(
          deviceSettingsKey,
          JSON.stringify({ printer: { paperWidth: width, copies, autoPrint: false } }),
        );
        const lines = Array.from({ length: count }, (_, i) => ({
          name: count === 1 ? "Durian Monthong" : `Durian produk panjang ${i + 1}`,
          qty: rounded ? 1 : 4.55,
          unit: "KG",
          price: rounded ? 512321 : 85000,
        }));
        const subtotal = rounded ? 512321 : 386750 * count,
          total = rounded ? 512000 : subtotal;
        const state = {
          stores: [
            {
              id: "j",
              name: "JABABEKA",
              address: "Jl. Cikarang Baru Raya, Bekasi",
              phone: "0812-3456-7890",
            },
          ],
          orders: [
            {
              id: "8fa8cd8a-2e35-4377-9d69-4e9622799ab7",
              store_id: "j",
              business_date: "2026-12-03",
              lines,
              subtotal,
              total,
              payment: rounded ? "Tunai" : "QRIS",
              paid: rounded ? 600000 : total,
              ...(rounded ? { cash_rounding: -321, cash_rounding_rule: "down500" } : {}),
            },
          ],
        };
        let done, fail;
        const printed = new Promise((resolve, reject) => {
          done = resolve;
          fail = reject;
        });
        const observer = new MutationObserver(() => {
          const frame = document.querySelector("iframe");
          if (!frame || frame.dataset.printWatched) return;
          frame.dataset.printWatched = "true";
          frame.contentWindow.print = () => done(frame);
        });
        observer.observe(document.body, { childList: true });
        const dialog = showReceipt(
          {
            getState: () => state,
            toast: (msg) => fail(Error(msg)),
            modal: (title, body) => {
              const d = document.createElement("dialog");
              d.innerHTML = `<form>${body}<div class="modal-actions"><button type="button" class="close">Tutup</button></div></form>`;
              document.body.append(d);
              d.showModal();
              return d;
            },
          },
          state.orders[0].id,
        );
        dialog.querySelector("#print-order").click();
        const deadline = setTimeout(() => fail(Error("Dokumen cetak tidak siap")), 12000);
        let frame;
        try {
          frame = await printed;
        } finally {
          clearTimeout(deadline);
          observer.disconnect();
        }
        const doc = frame.contentDocument,
          table = doc.querySelector(".receipt-bill");
        const meta = doc.querySelector(".receipt-meta").textContent;
        if (!meta.includes("#8fa8cd8a") || meta.includes(state.orders[0].id))
          throw Error("Nomor struk harus sama dengan delapan karakter di kasir");
        const right = table.getBoundingClientRect().right;
        const edges = [...table.querySelectorAll("tr > :last-child")].map((cell) => {
          const range = doc.createRange();
          range.selectNodeContents(cell);
          return right - range.getBoundingClientRect().right;
        });
        const data = {
          html: doc.documentElement.outerHTML,
          copies: doc.querySelectorAll(".receipt-print").length,
          text: doc.body.textContent,
          edges,
          font: parseFloat(frame.contentWindow.getComputedStyle(table).fontSize),
          height:
            (doc.querySelector(".receipt-print").getBoundingClientRect().height * 25.4) /
            96,
        };
        dialog.close();
        dialog.remove();
        return data;
      },
      { width, count, copies, rounded },
    );
    assert.equal(layout.copies, copies);
    if (rounded) {
      assert.equal((layout.text.match(/Pembulatan/g) || []).length, copies);
      assert.match(layout.text, /Pembulatan\s*-Rp\.\s*321/);
      assert.match(layout.text, /Total\s*Rp\.\s*512\.000/);
      assert.match(layout.text, /Kembalian\s*Rp\.\s*88\.000/);
      assert(!layout.text.includes("Diskon"), "Rounding is not printed as a promotion");
    }
    if (copies === 2) {
      assert.equal((layout.text.match(/SALINAN PELANGGAN/g) || []).length, 1);
      assert.equal((layout.text.match(/ARSIP KASIR/g) || []).length, 1);
      assert.equal((layout.text.match(/#8fa8cd8a/g) || []).length, 2);
    }
    assert.equal(layout.font, 16);
    assert(
      layout.edges.slice(1).every((delta) => Math.abs(delta) < 1),
      "every amount and payment method aligns to the right edge",
    );
    const preview = await browser.newPage();
    await preview.setContent(layout.html);
    // Exercise Chrome's print compositor with native date/title/URL headers enabled.
    // A narrow, longer driver sheet should start at its top and paginate large orders.
    const driver = await preview.pdf({
      width: width + "mm",
      height: "327mm",
      displayHeaderFooter: true,
      preferCSSPageSize: false,
      path: `${output}/roll-${width}-${count}-${copies}${variant}.pdf`,
    });
    const pages = driver.toString("latin1").match(/\/Type \/Page\b/g)?.length;
    assert(
      count === 1 ? pages === copies : pages > copies,
      "long receipts retain their items at full size",
    );
    // Poppler can check the actual ink location and browser-generated header/footer
    // in the PDF on hosts that have it. PDF geometry checks run on every host.
    const bounds = spawnSync(
      "pdftotext",
      ["-bbox", `${output}/roll-${width}-${count}-${copies}${variant}.pdf`, "-"],
      { encoding: "utf8" },
    );
    if (bounds.error?.code !== "ENOENT") {
      assert.equal(bounds.status, 0, bounds.stderr);
      const words = [
        ...bounds.stdout.matchAll(/<word [^>]*?yMin="([\d.]+)"[^>]*>([^<]+)<\/word>/g),
      ];
      assert.equal(words[0]?.[2], "JABABEKA");
      assert(Number(words[0][1]) < 12, "the receipt starts within 4.3 mm of the top");
      if (rounded)
        assert.match(
          words.at(-1)?.[2],
          /^88\.000(?:,00)?$/,
          "paper ends at the saved cash change",
        );
      else
        assert.equal(words.at(-1)?.[2], "QRIS", "paper ends at the last payment detail");
      assert(
        !words.some(
          ([, , word]) =>
            word.includes("about:blank") ||
            word.includes("receipt.test") ||
            /^\d+\/\d+$/.test(word),
        ),
      );
    }
    if (count === 1) {
      const fit = await preview.pdf({
        format: "A4",
        preferCSSPageSize: true,
        displayHeaderFooter: true,
        path: `${output}/content-${width}-${copies}${variant}.pdf`,
      });
      const box = fit.toString("latin1").match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
      assert(box, "receipt PDF has a physical page size");
      const mm = (points) => (Number(points) * 25.4) / 72;
      assert(Math.abs(mm(box[1]) - width) < 1);
      assert(
        Math.abs(mm(box[2]) - layout.height) < 2,
        "content-sized PDF ends just below the payment",
      );
    }
    await preview.close();
  }
  const settlement = await page.evaluate(async () => {
    const { showDailySettlement } = await import("/pos/settlement-ui.mjs");
    const { today } = await import("/pos/core.mjs");
    const field = document.createElement("input");
    field.value = "Input kasir tetap tersimpan";
    document.body.append(field);
    const state = {
      me: { id: "owner", role: "owner", name: "Owner" },
      access: { reports: true },
      dataEpoch: "settlement-test",
      stores: [{ id: "j", name: "JABABEKA" }],
      products: [],
      orders: [
        {
          id: "one",
          store_id: "j",
          business_date: today(),
          status: "paid",
          payment_status: "paid",
          payment: "Tunai",
          total: 300000,
          subtotal: 300000,
          lines: [
            {
              productId: "fruit",
              name: "Monthong",
              qty: 3,
              kg: 3,
              pieces: 1,
              unit: "KG",
              price: 100000,
            },
          ],
        },
        {
          id: "two",
          store_id: "j",
          business_date: today(),
          status: "paid",
          payment_status: "paid",
          payment: "QRIS",
          total: 90000,
          subtotal: 100000,
          localSync: "pending",
          lines: [
            {
              productId: "durpas",
              name: "Durpas 500 gr",
              qty: 2,
              unit: "pcs",
              price: 50000,
            },
          ],
        },
        {
          id: "void",
          store_id: "j",
          business_date: today(),
          status: "cancelled",
          payment_status: "refunded",
          payment: "Tunai",
          total: 50000,
          subtotal: 50000,
          lines: [
            {
              productId: "void-item",
              name: "PRODUK VOID",
              qty: 1,
              unit: "pcs",
              price: 50000,
            },
          ],
        },
      ],
      sales: [],
    };
    let done,
      fail,
      calls = 0;
    const printed = new Promise((resolve, reject) => {
      done = resolve;
      fail = reject;
    });
    const observer = new MutationObserver(() => {
      for (const frame of document.querySelectorAll("iframe")) {
        if (frame.dataset.printWatched) continue;
        frame.dataset.printWatched = "true";
        frame.contentWindow.print = () => {
          calls++;
          done(frame);
        };
      }
    });
    observer.observe(document.body, { childList: true });
    const dialog = showDailySettlement(
      {
        getState: () => state,
        refresh: async () => true,
        mutate: () => {
          throw Error("Settlement must never mutate a transaction");
        },
        render: () => {
          throw Error("Settlement must preserve the active workspace");
        },
        toast: (message) => fail(Error(message)),
        modal: (title, body) => {
          const d = document.createElement("dialog");
          d.innerHTML = `<h2>${title}</h2><form>${body}<button type="submit">Tutup</button></form>`;
          document.body.append(d);
          d.showModal();
          return d;
        },
      },
      "j",
    );
    await Promise.resolve();
    await Promise.resolve();
    dialog.querySelector("[data-settlement-print]").click();
    const timeout = setTimeout(() => fail(Error("Settlement print timeout")), 3000);
    try {
      const frame = await printed;
      return {
        html: frame.contentDocument.documentElement.outerHTML,
        text: frame.contentDocument.body.textContent,
        copies: frame.contentDocument.querySelectorAll(".receipt-print").length,
        input: field.value,
        calls,
      };
    } finally {
      clearTimeout(timeout);
      observer.disconnect();
      dialog.close();
      dialog.remove();
    }
  });
  assert.equal(settlement.calls, 1);
  assert.equal(settlement.copies, 1, "Settlement overrides two customer/cashier copies");
  assert.equal(settlement.input, "Input kasir tetap tersimpan");
  assert.match(settlement.text, /REKAP PENJUALAN KASIR · SEMENTARA/);
  assert.match(settlement.text, /390.000/);
  assert.match(settlement.text, /1 butir · 3 kg/);
  assert.match(settlement.text, /Void dari transaksi tanggal ini: 1/);
  assert(!settlement.text.includes("PRODUK VOID"));
  const settlementPreview = await browser.newPage({
    viewport: { width: 380, height: 1000 },
  });
  await settlementPreview.setContent(settlement.html);
  await settlementPreview.screenshot({
    path: `${output}/settlement.png`,
    fullPage: true,
  });
  const settlementPDF = await settlementPreview.pdf({
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    path: `${output}/settlement.pdf`,
  });
  assert.equal(settlementPDF.toString("latin1").match(/\/Type \/Page\b/g)?.length, 1);
  await settlementPreview.close();
  const displayErrors = [];
  page.on("pageerror", (error) => displayErrors.push(error.message));
  await page.addInitScript(() => {
    window.testDisplaySnapshot = {
      phase: "payment",
      demo: false,
      store: "JABABEKA",
      table: "Takeaway",
      lines: [
        { name: "Produk kasir", qty: 1, unit: "pcs", price: 532642, subtotal: 532642 },
      ],
      subtotal: 532642,
      discount: 20321,
      rounding: -321,
      total: 512000,
      payment: "Tunai",
      qr: null,
    };
    window.BroadcastChannel = class {
      constructor() {
        window.testDisplayChannel = this;
      }
      postMessage(message) {
        if (message.type === "hello")
          queueMicrotask(() =>
            this.onmessage?.({
              data: {
                protocol: "md-customer-display-1",
                type: "snapshot",
                seq: 1,
                snapshot: window.testDisplaySnapshot,
              },
            }),
          );
      }
      close() {}
    };
  });
  await page.goto(
    "https://receipt.test/pos/customer-display.html#00000000-0000-4000-8000-000000000001",
  );
  await page.locator(".summary").waitFor({ state: "visible" });
  assert.match(
    await page.locator(".summary").textContent(),
    /Diskon.*20\.321.*Pembulatan.*-Rp\.\s*321/s,
  );
  assert.match(await page.locator(".grand-total").textContent(), /512\.000/);
  await page.screenshot({ path: `${output}/customer-rounding.png`, fullPage: true });
  await page.evaluate(() => {
    window.testDisplayChannel.onmessage({
      data: {
        protocol: "md-customer-display-1",
        type: "snapshot",
        seq: 2,
        snapshot: {
          ...window.testDisplaySnapshot,
          phase: "paid",
          subtotal: 499,
          discount: 0,
          rounding: -499,
          total: 0,
          lines: [
            { name: "Produk kecil", qty: 1, unit: "pcs", price: 499, subtotal: 499 },
          ],
        },
      },
    });
  });
  assert.match(await page.locator(".grand-total").textContent(), /Rp\.\s*0(?:,00)?$/);
  assert.match(await page.locator(".summary").textContent(), /Pembulatan.*499/s);
  assert.equal(
    await page.locator(".welcome").count(),
    0,
    "A paid zero-total order remains visible",
  );
  assert.deepEqual(displayErrors, []);
  console.log(
    "PASS thermal print: right-aligned sale and summary, 16 px type, 58/80 mm PDF, two labeled copies in one job, saved signed rounding separate from promotions, long roll pagination, one-copy settlement with product/unit/payment totals and pending-sync warning; customer display rounding and paid zero-total order; active input preserved.",
  );
} finally {
  await browser.close();
}
