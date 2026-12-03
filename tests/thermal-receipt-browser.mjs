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
      contentType: "text/javascript",
      body: fs.readFileSync(path.join(root, name)),
    });
  });
  await page.goto("https://receipt.test/pos/");
  for (const [width, count] of [
    [58, 1],
    [80, 1],
    [58, 100],
  ]) {
    const layout = await page.evaluate(
      async ({ width, count }) => {
        const { showReceipt } = await import("/pos/cashier-ui.mjs");
        const { deviceSettingsKey } = await import("/pos/device-settings.mjs");
        localStorage.setItem(
          deviceSettingsKey,
          JSON.stringify({ printer: { paperWidth: width, autoPrint: false } }),
        );
        const lines = Array.from({ length: count }, (_, i) => ({
          name: count === 1 ? "Durian Monthong" : `Durian produk panjang ${i + 1}`,
          qty: 4.55,
          unit: "KG",
          price: 85000,
        }));
        const total = 386750 * count;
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
              subtotal: total,
              total,
              payment: "QRIS",
              paid: total,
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
      { width, count },
    );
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
      path: `${output}/roll-${width}-${count}.pdf`,
    });
    const pages = driver.toString("latin1").match(/\/Type \/Page\b/g)?.length;
    assert(
      count === 1 ? pages === 1 : pages > 1,
      "long receipts retain their items at full size",
    );
    // Poppler can check the actual ink location and browser-generated header/footer
    // in the PDF on hosts that have it. PDF geometry checks run on every host.
    const bounds = spawnSync(
      "pdftotext",
      ["-bbox", `${output}/roll-${width}-${count}.pdf`, "-"],
      { encoding: "utf8" },
    );
    if (bounds.error?.code !== "ENOENT") {
      assert.equal(bounds.status, 0, bounds.stderr);
      const words = [
        ...bounds.stdout.matchAll(/<word [^>]*?yMin="([\d.]+)"[^>]*>([^<]+)<\/word>/g),
      ];
      assert.equal(words[0]?.[2], "JABABEKA");
      assert(Number(words[0][1]) < 12, "the receipt starts within 4.3 mm of the top");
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
        path: `${output}/content-${width}.pdf`,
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
  console.log(
    "PASS thermal print: right-aligned sale and summary, 16 px type, 58/80 mm PDF and long continuous roll pagination.",
  );
} finally {
  await browser.close();
}
